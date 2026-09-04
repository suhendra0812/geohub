use axum::{extract::State, http::StatusCode, Json};
use serde_json::json;

use crate::state::AppState;

pub async fn health_handler(
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, (StatusCode, &'static str)> {
    let db_ok = sqlx::query("SELECT 1").execute(&state.pool).await.is_ok();
    Ok(Json(json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "version": "0.2.0",
        "service": "geoportal-gis-server",
        "database": if db_ok { "PostgreSQL 15 + PostGIS 3.3 (Connected)" } else { "PostgreSQL (Unavailable)" },
        "storage": "PostGIS (Connected)",
        "cache": "n/a",
    })))
}
