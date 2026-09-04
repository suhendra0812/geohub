use axum::{extract::State, http::StatusCode, Json};
use chrono::{DateTime, Utc};
use sqlx::Row;
use uuid::Uuid;

use super::util::DB_ERR;
use crate::models::{Org, OrgMember};
use crate::state::AppState;

pub async fn organization_handler(
    State(state): State<AppState>,
) -> Result<Json<Org>, (StatusCode, &'static str)> {
    let row = sqlx::query(
        "SELECT id, name, COALESCE(description,''), COALESCE(location,''),
                COALESCE(website,''), COALESCE(founded,''), COALESCE(logo_emoji,'🌐'),
                storage_limit_bytes, storage_used_bytes
         FROM organizations LIMIT 1",
    )
    .fetch_one(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

    Ok(Json(Org {
        id: row.get::<Uuid, _>(0).to_string(),
        name: row.get(1),
        description: row.get(2),
        location: row.get(3),
        website: row.get(4),
        founded: row.get(5),
        logo_emoji: row.get(6),
        storage_limit: row.get(7),
        storage_used: row.get(8),
    }))
}

pub async fn members_handler(
    State(state): State<AppState>,
) -> Result<Json<Vec<OrgMember>>, (StatusCode, &'static str)> {
    let rows = sqlx::query(
        "SELECT id, display_name, username, email, access_level,
                CASE WHEN is_active THEN 'active' ELSE 'invited' END AS status,
                COALESCE(last_login_at, created_at), created_at
         FROM users ORDER BY created_at",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(OrgMember {
            id: r.get::<Uuid, _>(0).to_string(),
            name: r.get(1),
            username: r.get(2),
            email: r.get(3),
            access_level: r.get(4),
            status: r.get(5),
            last_login: r.get::<DateTime<Utc>, _>(6).to_rfc3339(),
            joined_at: r.get::<DateTime<Utc>, _>(7).to_rfc3339(),
        });
    }
    Ok(Json(out))
}
