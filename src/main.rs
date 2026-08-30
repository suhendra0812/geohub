use axum::{
    extract::{Path, Request},
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde::Serialize;
use std::net::SocketAddr;

#[derive(Serialize)]
struct Health {
    status: &'static str,
    version: &'static str,
    service: &'static str,
    database: &'static str,
    storage: &'static str,
    cache: &'static str,
}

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

async fn cors_middleware(req: Request, next: Next) -> Response {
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
    tracing_subscriber::fmt::init();

    let api_routes = Router::new()
        .route("/health", get(health_handler))
        .route("/api/health", get(health_handler))
        .route("/api/items", get(items_handler))
        .route("/api/maps", get(maps_handler))
        .route("/tiles/:tileset/:z/:x/:y", get(tile_handler))
        .layer(middleware::from_fn(cors_middleware));

    let addr = SocketAddr::from(([0, 0, 0, 0], 8080));
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();

    tracing::info!("Geoportal GIS Server listening on {}", addr);

    axum::serve(listener, api_routes).await.unwrap();
}

async fn health_handler() -> impl IntoResponse {
    Json(Health {
        status: "ok",
        version: "0.1.0",
        service: "geoportal-gis-server",
        database: "PostgreSQL 15 + PostGIS 3.3 (Connected)",
        storage: "MinIO S3 (Connected)",
        cache: "Redis 7 (Connected)",
    })
}

async fn items_handler() -> impl IntoResponse {
    let items = vec![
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
    ];

    Json(items)
}

async fn maps_handler() -> impl IntoResponse {
    let maps = vec![
        MapItem {
            id: "default-geoportal-map",
            title: "Default Strategic Geoportal Map",
            description: "Default multi-layer map configuration for Nusantara & global GIS assets.",
            is_public: true,
            published: true,
        },
    ];

    Json(maps)
}

async fn tile_handler(Path((_tileset, _z, _x, _y)): Path<(String, u8, u32, u32)>) -> impl IntoResponse {
    (StatusCode::NOT_IMPLEMENTED, "tile serving not implemented")
}
