use axum::{extract::State, Json};
use serde_json::{json, Value};

use crate::state::AppState;

pub async fn health(State(state): State<AppState>) -> Json<Value> {
    let db: Option<(String, String)> =
        sqlx::query_as("SELECT split_part(version(), ' ', 2), postgis_lib_version()").fetch_optional(&state.db).await.ok().flatten();
    let schema: Option<(i64,)> =
        sqlx::query_as("SELECT max(version) FROM _sqlx_migrations WHERE success").fetch_optional(&state.db).await.ok().flatten();
    Json(json!({
        "status": if db.is_some() { "ok" } else { "degraded" },
        "service": "geohub-api",
        "version": state.config.app_version,
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "database": {
            "status": if db.is_some() { "connected" } else { "unavailable" },
            "postgres": db.as_ref().map(|d| d.0.clone()),
            "postgis": db.as_ref().map(|d| d.1.clone()),
            "schema_version": schema.map(|s| s.0),
        },
        "storage": if state.storage.is_some() { "configured" } else { "disabled" },
    }))
}
