mod auth;
mod handlers;
mod models;
mod rate_limit;
mod state;
mod version;

use axum::{
    extract::DefaultBodyLimit,
    http::{header, HeaderValue, Method},
    routing::get,
    Router,
};
use dotenvy::dotenv;
use sqlx::postgres::PgPoolOptions;
use std::{net::SocketAddr, time::Duration};
use tower_http::{
    cors::{AllowHeaders, CorsLayer},
    set_header::SetResponseHeaderLayer,
};

use handlers::*;
use state::AppState;

fn build_cors_layer() -> CorsLayer {
    // CORS_ALLOWED_ORIGINS="https://app.example.com,https://admin.example.com"
    // Empty / "*" = allow any origin (dev only). Production should set explicit list.
    let origins_env = std::env::var("CORS_ALLOWED_ORIGINS").unwrap_or_default();
    let origins_trimmed = origins_env.trim();

    if origins_trimmed.is_empty() || origins_trimmed == "*" {
        tracing::warn!("CORS_ALLOWED_ORIGINS not set — allowing any origin (dev mode). Set explicit origins in production.");
        return CorsLayer::permissive()
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(AllowHeaders::mirror_request());
    }

    let mut layer = CorsLayer::new()
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(AllowHeaders::mirror_request());

    let mut valid_origins = 0usize;
    for origin in origins_trimmed.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        match origin.parse::<axum::http::HeaderValue>() {
            Ok(hv) => {
                layer = layer.allow_origin(hv);
                valid_origins += 1;
            }
            Err(e) => {
                tracing::warn!("Invalid CORS origin '{}' skipped: {}", origin, e);
            }
        }
    }

    if valid_origins == 0 {
        tracing::warn!("No valid CORS origins parsed — falling back to permissive (dev).");
        return CorsLayer::permissive()
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers(AllowHeaders::mirror_request());
    }

    layer
}

#[tokio::main]
async fn main() {
    dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env().add_directive("info".parse().unwrap()))
        .init();

    let database_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://geoportal:geoportal_pass@localhost:5432/geoportal".to_string());

    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&database_url)
        .await
        .expect("failed to connect to database");

    tracing::info!("Connected to database");

    let app_version = version::app_version().to_string();
    tracing::info!("GeoPortal GIS Server v{}", app_version);

    // Apply schema + seed (idempotent)
    run_sql_file(&pool, "sql/schema.sql").await;
    run_sql_file(&pool, "sql/seed.sql").await;

    // Record DB schema version
    version::apply_db_version(&pool).await;
    let db_schema_version = version::applied_db_version(&pool)
        .await
        .unwrap_or_else(|| version::DB_SCHEMA_VERSION.to_string());

    let jwt_secret = match std::env::var("JWT_SECRET") {
        Ok(s) if s.len() >= 32 => s,
        Ok(s) if !s.is_empty() => {
            tracing::warn!("JWT_SECRET is too short ({} chars) — must be >=32 for HS256 security", s.len());
            s
        }
        _ => {
            // In production require explicit secret; in dev allow fallback with warning.
            let is_prod = std::env::var("APP_ENV").map(|v| v == "production").unwrap_or(false)
                || std::env::var("RUST_ENV").map(|v| v == "production").unwrap_or(false);
            if is_prod {
                panic!("JWT_SECRET must be set (>=32 chars) in production (APP_ENV=production)");
            }
            tracing::warn!("JWT_SECRET not set — using insecure dev default. Set a 32+ char secret in production.");
            "dev-secret-change-me-please-set-JWT_SECRET-32chars".to_string()
        }
    };

    let state = AppState {
        pool,
        jwt_secret,
        app_version,
        db_schema_version,
        login_limiter: rate_limit::RateLimiter::new(5, Duration::from_secs(60)),
        ogc_limiter: rate_limit::RateLimiter::new(30, Duration::from_secs(60)),
    };

    let api_routes = Router::new()
        .route("/health", get(health_handler))
        .route("/api/health", get(health_handler))
        .route("/api/auth/login", axum::routing::post(login_handler))
        .route("/api/me", get(me_handler))
        .route("/api/assets", get(assets_handler).post(create_asset_handler))
        .route(
            "/api/assets/{asset_id}",
            get(get_asset_handler)
                .put(update_asset_handler)
                .delete(delete_asset_handler),
        )
        .route("/api/teams", get(teams_handler))
        .route("/api/teams/{team_id}/toggle", get(team_toggle_handler))
        .route("/api/organization", get(organization_handler))
        .route("/api/organization/members", get(members_handler))
        .route("/api/activity", get(activity_handler))
        .route("/api/dashboards", get(dashboards_handler))
        .route("/api/notifications", get(notifications_handler))
        .route("/api/items", get(items_handler))
        .route("/api/maps", get(maps_handler))
        .route("/api/ogc/proxy", get(ogc_proxy_handler))
        .route("/tiles/{tileset}/{z}/{x}/{y}", get(tile_handler))
        .with_state(state)
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_FRAME_OPTIONS,
            HeaderValue::from_static("SAMEORIGIN"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_XSS_PROTECTION,
            HeaderValue::from_static("1; mode=block"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::REFERRER_POLICY,
            HeaderValue::from_static("strict-origin-when-cross-origin"),
        ))
        .layer(build_cors_layer());

    let addr = SocketAddr::from(([0, 0, 0, 0], 8080));
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    tracing::info!("Geoportal GIS Server listening on {}", addr);
    axum::serve(listener, api_routes)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .unwrap();
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install signal handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("Shutdown signal received, starting graceful shutdown");
}

async fn run_sql_file(pool: &sqlx::PgPool, path: &str) {
    match tokio::fs::read_to_string(path).await {
        Ok(sql) => {
            if let Err(e) = sqlx::raw_sql(sqlx::AssertSqlSafe(sql)).execute(pool).await {
                tracing::error!("failed to apply {}: {}", path, e);
            } else {
                tracing::info!("applied {}", path);
            }
        }
        Err(e) => tracing::warn!("could not read {}: {}", path, e),
    }
}
