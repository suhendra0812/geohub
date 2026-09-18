use axum::{
    extract::Query,
    http::{HeaderValue, StatusCode},
    response::Response,
};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct OgcProxyQuery {
    pub url: String,
}

/// Generic server-side proxy for OGC services (GetCapabilities / GetFeature).
/// Browser-side fetches to arbitrary OGC endpoints often fail due to missing
/// CORS headers, so the frontend falls back to this endpoint. It forwards the
/// upstream status code and Content-Type so capabilities and feature parsers
/// behave exactly like a direct fetch.
pub async fn ogc_proxy_handler(
    Query(q): Query<OgcProxyQuery>,
) -> Result<Response, (StatusCode, String)> {
    if !q.url.starts_with("http://") && !q.url.starts_with("https://") {
        return Err((
            StatusCode::BAD_REQUEST,
            "url must start with http:// or https://".to_string(),
        ));
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .user_agent("geohub-cms/0.1")
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to build http client".to_string(),
            )
        })?;

    let resp = client
        .get(&q.url)
        .send()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "failed to fetch upstream url".to_string()))?;

    let status = resp.status();
    let content_type = resp
        .headers()
        .get("content-type")
        .cloned()
        .unwrap_or_else(|| HeaderValue::from_static("application/octet-stream"));
    let bytes = resp
        .bytes()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "failed to read upstream response".to_string()))?;

    Response::builder()
        .status(status)
        .header("content-type", content_type)
        .body(axum::body::Body::from(bytes))
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "failed to build response".to_string()))
}