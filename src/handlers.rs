// HTTP handlers — real data from the database.
use axum::{extract::State, http::StatusCode, Json};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::{self, AuthUser};
use crate::models::*;
use crate::state::AppState;

const DB_ERR: (StatusCode, &'static str) = (StatusCode::INTERNAL_SERVER_ERROR, "database error");
fn db_err() -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, "database error".to_string())
}
const TOKEN_TTL_SECS: i64 = 60 * 60 * 24; // 24h

pub async fn health_handler(
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, (StatusCode, &'static str)> {
    let db_ok = sqlx::query("SELECT 1").execute(&state.pool).await.is_ok();
    Ok(Json(serde_json::json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "version": "0.2.0",
        "service": "geoportal-gis-server",
        "database": if db_ok { "PostgreSQL 15 + PostGIS 3.3 (Connected)" } else { "PostgreSQL (Unavailable)" },
        "storage": "PostGIS (Connected)",
        "cache": "n/a",
    })))
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    username: String,
    password: String,
}

#[derive(Serialize)]
pub struct LoginResponse {
    token: String,
    user: Me,
}

pub async fn login_handler(
    State(state): State<AppState>,
    Json(body): Json<LoginRequest>,
) -> Result<Json<LoginResponse>, (StatusCode, String)> {
    let row = sqlx::query(
        "SELECT id, password_hash, is_active FROM users WHERE username = $1",
    )
    .bind(&body.username)
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| db_err())?;

    let Some(row) = row else {
        return Err((
            StatusCode::UNAUTHORIZED,
            "invalid username or password".to_string(),
        ));
    };

    let is_active: bool = row.get(2);
    if !is_active {
        return Err((
            StatusCode::UNAUTHORIZED,
            "account is disabled".to_string(),
        ));
    }

    let password_hash: String = row.get(1);
    let valid = bcrypt::verify(&body.password, &password_hash).unwrap_or(false);
    if !valid {
        return Err((
            StatusCode::UNAUTHORIZED,
            "invalid username or password".to_string(),
        ));
    }

    let user_id: Uuid = row.get(0);
    let token =
        auth::encode_token(&state.jwt_secret, user_id, TOKEN_TTL_SECS).map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
        })?;

    // Record last login
    let _ = sqlx::query("UPDATE users SET last_login_at = NOW() WHERE id = $1")
        .bind(user_id)
        .execute(&state.pool)
        .await;

    Ok(Json(LoginResponse {
        token,
        user: me_from_id(&state, user_id).await?,
    }))
}

async fn me_from_id(state: &AppState, user_id: Uuid) -> Result<Me, (StatusCode, String)> {
    let row = sqlx::query(
        "SELECT u.id, u.display_name, u.username, u.email, u.access_level,
                o.name AS organization, u.created_at, COALESCE(u.last_login_at, u.updated_at)
         FROM users u
         LEFT JOIN organizations o ON TRUE
         WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| db_err())?;

    Ok(Me {
        id: row.get::<Uuid, _>(0).to_string(),
        name: row.get(1),
        username: row.get(2),
        email: row.get(3),
        access_level: row.get(4),
        organization: row.get(5),
        joined_at: row.get::<DateTime<Utc>, _>(6).to_rfc3339(),
        last_login: row.get::<DateTime<Utc>, _>(7).to_rfc3339(),
    })
}

pub async fn me_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
) -> Result<Json<Me>, (StatusCode, String)> {
    Ok(Json(me_from_id(&state, user_id).await?))
}

pub async fn assets_handler(
    State(state): State<AppState>,
) -> Result<Json<Vec<Asset>>, (StatusCode, &'static str)> {
    let rows = sqlx::query(
        "SELECT id, title, COALESCE(description,''), asset_type,
                COALESCE(owner_name,'unknown'), created_at, updated_at, access, tags,
                view_count, favorited, shared, config::jsonb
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
            config: r.get(12),
        });
    }
    Ok(Json(out))
}

