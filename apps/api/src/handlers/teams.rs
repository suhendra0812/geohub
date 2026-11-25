use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use sqlx::Row;
use uuid::Uuid;

use super::util::db_err;
use crate::auth::AuthUser;
use crate::models::Team;
use crate::state::AppState;

// --- teams ---
pub async fn teams_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
) -> Result<Json<Vec<Team>>, (StatusCode, String)> {
    let rows = sqlx::query(
        "SELECT t.id, t.name, COALESCE(t.description,''),
                COUNT(DISTINCT tm.user_id)::bigint AS mc,
                (SELECT count(*)::bigint FROM assets a WHERE a.title ILIKE '%' || t.name || '%') AS ac,
                t.access,
                COALESCE(t.owner_name,''),
                t.created_at,
                EXISTS(SELECT 1 FROM team_members me WHERE me.team_id = t.id AND me.user_id = $1) AS joined
         FROM teams t
         LEFT JOIN team_members tm ON tm.team_id = t.id
         GROUP BY t.id, t.name, t.description, t.access, t.owner_name, t.created_at
         ORDER BY t.created_at DESC",
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| db_err())?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(Team {
            id: r.get::<Uuid, _>(0).to_string(),
            name: r.get(1),
            description: r.get(2),
            member_count: r.get(3),
            asset_count: r.get(4),
            access: r.get(5),
            owner: r.get(6),
            created: r.get::<DateTime<Utc>, _>(7).to_rfc3339(),
            tags: vec!["pemetaan".into(), "geohub".into()],
            joined: r.get(8),
        });
    }
    Ok(Json(out))
}

pub async fn team_toggle_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
    Path(team_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let joined = sqlx::query(
        "SELECT EXISTS(SELECT 1 FROM team_members WHERE team_id=$1 AND user_id=$2)",
    )
    .bind(team_id)
    .bind(user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .get::<bool, _>(0);

    if joined {
        sqlx::query("DELETE FROM team_members WHERE team_id=$1 AND user_id=$2")
            .bind(team_id)
            .bind(user_id)
            .execute(&state.pool)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else {
        sqlx::query(
            "INSERT INTO team_members(team_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        )
        .bind(team_id)
        .bind(user_id)
        .execute(&state.pool)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    Ok(Json(serde_json::json!({ "id": team_id.to_string(), "joined": !joined })))
}
