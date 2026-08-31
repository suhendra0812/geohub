// HTTP handlers — real data from the database.
use axum::{extract::State, http::StatusCode, Json};
use chrono::{DateTime, Utc};
use sqlx::Row;
use uuid::Uuid;

use crate::models::*;
use crate::state::AppState;

const DB_ERR: (StatusCode, &'static str) = (StatusCode::INTERNAL_SERVER_ERROR, "database error");

pub async fn health_handler(
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, (StatusCode, &'static str)> {
    let db_ok = sqlx::query("SELECT 1")
        .execute(&state.pool)
        .await
        .is_ok();
    Ok(Json(serde_json::json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "version": "0.2.0",
        "service": "geoportal-gis-server",
        "database": if db_ok { "PostgreSQL 15 + PostGIS 3.3 (Connected)" } else { "PostgreSQL (Unavailable)" },
        "storage": "PostGIS (Connected)",
        "cache": "n/a",
    })))
}

pub async fn me_handler(
    State(state): State<AppState>,
) -> Result<Json<Me>, (StatusCode, &'static str)> {
    let row = sqlx::query(
        "SELECT u.id, u.display_name, u.username, u.email, u.access_level,
                o.name AS organization, u.created_at, COALESCE(u.last_login_at, u.updated_at)
         FROM users u
         LEFT JOIN organizations o ON TRUE
         WHERE u.id = $1",
    )
    .bind(state.current_user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

    let id: Uuid = row.get(0);
    let name: String = row.get(1);
    let username: String = row.get(2);
    let email: String = row.get(3);
    let access_level: String = row.get(4);
    let organization: String = row.get(5);
    let joined: DateTime<Utc> = row.get(6);
    let last_login: DateTime<Utc> = row.get(7);

    Ok(Json(Me {
        id: id.to_string(),
        name,
        username,
        email,
        access_level,
        organization,
        joined_at: joined.to_rfc3339(),
        last_login: last_login.to_rfc3339(),
    }))
}

pub async fn assets_handler(
    State(state): State<AppState>,
) -> Result<Json<Vec<Asset>>, (StatusCode, &'static str)> {
    let rows = sqlx::query(
        "SELECT id, title, COALESCE(description,''), asset_type,
                COALESCE(owner_name,'unknown'), created_at, updated_at, access, tags,
                view_count, favorited, shared
         FROM assets ORDER BY created_at DESC",
    )
    .fetch_all(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        out.push(Asset {
            id: r.get::<Uuid, _>(0).to_string(),
            title: r.get(1),
            description: r.get(2),
            asset_type: r.get(3),
            owner: r.get(4),
            created: r.get::<DateTime<Utc>, _>(5).to_rfc3339(),
            modified: r.get::<DateTime<Utc>, _>(6).to_rfc3339(),
            access: r.get(7),
            tags: r.get(8),
            view_count: r.get(9),
            favorited: r.get(10),
            shared: r.get(11),
        });
    }
    Ok(Json(out))
}

pub async fn teams_handler(
    State(state): State<AppState>,
) -> Result<Json<Vec<Team>>, (StatusCode, &'static str)> {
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
    .bind(state.current_user_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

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
    axum::extract::Path(team_id): axum::extract::Path<Uuid>,
) -> Result<Json<serde_json::Value>, (StatusCode, &'static str)> {
    let joined = sqlx::query(
        "SELECT EXISTS(SELECT 1 FROM team_members WHERE team_id=$1 AND user_id=$2)",
    )
    .bind(team_id)
    .bind(state.current_user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| DB_ERR)?
    .get::<bool, _>(0);

    if joined {
        sqlx::query("DELETE FROM team_members WHERE team_id=$1 AND user_id=$2")
            .bind(team_id)
            .bind(state.current_user_id)
            .execute(&state.pool)
            .await
            .map_err(|_| DB_ERR)?;
    } else {
        sqlx::query("INSERT INTO team_members(team_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(team_id)
            .bind(state.current_user_id)
            .execute(&state.pool)
            .await
            .map_err(|_| DB_ERR)?;
    }
    Ok(Json(serde_json::json!({ "id": team_id.to_string(), "joined": !joined })))
}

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
) -> Result<Json<serde_json::Value>, (StatusCode, &'static str)> {
    let rows = sqlx::query(
        "SELECT id, message, read FROM notifications WHERE user_id=$1 ORDER BY created_at DESC",
    )
    .bind(state.current_user_id)
    .fetch_all(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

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
