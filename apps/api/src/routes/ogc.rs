//! Server-side proxy for OGC services (WMS/WFS/WMTS capabilities and
//! features) whose servers lack CORS headers.
//!
//! SSRF hardening: authenticated callers only, http(s) only, optional host
//! allowlist, every resolved address must be public, and the connection is
//! pinned to the vetted address (no DNS-rebinding window). Redirects are not
//! followed and responses are size-capped.

use std::net::SocketAddr;
use std::time::Duration;

use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderValue},
    response::Response,
};
use serde::Deserialize;

use crate::auth::{Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;

const MAX_BYTES: usize = 20 * 1024 * 1024;

#[derive(Deserialize)]
pub struct ProxyQuery {
    url: String,
}

pub use crate::net::is_public_ip;

async fn vet(state: &AppState, raw: &str) -> Result<(url::Url, String, SocketAddr)> {
    let url = url::Url::parse(raw).map_err(|_| AppError::bad("invalid url"))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(AppError::bad("only http(s) urls are allowed"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::bad("credentials in url are not allowed"));
    }
    let host = url.host_str().ok_or_else(|| AppError::bad("url must have a host"))?.to_ascii_lowercase();
    let allow = &state.config.ogc_allowlist;
    if !allow.is_empty() && !allow.iter().any(|a| host == *a || host.ends_with(&format!(".{a}"))) {
        return Err(AppError::Forbidden("host not in OGC proxy allowlist"));
    }
    // Development reaches this machine and the office network; production reaches public hosts over https only.
    let production = state.config.production;
    if production && url.scheme() == "http" {
        return Err(AppError::Forbidden("plain http is not allowed in production; use https"));
    }
    if production && (host == "localhost" || host.ends_with(".localhost") || host.ends_with(".internal") || host.ends_with(".local")) {
        return Err(AppError::Forbidden("internal hosts are not allowed"));
    }
    let port = url.port_or_known_default().unwrap_or(80);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
        .await
        .map_err(|_| AppError::BadGateway("could not resolve host".into()))?
        .collect();
    if addrs.is_empty() || addrs.iter().any(|a| crate::net::always_blocked(a.ip()) || (production && !is_public_ip(a.ip()))) {
        return Err(AppError::Forbidden("url resolves to a non-public address"));
    }
    Ok((url, host, addrs[0]))
}

pub async fn proxy(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Query(q): Query<ProxyQuery>) -> Result<Response> {
    if !state.ogc_limiter.check(&p.user_id.to_string()) || !state.ogc_limiter.check(&meta.ip) {
        return Err(AppError::RateLimited);
    }
    let (url, host, addr) = vet(&state, &q.url).await?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent(concat!("geohub/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .resolve(&host, addr)
        .build()
        .map_err(AppError::internal)?;
    let mut res = client.get(url.as_str()).send().await.map_err(|e| AppError::BadGateway(format!("fetch failed: {}", e.without_url())))?;
    if res.content_length().is_some_and(|l| l as usize > MAX_BYTES) {
        return Err(AppError::BadGateway("upstream response too large".into()));
    }
    let status = res.status();
    let ctype = res.headers().get(header::CONTENT_TYPE).cloned().unwrap_or_else(|| HeaderValue::from_static("application/octet-stream"));
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| AppError::BadGateway("read failed".into()))? {
        if buf.len() + chunk.len() > MAX_BYTES {
            return Err(AppError::BadGateway("upstream response too large".into()));
        }
        buf.extend_from_slice(&chunk);
    }
    let mut out = Response::new(Body::from(buf));
    *out.status_mut() = axum::http::StatusCode::from_u16(status.as_u16()).unwrap_or(axum::http::StatusCode::BAD_GATEWAY);
    out.headers_mut().insert(header::CONTENT_TYPE, ctype);
    out.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=60"));
    // Never let proxied content run as our origin.
    out.headers_mut().insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
    out.headers_mut().insert(header::CONTENT_DISPOSITION, HeaderValue::from_static("inline"));
    Ok(out)
}
