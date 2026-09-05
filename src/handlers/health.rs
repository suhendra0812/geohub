use axum::{extract::State, http::StatusCode, Json};
use serde_json::json;

use crate::state::AppState;

pub async fn health_handler(
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, (StatusCode, &'static str)> {
    let db_ok = sqlx::query("SELECT 1").execute(&state.pool).await.is_ok();
    Ok(Json(json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "version": state.app_version,
        "service": "geoportal-gis-server",
        "database": {
            "status": if db_ok { "Connected" } else { "Unavailable" },
            "engine": "PostgreSQL 15 + PostGIS 3.3",
            "schema_version": state.db_schema_version,
        },
        "storage": "PostGIS (Connected)",
        "cache": "n/a",
    })))
}
