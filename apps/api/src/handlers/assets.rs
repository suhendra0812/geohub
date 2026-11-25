use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use chrono::{DateTime, Utc};
use sqlx::Row;
use uuid::Uuid;

use super::util::{db_err, DB_ERR};
use crate::auth::AuthUser;
use crate::models::{Asset, AssetCreate, AssetUpdate};
use crate::state::AppState;

#[derive(Debug, Deserialize, Default)]
pub struct AssetsQuery {
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub asset_type: Option<String>,
    pub q: Option<String>,
}

pub async fn assets_handler(
    State(state): State<AppState>,
    Query(params): Query<AssetsQuery>,
) -> Result<Json<Vec<Asset>>, (StatusCode, &'static str)> {
    let limit = params.limit.unwrap_or(50).clamp(1, 100);
    let offset = params.offset.unwrap_or(0).max(0);
    let asset_type = params.asset_type.filter(|s| !s.trim().is_empty());
    let q = params.q.filter(|s| !s.trim().is_empty());

    let rows = sqlx::query(
        "SELECT id, title, COALESCE(description,''), asset_type,
                COALESCE(owner_name,'unknown'), created_at, updated_at, access, tags,
                view_count, favorited, shared, config::jsonb
         FROM assets
         WHERE ($1::text IS NULL OR asset_type = $1)
           AND ($2::text IS NULL OR title ILIKE '%' || $2 || '%' OR COALESCE(description,'') ILIKE '%' || $2 || '%')
         ORDER BY created_at DESC
         LIMIT $3 OFFSET $4",
    )
    .bind(&asset_type)
    .bind(&q)
    .bind(limit)
    .bind(offset)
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

fn validate_asset_create(body: &AssetCreate) -> Result<(), String> {
    let title = body.title.trim();
    if title.is_empty() {
        return Err("title is required".to_string());
    }
    if title.len() > 200 {
        return Err("title must be <= 200 chars".to_string());
    }
    if body.description.len() > 5000 {
        return Err("description too long (max 5000)".to_string());
    }
    const ALLOWED_TYPES: &[&str] = &["map", "layer", "dataset", "application", "document", "tile"];
    if !ALLOWED_TYPES.contains(&body.asset_type.as_str()) {
        return Err(format!("invalid asset_type: {}", body.asset_type));
    }
    const ALLOWED_ACCESS: &[&str] = &["private", "org", "public"];
    if !ALLOWED_ACCESS.contains(&body.access.as_str()) {
        return Err(format!("invalid access: {}", body.access));
    }
    if body.tags.len() > 20 {
        return Err("too many tags (max 20)".to_string());
    }
    for t in &body.tags {
        if t.len() > 50 {
            return Err(format!("tag too long: {}", t));
        }
        if t.trim().is_empty() {
            return Err("empty tag not allowed".to_string());
        }
    }
    Ok(())
}

fn validate_asset_update(body: &AssetUpdate) -> Result<(), String> {
    let title = body.title.trim();
    if title.is_empty() {
        return Err("title is required".to_string());
    }
    if title.len() > 200 {
        return Err("title must be <= 200 chars".to_string());
    }
    if body.description.len() > 5000 {
        return Err("description too long (max 5000)".to_string());
    }
    if body.tags.len() > 20 {
        return Err("too many tags (max 20)".to_string());
    }
    for t in &body.tags {
        if t.len() > 50 {
            return Err(format!("tag too long: {}", t));
        }
        if t.trim().is_empty() {
            return Err("empty tag not allowed".to_string());
        }
    }
    Ok(())
}

pub async fn create_asset_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
    Json(body): Json<AssetCreate>,
) -> Result<Json<Asset>, (StatusCode, String)> {
    if let Err(msg) = validate_asset_create(&body) {
        return Err((StatusCode::BAD_REQUEST, msg));
    }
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
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, title, description, asset_type, COALESCE(owner_name,'unknown'), created_at, updated_at, access, tags, view_count, favorited, shared, config::jsonb",
    )
    .bind(&body.title)
    .bind(&body.description)
    .bind(&body.asset_type)
    .bind(user_id)
    .bind(&owner_name)
    .bind(&body.access)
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
    Path(asset_id): Path<Uuid>,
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
    Path(asset_id): Path<Uuid>,
    Json(body): Json<AssetUpdate>,
) -> Result<Json<Asset>, (StatusCode, String)> {
    if let Err(msg) = validate_asset_update(&body) {
        return Err((StatusCode::BAD_REQUEST, msg));
    }
    let owned: Option<Uuid> = sqlx::query("SELECT id FROM assets WHERE id = $1 AND owner_id = $2")
        .bind(asset_id)
        .bind(user_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| db_err())?
        .map(|r| r.get(0));

    if owned.is_none() {
        return Err((
            StatusCode::NOT_FOUND,
            "asset not found or not owned by user".to_string(),
        ));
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
    Path(asset_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let result = sqlx::query("DELETE FROM assets WHERE id = $1 AND owner_id = $2")
        .bind(asset_id)
        .bind(user_id)
        .execute(&state.pool)
        .await
        .map_err(|_| db_err())?;

    if result.rows_affected() == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            "asset not found or not owned by user".to_string(),
        ));
    }

    Ok(Json(serde_json::json!({ "id": asset_id.to_string(), "deleted": true })))
}
