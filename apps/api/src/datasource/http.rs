//! Guarded HTTP for the REST and ArcGIS connectors.
//!
//! Every request (and every redirect target) is vetted by the network guard
//! and pinned to the vetted address. Credentials in URLs are refused, bodies
//! are size-capped, and auth headers are dropped when a redirect leaves the
//! original host.

use std::time::Duration;

use reqwest::header::{HeaderMap, LOCATION};
use reqwest::Method;
use serde_json::Value;
use url::Url;

use super::{ConnectorCtx, ConnectorError};

const MAX_REDIRECTS: usize = 3;

/// `(scheme, host, port)`; an https→http change counts as another origin.
pub fn origin_of(u: &Url) -> (String, String, u16) {
    (u.scheme().to_string(), u.host_str().unwrap_or_default().to_ascii_lowercase(), u.port_or_known_default().unwrap_or(0))
}

pub enum Body<'a> {
    None,
    Form(&'a [(String, String)]),
}

/// Sends a request and returns `(status, body)`; 401/403 map to `Auth`.
pub async fn send(
    ctx: &ConnectorCtx,
    method: Method,
    url: &Url,
    headers: &HeaderMap,
    query: &[(String, String)],
    body: Body<'_>,
) -> Result<Vec<u8>, ConnectorError> {
    let mut url = url.clone();
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    }
    let origin = origin_of(&url);
    let mut headers = headers.clone();
    for _ in 0..=MAX_REDIRECTS {
        if url.scheme() != "http" && url.scheme() != "https" {
            return Err(ConnectorError::Config("only http(s) urls are allowed".into()));
        }
        if !url.username().is_empty() || url.password().is_some() {
            return Err(ConnectorError::Config("credentials in the url are not allowed".into()));
        }
        let host = url.host_str().ok_or_else(|| ConnectorError::Config("url must have a host".into()))?.to_ascii_lowercase();
        let port = url.port_or_known_default().unwrap_or(80);
        let addrs = crate::net::resolve_checked(&ctx.net, &host, port).await?;
        ctx.net.check_scheme(url.scheme(), &addrs)?;
        // Every header the caller set (auth, API key, extra headers, Referer)
        // is ours to protect: none of them leaves the configured origin.
        if origin_of(&url) != origin {
            headers.clear();
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .user_agent(concat!("geohub/", env!("CARGO_PKG_VERSION")))
            .redirect(reqwest::redirect::Policy::none())
            .resolve(host.trim_matches(['[', ']']), addrs[0])
            .build()
            .map_err(|_| ConnectorError::Network("client setup failed".into()))?;
        let mut req = client.request(method.clone(), url.as_str()).headers(headers.clone());
        if let Body::Form(f) = body {
            req = req.form(f);
        }
        let mut res = req.send().await.map_err(|e| {
            let timeout = e.is_timeout();
            // The URL may carry an API key in its query, so it is left out.
            tracing::warn!(error = ?e.without_url(), host = %host, "data source request failed");
            ConnectorError::Network(if timeout { "timed out".into() } else { "request failed".into() })
        })?;
        let status = res.status();
        if status.is_redirection() {
            if matches!(body, Body::Form(_)) {
                // A form carries credentials (token requests): never re-send it elsewhere.
                return Err(ConnectorError::Source("the token service redirected; set its final URL".into()));
            }
            let loc = res
                .headers()
                .get(LOCATION)
                .and_then(|l| l.to_str().ok())
                .ok_or_else(|| ConnectorError::Source("redirect without location".into()))?;
            url = url.join(loc).map_err(|_| ConnectorError::Source("bad redirect".into()))?;
            continue;
        }
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(ConnectorError::Auth);
        }
        if !status.is_success() {
            return Err(ConnectorError::Source(format!("HTTP {}", status.as_u16())));
        }
        if res.content_length().is_some_and(|l| l as usize > ctx.max_page_bytes) {
            return Err(too_large(ctx));
        }
        let mut buf = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| ConnectorError::Network("read failed".into()))? {
            if buf.len() + chunk.len() > ctx.max_page_bytes {
                return Err(too_large(ctx));
            }
            buf.extend_from_slice(&chunk);
        }
        return Ok(buf);
    }
    Err(ConnectorError::Source("too many redirects".into()))
}

fn too_large(ctx: &ConnectorCtx) -> ConnectorError {
    ConnectorError::Limit(format!("a response is larger than the limit ({} bytes)", ctx.max_page_bytes))
}

pub async fn get_json(ctx: &ConnectorCtx, url: &Url, headers: &HeaderMap, query: &[(String, String)]) -> Result<Value, ConnectorError> {
    let body = send(ctx, Method::GET, url, headers, query, Body::None).await?;
    serde_json::from_slice(&body).map_err(|_| ConnectorError::Source("the response is not JSON".into()))
}

pub async fn post_form(ctx: &ConnectorCtx, url: &Url, headers: &HeaderMap, form: &[(String, String)]) -> Result<Value, ConnectorError> {
    let body = send(ctx, Method::POST, url, headers, &[], Body::Form(form)).await?;
    serde_json::from_slice(&body).map_err(|_| ConnectorError::Source("the response is not JSON".into()))
}
