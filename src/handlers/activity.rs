use axum::{extract::State, http::StatusCode, Json};
use chrono::{DateTime, Utc};
use sqlx::Row;
use uuid::Uuid;

use super::util::DB_ERR;
use crate::auth::AuthUser;
use crate::models::{ActivityItem, Dashboard, Notification};
use crate::state::AppState;

pub async fn activity_handler(
    State(state): State<AppState>,
) -> Result<Json<Vec<ActivityItem>>, (StatusCode, &'static str)> {
    let rows = sqlx::query(
        "SELECT id, user_name, action, COALESCE(target,''), COALESCE(target_type,''), created_at
         FROM activity_log ORDER BY created_at DESC LIMIT 50",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(ActivityItem {
            id: r.get::<Uuid, _>(0).to_string(),
            user: r.get(1),
            action: r.get(2),
            target: r.get(3),
            target_type: r.get(4),
            timestamp: r.get::<DateTime<Utc>, _>(5).to_rfc3339(),
        });
    }
    Ok(Json(out))
}

pub async fn dashboards_handler(
    State(state): State<AppState>,
) -> Result<Json<Vec<Dashboard>>, (StatusCode, &'static str)> {
    let rows = sqlx::query(
        "SELECT id, title, COALESCE(description,''), COALESCE(owner_name,''), updated_at, widgets
         FROM dashboards ORDER BY updated_at DESC",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(Dashboard {
            id: r.get::<Uuid, _>(0).to_string(),
            title: r.get(1),
            description: r.get(2),
            owner: r.get(3),
            updated: r.get::<DateTime<Utc>, _>(4).to_rfc3339(),
            widgets: r.get(5),
        });
    }
    Ok(Json(out))
}

pub async fn notifications_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let rows = sqlx::query(
        "SELECT id, message, read FROM notifications WHERE user_id=$1 ORDER BY created_at DESC",
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let unread = rows.iter().filter(|r| !r.get::<bool, _>(2)).count();
    let items: Vec<Notification> = rows
        .iter()
        .map(|r| Notification {
            id: r.get::<Uuid, _>(0).to_string(),
            message: r.get(1),
            read: r.get(2),
        })
        .collect();

    Ok(Json(serde_json::json!({ "count": unread, "items": items })))
}
