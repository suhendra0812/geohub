pub mod admin;
pub mod assets;
pub mod auth;
pub mod branding;
pub mod conflicts;
pub mod datasources;
pub mod features;
pub mod fileexports;
pub mod fileimports;
pub mod files;
pub mod folders;
pub mod health;
pub mod history;
pub mod imports;
pub mod mfa;
pub mod ogc;
pub mod ogc_features;
pub mod oidc;
pub mod rasters;
pub mod relations;
pub mod schema;
pub mod sso;
pub mod teams;
pub mod tiles;

use std::time::Duration;

use axum::{
    extract::DefaultBodyLimit,
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    routing::{delete, get, post, put},
    Router,
};
use tower_http::{
    compression::CompressionLayer,
    cors::{AllowOrigin, CorsLayer},
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
    set_header::SetResponseHeaderLayer,
    timeout::TimeoutLayer,
    trace::TraceLayer,
};

use crate::state::AppState;

const BIG_BODY: usize = 64 * 1024 * 1024;

pub fn router(state: AppState) -> Router {
    let data_routes = Router::new()
        .route("/api/assets/{id}/features", get(features::read).put(features::replace))
        .route("/api/assets/{id}/sync", get(features::pull).post(features::push))
        .route("/api/assets/{id}/features/{fid}/history", get(history::feature_history))
        .route("/api/assets/{id}/features/{fid}/restore", post(history::restore))
        .route("/api/assets/{id}/relations", get(relations::list).post(relations::create))
        .route("/api/assets/{id}/relations/{rid}", delete(relations::delete))
        .route("/api/assets/{id}/relations/{rid}/counts", get(relations::counts))
        .route("/api/assets/{id}/conflicts", get(conflicts::list))
        .route("/api/assets/{id}/conflicts/{cid}/apply", post(conflicts::apply))
        .route("/api/assets/{id}/conflicts/{cid}/dismiss", post(conflicts::dismiss))
        .layer(DefaultBodyLimit::max(BIG_BODY));

    let api = Router::new()
        .route("/health", get(health::health))
        .route("/api/health", get(health::health))
        // auth & profile
        // branding is public: the sign-in page shows it
        .route("/api/branding", get(branding::get))
        .route("/api/branding/{org}/{slot}", get(branding::image))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/refresh", post(auth::refresh))
        .route("/api/auth/mfa", post(mfa::verify))
        .route("/api/auth/providers", get(oidc::providers))
        .route("/api/auth/oidc/login", get(oidc::start))
        .route("/api/auth/oidc/callback", get(oidc::callback))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/me", get(auth::me).patch(auth::update_me))
        .route("/api/me/password", post(auth::change_password))
        .route("/api/me/mfa", get(mfa::status))
        .route("/api/me/mfa/setup", post(mfa::setup))
        .route("/api/me/mfa/enable", post(mfa::enable))
        .route("/api/me/mfa/disable", post(mfa::disable))
        .route("/api/me/sessions", get(auth::list_sessions))
        .route("/api/me/sessions/{id}", delete(auth::revoke_session))
        .route("/api/me/api-keys", get(auth::list_api_keys).post(auth::create_api_key))
        .route("/api/me/api-keys/{id}", delete(auth::revoke_api_key))
        .route("/api/notifications", get(admin::notifications))
        .route("/api/notifications/read", post(admin::read_notifications))
        // content
        .route("/api/assets", get(assets::list).post(assets::create))
        .route("/api/assets/move", post(folders::move_items))
        .route("/api/folders", get(folders::list).post(folders::create))
        .route("/api/folders/{id}", axum::routing::patch(folders::rename).delete(folders::delete))
        .route("/api/assets/{id}", get(assets::get).put(assets::update).patch(assets::update).delete(assets::delete))
        .route("/api/assets/{id}/favorite", post(assets::favorite).delete(assets::unfavorite))
        .route("/api/assets/{id}/shares", get(assets::list_shares).put(assets::put_share))
        .route("/api/assets/{id}/shares/{ptype}/{pid}", delete(assets::delete_share))
        .route("/api/assets/{id}/policies", get(assets::list_policies).post(assets::create_policy))
        .route("/api/assets/{id}/policies/{pid}", delete(assets::delete_policy))
        .route("/api/assets/{id}/access", get(assets::effective_access))
        .route("/api/assets/{id}/schema", get(schema::get).put(schema::put))
        .route("/api/assets/{id}/upload", post(files::upload_url))
        .route("/api/assets/{id}/upload/complete", post(files::upload_complete))
        .route("/api/assets/{id}/download", get(files::download))
        .route("/api/assets/{id}/raster", post(rasters::process))
        .route("/api/assets/{id}/raster/cog", get(rasters::cog))
        .route("/api/assets/{id}/features/{fid}/attachments", get(files::list_attachments).post(files::create_attachment))
        .route("/api/attachments/{aid}", get(files::get_attachment).delete(files::delete_attachment))
        .route("/api/attachments/{aid}/complete", post(files::complete_attachment))
        .route("/api/tiles/{id}/{z}/{x}/{y}", get(tiles::tile))
        .route("/api/activity", get(admin::activity))
        // teams
        .route("/api/teams", get(teams::list).post(teams::create))
        .route("/api/teams/{id}", get(teams::get).patch(teams::update).delete(teams::delete))
        .route("/api/teams/{id}/join", post(teams::join))
        .route("/api/teams/{id}/leave", post(teams::leave))
        .route("/api/teams/{id}/members", put(teams::put_member))
        .route("/api/teams/{id}/members/{uid}", delete(teams::remove_member))
        // organization & administration
        .route("/api/organization", get(admin::org).patch(admin::update_org))
        .route("/api/organization/branding", put(branding::put_text))
        .route("/api/organization/branding/{slot}", put(branding::put_image).delete(branding::delete_image))
        .route("/api/organization/members", get(admin::members).post(admin::create_member))
        .route("/api/organization/members/{id}", axum::routing::patch(admin::update_member))
        .route("/api/organization/privileges", get(admin::privileges_catalog))
        .route("/api/organization/audit", get(admin::audit_log))
        .route("/api/organization/sso", get(sso::get).put(sso::put).delete(sso::remove))
        .route("/api/organization/sso/test", post(sso::test))
        // integrations
        .route("/api/ogc/proxy", get(ogc::proxy))
        // read-only OGC API - Features
        .route("/ogc", get(ogc_features::landing))
        .route("/ogc/conformance", get(ogc_features::conformance))
        .route("/ogc/api", get(ogc_features::api_description))
        .route("/ogc/collections", get(ogc_features::collections))
        .route("/ogc/collections/{id}", get(ogc_features::collection))
        .route("/ogc/collections/{id}/items", get(ogc_features::items))
        .route("/ogc/collections/{id}/items/{fid}", get(ogc_features::item))
        .route("/api/datasources/kinds", get(datasources::kinds))
        .route("/api/assets/{id}/secrets", put(datasources::put_secrets))
        .route("/api/assets/{id}/datasource/test", post(datasources::test))
        .route("/api/assets/{id}/datasource/resources", get(datasources::resources))
        .route("/api/assets/{id}/datasource/describe", get(datasources::describe))
        .route("/api/assets/{id}/datasource/preview", get(datasources::preview))
        .route("/api/assets/{id}/datasource/import", post(imports::create))
        .route("/api/assets/{id}/refresh", post(imports::refresh))
        .route("/api/assets/{id}/import-runs", get(imports::runs))
        .route("/api/assets/{id}/import", put(imports::update))
        .route("/api/assets/{id}/import/detach", post(imports::detach))
        // file import
        .route("/api/assets/{id}/exports", post(fileexports::create))
        .route("/api/exports/{id}", get(fileexports::get))
        .route("/api/exports/{id}/download", get(fileexports::download))
        .route("/api/imports/files", post(fileimports::create))
        .route("/api/imports/files/{id}", get(fileimports::get))
        .route("/api/imports/files/{id}/inspect", post(fileimports::inspect))
        .route("/api/imports/files/{id}/import", post(fileimports::import))
        .merge(data_routes)
        .fallback(|| async {
            (StatusCode::NOT_FOUND, axum::Json(serde_json::json!({ "error": { "code": "not_found", "message": "no such endpoint" } })))
        })
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .with_state(state.clone());

    let x_request_id = HeaderName::from_static("x-request-id");
    api.layer(CompressionLayer::new())
        .layer(TimeoutLayer::with_status_code(StatusCode::REQUEST_TIMEOUT, Duration::from_secs(60)))
        .layer(security_header(header::X_CONTENT_TYPE_OPTIONS, "nosniff"))
        .layer(security_header(header::X_FRAME_OPTIONS, "DENY"))
        .layer(security_header(header::REFERRER_POLICY, "strict-origin-when-cross-origin"))
        .layer(security_header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; frame-ancestors 'none'"))
        .layer(security_header(HeaderName::from_static("cross-origin-resource-policy"), "same-site"))
        .layer(cors(&state.config.cors_origins))
        .layer(PropagateRequestIdLayer::new(x_request_id.clone()))
        .layer(TraceLayer::new_for_http())
        .layer(SetRequestIdLayer::new(x_request_id, MakeRequestUuid))
}

fn security_header(name: HeaderName, value: &'static str) -> SetResponseHeaderLayer<HeaderValue> {
    SetResponseHeaderLayer::if_not_present(name, HeaderValue::from_static(value))
}

fn cors(origins: &[String]) -> CorsLayer {
    let base = CorsLayer::new()
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE, Method::OPTIONS])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, header::ACCEPT])
        .expose_headers([HeaderName::from_static("x-total-count"), HeaderName::from_static("x-request-id")])
        .max_age(Duration::from_secs(3600));
    if origins.iter().any(|o| o == "*") {
        tracing::warn!("CORS allows any origin (development only)");
        return base.allow_origin(AllowOrigin::any());
    }
    let list: Vec<HeaderValue> = origins.iter().filter_map(|o| o.parse().ok()).collect();
    // No origins configured → same-origin only (the web app is served behind the same host).
    base.allow_origin(list).allow_credentials(true)
}
