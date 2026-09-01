mod auth;
mod handlers;
mod models;
mod state;

use axum::{
    extract::Path,
    http::{header, HeaderValue},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use dotenvy::dotenv;
use serde::Serialize;
use sqlx::postgres::PgPoolOptions;
use std::net::SocketAddr;

use handlers::*;
use state::AppState;

#[derive(Serialize)]
struct CatalogItem {
    id: &'static str,
    title: &'static str,
    item_type: &'static str,
    description: &'static str,
    is_public: bool,
    status: &'static str,
}

#[derive(Serialize)]
struct MapItem {
    id: &'static str,
    title: &'static str,
    description: &'static str,
    is_public: bool,
    published: bool,
}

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

async fn items_handler() -> impl IntoResponse {
    Json(vec![
        CatalogItem {
            id: "indonesia-regions",
            title: "Indonesia Strategic Regions & IKN",
            item_type: "vector",
            description: "Provinces, Capital regions, and new Nusantara Capital (IKN) boundary polygon geometries.",
            is_public: true,
            status: "ready",
        },
        CatalogItem {
            id: "world-megacities",
            title: "Major Global Megacities",
            item_type: "vector",
            description: "World population hubs, capitals, elevation, and metropolitan statistical areas.",
            is_public: true,
            status: "ready",
        },
        CatalogItem {
            id: "live-earthquakes",
            title: "Live Global Earthquakes (USGS M2.5+)",
            item_type: "live",
            description: "Real-time seismic activity feed from USGS with magnitude, depth, and intensity telemetry.",
            is_public: true,
            status: "ready",
        },
        CatalogItem {
            id: "renewable-energy",
            title: "Renewable Energy Facilities",
            item_type: "vector",
            description: "Major solar PV, onshore & offshore wind farms, and geothermal installations.",
            is_public: true,
            status: "ready",
        },
    ])
}

async fn maps_handler() -> impl IntoResponse {
    Json(vec![MapItem {
        id: "default-geoportal-map",
        title: "Default Strategic Geoportal Map",
        description: "Default multi-layer map configuration for Nusantara & global GIS assets.",
        is_public: true,
        published: true,
    }])
}

async fn tile_handler(Path((_tileset, _z, _x, _y)): Path<(String, u8, u32, u32)>) -> impl IntoResponse {
    (axum::http::StatusCode::NOT_IMPLEMENTED, "tile serving handled by Martin")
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

    // Apply schema + seed (idempotent)
    run_sql_file(&pool, "sql/schema.sql").await;
    run_sql_file(&pool, "sql/seed.sql").await;

    let jwt_secret = std::env::var("JWT_SECRET")
        .unwrap_or_else(|_| "dev-secret-change-me".to_string());

    let state = AppState { pool, jwt_secret };

    let api_routes = Router::new()
        .route("/health", get(health_handler))
        .route("/api/health", get(health_handler))
        .route("/api/auth/login", axum::routing::post(login_handler))
        .route("/api/me", get(me_handler))
        .route("/api/assets", get(assets_handler).post(create_asset_handler))
        .route(
            "/api/assets/:asset_id",
            get(get_asset_handler)
                .put(update_asset_handler)
                .delete(delete_asset_handler),
        )
        .route("/api/teams", get(teams_handler))
        .route("/api/teams/:team_id/toggle", get(team_toggle_handler))
        .route("/api/organization", get(organization_handler))
        .route("/api/organization/members", get(members_handler))
        .route("/api/activity", get(activity_handler))
        .route("/api/dashboards", get(dashboards_handler))
        .route("/api/notifications", get(notifications_handler))
        .route("/api/items", get(items_handler))
        .route("/api/maps", get(maps_handler))
        .route("/tiles/:tileset/:z/:x/:y", get(tile_handler))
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
            if let Err(e) = sqlx::raw_sql(&sql).execute(pool).await {
                tracing::error!("failed to apply {}: {}", path, e);
            } else {
                tracing::info!("applied {}", path);
            }
        }
        Err(e) => tracing::warn!("could not read {}: {}", path, e),
    }
}