pub async fn create_asset_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
    Json(body): Json<AssetCreate>,
) -> Result<Json<Asset>, (StatusCode, String)> {
    let owner_row = sqlx::query("SELECT display_name FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| db_err())?;

    let owner_name: String = match owner_row {
        Some(r) => r.get(0),
        None => "unknown".to_string(),
    };

    let new_asset = sqlx::query(
        "INSERT INTO assets (title, description, asset_type, owner_id, owner_name, access, tags, config)
         VALUES ($1, $2, 'map', $3, $4, 'private', $5, $6)
         RETURNING id, title, description, asset_type, COALESCE(owner_name,'unknown'), created_at, updated_at, access, tags, view_count, favorited, shared, config::jsonb",
    )
    .bind(&body.title)
    .bind(&body.description)
    .bind(user_id)
    .bind(&owner_name)
    .bind(&body.tags)
    .bind(&body.config)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| db_err())?;

    Ok(Json(Asset {
        id: new_asset.get::<Uuid, _>(0).to_string(),
        title: new_asset.get(1),
        description: new_asset.get(2),
        asset_type: new_asset.get(3),
        owner: new_asset.get(4),
        created: new_asset.get::<DateTime<Utc>, _>(5).to_rfc3339(),
        modified: new_asset.get::<DateTime<Utc>, _>(6).to_rfc3339(),
        access: new_asset.get(7),
        tags: new_asset.get(8),
        view_count: new_asset.get(9),
        favorited: new_asset.get(10),
        shared: new_asset.get(11),
        config: new_asset.get(12),
    }))
}

pub async fn get_asset_handler(
    State(state): State<AppState>,
    axum::extract::Path(asset_id): axum::extract::Path<Uuid>,
) -> Result<Json<Asset>, (StatusCode, &'static str)> {
    let row = sqlx::query(
        "SELECT id, title, COALESCE(description,''), asset_type,
                COALESCE(owner_name,'unknown'), created_at, updated_at, access, tags,
                view_count, favorited, shared, config::jsonb
         FROM assets WHERE id = $1",
    )
    .bind(asset_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| DB_ERR)?;

    let Some(r) = row else {
        return Err((StatusCode::NOT_FOUND, "asset not found"));
    };

    Ok(Json(Asset {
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
        config: r.get(12),
    }))
}

pub async fn update_asset_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
    axum::extract::Path(asset_id): axum::extract::Path<Uuid>,
    Json(body): Json<AssetUpdate>,
) -> Result<Json<Asset>, (StatusCode, String)> {
    let owned: Option<Uuid> = sqlx::query("SELECT id FROM assets WHERE id = $1 AND owner_id = $2")
        .bind(asset_id)
        .bind(user_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| db_err())?
        .map(|r| r.get(0));

    if owned.is_none() {
        return Err((StatusCode::NOT_FOUND, "asset not found or not owned by user".to_string()));
    }

    let row = sqlx::query(
        "UPDATE assets
         SET title = $1, description = $2, tags = $3, config = $4
         WHERE id = $5 AND owner_id = $6
         RETURNING id, title, description, asset_type, COALESCE(owner_name,'unknown'), created_at, updated_at, access, tags, view_count, favorited, shared, config::jsonb",
    )
    .bind(&body.title)
    .bind(&body.description)
    .bind(&body.tags)
    .bind(&body.config)
    .bind(asset_id)
    .bind(user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| db_err())?;

    Ok(Json(Asset {
        id: row.get::<Uuid, _>(0).to_string(),
        title: row.get(1),
        description: row.get(2),
        asset_type: row.get(3),
        owner: row.get(4),
        created: row.get::<DateTime<Utc>, _>(5).to_rfc3339(),
        modified: row.get::<DateTime<Utc>, _>(6).to_rfc3339(),
        access: row.get(7),
        tags: row.get(8),
        view_count: row.get(9),
        favorited: row.get(10),
        shared: row.get(11),
        config: row.get(12),
    }))
}

pub async fn delete_asset_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
    axum::extract::Path(asset_id): axum::extract::Path<Uuid>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let result = sqlx::query("DELETE FROM assets WHERE id = $1 AND owner_id = $2")
        .bind(asset_id)
        .bind(user_id)
        .execute(&state.pool)
        .await
        .map_err(|_| db_err())?;

    if result.rows_affected() == 0 {
        return Err((StatusCode::NOT_FOUND, "asset not found or not owned by user".to_string()));
    }

    Ok(Json(serde_json::json!({ "id": asset_id.to_string(), "deleted": true })))
}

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
    axum::extract::Path(team_id): axum::extract::Path<Uuid>,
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
        sqlx::query("INSERT INTO team_members(team_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(team_id)
            .bind(user_id)
            .execute(&state.pool)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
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
