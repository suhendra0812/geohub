use axum::{extract::Path, Json};
use serde::Serialize;

#[derive(Serialize)]
pub struct CatalogItem {
    id: &'static str,
    title: &'static str,
    item_type: &'static str,
    description: &'static str,
    is_public: bool,
    status: &'static str,
}

#[derive(Serialize)]
pub struct MapItem {
    id: &'static str,
    title: &'static str,
    description: &'static str,
    is_public: bool,
    published: bool,
}

pub async fn items_handler() -> impl axum::response::IntoResponse {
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

pub async fn maps_handler() -> impl axum::response::IntoResponse {
    Json(vec![MapItem {
        id: "default-geoportal-map",
        title: "Default Strategic Geoportal Map",
        description: "Default multi-layer map configuration for Nusantara & global GIS assets.",
        is_public: true,
        published: true,
    }])
}

pub async fn tile_handler(
    Path((_tileset, _z, _x, _y)): Path<(String, u8, u32, u32)>,
) -> impl axum::response::IntoResponse {
    (axum::http::StatusCode::NOT_IMPLEMENTED, "tile serving handled by Martin")
}
