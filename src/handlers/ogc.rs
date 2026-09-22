use axum::{
    extract::{Query, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::Response,
};

use crate::state::AppState;
use serde::Deserialize;
use std::net::IpAddr;

#[derive(Deserialize)]
pub struct OgcProxyQuery {
    pub url: String,
}

/// Max upstream response body accepted (5 MB) — prevents memory exhaustion.
const MAX_UPSTREAM_BYTES: usize = 5 * 1024 * 1024;

/// Block SSRF to private / internal addresses.
fn is_blocked_ip(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                // CGNAT 100.64.0.0/10
                || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
                // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 already covered by documentation
        }
        IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
    }
}

fn is_blocked_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    // Block obvious internal hostnames
    lower == "localhost"
        || lower.ends_with(".localhost")
        || lower == "metadata.google.internal"
        || lower.ends_with(".internal")
}

async fn validate_url(url_str: &str) -> Result<url::Url, (StatusCode, String)> {
    let parsed = url::Url::parse(url_str)
        .map_err(|_| (StatusCode::BAD_REQUEST, "invalid url".to_string()))?;

    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err((
            StatusCode::BAD_REQUEST,
            "url must start with http:// or https://".to_string(),
        ));
    }

    let host = parsed
        .host_str()
        .ok_or((StatusCode::BAD_REQUEST, "url must contain a host".to_string()))?;

    if is_blocked_host(host) {
        return Err((
            StatusCode::FORBIDDEN,
            "access to internal hosts is forbidden".to_string(),
        ));
    }

    // If host is a literal IP, block private ranges immediately without DNS.
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_blocked_ip(&ip) {
            return Err((
                StatusCode::FORBIDDEN,
                "access to private/internal IP is forbidden".to_string(),
            ));
        }
    } else {
        // Resolve DNS and block if any resolved IP is private/internal.
        if let Ok(addrs) = tokio::net::lookup_host(format!("{}:80", host)).await {
            for addr in addrs {
                if is_blocked_ip(&addr.ip()) {
                    return Err((
                        StatusCode::FORBIDDEN,
                        "url resolves to a private/internal IP".to_string(),
                    ));
                }
            }
        }
    }

    // Optional allowlist: if OGC_PROXY_ALLOWLIST is set, host must match one entry.
    if let Ok(allowlist) = std::env::var("OGC_PROXY_ALLOWLIST") {
        let list: Vec<String> = allowlist
            .split(',')
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .collect();
        if !list.is_empty() {
            let host_lc = host.to_ascii_lowercase();
            let allowed = list.iter().any(|entry| {
                host_lc == *entry || host_lc.ends_with(&format!(".{}", entry))
            });
            if !allowed {
                return Err((
                    StatusCode::FORBIDDEN,
                    "host not in OGC proxy allowlist".to_string(),
                ));
            }
        }
    }

    Ok(parsed)
}

/// Generic server-side proxy for OGC services (GetCapabilities / GetFeature).
/// Browser-side fetches to arbitrary OGC endpoints often fail due to missing
/// CORS headers, so the frontend falls back to this endpoint. It forwards the
/// upstream status code and Content-Type so capabilities and feature parsers
/// behave exactly like a direct fetch.
pub async fn ogc_proxy_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<OgcProxyQuery>,
) -> Result<Response, (StatusCode, String)> {
    // Rate limit OGC proxy: 30 req/min per IP
    let ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_string())
        .or_else(|| headers.get("x-real-ip").and_then(|v| v.to_str().ok()).map(|s| s.to_string()))
        .unwrap_or_else(|| "unknown".to_string());
    if !state.ogc_limiter.check(&ip) {
        return Err((StatusCode::TOO_MANY_REQUESTS, "rate limit exceeded".to_string()));
    }

    let parsed_url = validate_url(&q.url).await?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("geohub-cms/0.1")
        .redirect(reqwest::redirect::Policy::limited(2))
        .build()
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to build http client".to_string(),
            )
        })?;

    let resp = client
        .get(parsed_url.as_str())
        .send()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "failed to fetch upstream url".to_string()))?;

    let status = resp.status();
    let content_type = resp
        .headers()
        .get("content-type")
        .cloned()
        .unwrap_or_else(|| HeaderValue::from_static("application/octet-stream"));

    // Enforce max size via Content-Length header + actual read limit.
    if let Some(cl) = resp.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|s| s.parse::<usize>().ok()) {
        if cl > MAX_UPSTREAM_BYTES {
            return Err((StatusCode::BAD_GATEWAY, "upstream response too large".to_string()));
        }
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "failed to read upstream response".to_string()))?;

    if bytes.len() > MAX_UPSTREAM_BYTES {
        return Err((StatusCode::BAD_GATEWAY, "upstream response too large".to_string()));
    }

    Response::builder()
        .status(status)
        .header("content-type", content_type)
        .body(axum::body::Body::from(bytes))
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "failed to build response".to_string()))
}