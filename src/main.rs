mod auth;
mod handlers;
mod models;
mod state;
mod version;

use axum::{
    http::{header, HeaderValue},
    middleware::{self, Next},
    response::Response,
    routing::get,
    Router,
};
use dotenvy::dotenv;
use sqlx::postgres::PgPoolOptions;
use std::net::SocketAddr;

use handlers::*;
use state::AppState;

async fn cors_middleware(req: axum::extract::Request, next: Next) -> Response {
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, PUT, DELETE, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Content-Type, Authorization"),
    );
    response
}

#[tokio::main]
async fn main() {
    dotenv().ok();
    tracing_subscriber::fmt::init();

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

    let jwt_secret = std::env::var("JWT_SECRET")
        .unwrap_or_else(|_| "dev-secret-change-me".to_string());

    let state = AppState {
        pool,
        jwt_secret,
        app_version,
        db_schema_version,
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
        .layer(middleware::from_fn(cors_middleware));

    let addr = SocketAddr::from(([0, 0, 0, 0], 8080));
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    tracing::info!("Geoportal GIS Server listening on {}", addr);
    axum::serve(listener, api_routes).await.unwrap();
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
