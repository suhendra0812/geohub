//! Personal content folders (ArcGIS Online "My Content" style).
//!
//! Folders are one level deep and private to their owner: only the owner sees
//! them, and only the owner's items can be moved into them. Deleting a folder
//! moves its items back to the owner's root folder (nothing is deleted).

use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use geohub_policy::Privilege;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;

const MAX_FOLDERS: i64 = 200;
const MAX_MOVE: usize = 500;

#[derive(Serialize, sqlx::FromRow)]
pub struct FolderOut {
    id: Uuid,
    title: String,
    item_count: i64,
    created: DateTime<Utc>,
    modified: DateTime<Utc>,
}

#[derive(Serialize)]
pub struct FolderList {
    /// Items in the owner's root folder (not in any folder).
    root_count: i64,
    folders: Vec<FolderOut>,
}

fn clean_title(t: &str) -> Result<String> {
    let t = t.trim();
    if t.is_empty() || t.chars().count() > 120 {
        return Err(AppError::bad("folder title must be 1-120 characters"));
    }
    if t.chars().any(|c| c.is_control()) {
        return Err(AppError::bad("folder title contains invalid characters"));
    }
    Ok(t.to_string())
}

/// The caller's folder, or 404 (other users' folders are indistinguishable from missing ones).
pub async fn owned_folder(state: &AppState, owner: Uuid, id: Uuid) -> Result<String> {
    let row: Option<(String,)> =
        sqlx::query_as("SELECT title FROM folders WHERE id = $1 AND owner_id = $2").bind(id).bind(owner).fetch_optional(&state.db).await?;
    row.map(|r| r.0).ok_or(AppError::NotFound)
}

pub async fn list(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<FolderList>> {
    let folders: Vec<FolderOut> = sqlx::query_as(
        "SELECT f.id, f.title, count(a.id) AS item_count, f.created_at AS created, f.updated_at AS modified
           FROM folders f LEFT JOIN assets a ON a.folder_id = f.id AND a.owner_id = f.owner_id
          WHERE f.owner_id = $1
          GROUP BY f.id
          ORDER BY lower(f.title)",
    )
    .bind(p.user_id)
    .fetch_all(&state.db)
    .await?;
    let (root_count,): (i64,) = sqlx::query_as("SELECT count(*) FROM assets WHERE owner_id = $1 AND folder_id IS NULL")
        .bind(p.user_id)
        .fetch_one(&state.db)
        .await?;
    Ok(Json(FolderList { root_count, folders }))
}

#[derive(Deserialize)]
pub struct FolderIn {
    title: String,
}

pub async fn create(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<FolderIn>) -> Result<Json<FolderOut>> {
    auth::require(&p, Privilege::ContentCreate)?;
    let title = clean_title(&b.title)?;
    let (n,): (i64,) = sqlx::query_as("SELECT count(*) FROM folders WHERE owner_id = $1").bind(p.user_id).fetch_one(&state.db).await?;
    if n >= MAX_FOLDERS {
        return Err(AppError::bad(format!("folder limit reached ({MAX_FOLDERS})")));
    }
    let out: FolderOut = sqlx::query_as(
        "INSERT INTO folders (org_id, owner_id, title) VALUES ($1, $2, $3)
         RETURNING id, title, 0::bigint AS item_count, created_at AS created, updated_at AS modified",
    )
    .bind(p.org_id)
    .bind(p.user_id)
    .bind(&title)
    .fetch_one(&state.db)
    .await
    .map_err(dup_title)?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("folder.created").target("folder", out.id, Some(&out.title))).await;
    Ok(Json(out))
}

pub async fn rename(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<FolderIn>,
) -> Result<Json<FolderOut>> {
    auth::require(&p, Privilege::ContentCreate)?;
    let title = clean_title(&b.title)?;
    owned_folder(&state, p.user_id, id).await?;
    let out: FolderOut = sqlx::query_as(
        "UPDATE folders f SET title = $3 WHERE f.id = $1 AND f.owner_id = $2
         RETURNING f.id, f.title,
                   (SELECT count(*) FROM assets a WHERE a.folder_id = f.id AND a.owner_id = f.owner_id) AS item_count,
                   f.created_at AS created, f.updated_at AS modified",
    )
    .bind(id)
    .bind(p.user_id)
    .bind(&title)
    .fetch_one(&state.db)
    .await
    .map_err(dup_title)?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("folder.renamed").target("folder", id, Some(&out.title))).await;
    Ok(Json(out))
}

pub async fn delete(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    auth::require(&p, Privilege::ContentCreate)?;
    let title = owned_folder(&state, p.user_id, id).await?;
    let mut tx = state.db.begin().await?;
    let moved = sqlx::query("UPDATE assets SET folder_id = NULL WHERE folder_id = $1").bind(id).execute(&mut *tx).await?.rows_affected();
    sqlx::query("DELETE FROM folders WHERE id = $1 AND owner_id = $2").bind(id).bind(p.user_id).execute(&mut *tx).await?;
    tx.commit().await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("folder.deleted").target("folder", id, Some(&title)).details(json!({ "items_moved_to_root": moved })),
    )
    .await;
    Ok(Json(json!({ "id": id, "deleted": true, "moved_to_root": moved })))
}

#[derive(Deserialize)]
pub struct MoveIn {
    ids: Vec<Uuid>,
    /// Target folder; `null` = root folder.
    folder: Option<Uuid>,
}

/// Move the caller's own items into one of their folders (or back to root).
/// Items the caller does not own are skipped, not moved.
pub async fn move_items(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<MoveIn>) -> Result<Json<Value>> {
    auth::require(&p, Privilege::ContentCreate)?;
    if b.ids.is_empty() || b.ids.len() > MAX_MOVE {
        return Err(AppError::bad(format!("ids: 1-{MAX_MOVE} items")));
    }
    let folder_title = match b.folder {
        Some(f) => Some(owned_folder(&state, p.user_id, f).await?),
        None => None,
    };
    // updated_at is not bumped (see migration 0002): moving is organisation, not an edit.
    let moved: Vec<(Uuid,)> = sqlx::query_as("UPDATE assets SET folder_id = $3 WHERE id = ANY($1) AND owner_id = $2 RETURNING id")
        .bind(&b.ids)
        .bind(p.user_id)
        .bind(b.folder)
        .fetch_all(&state.db)
        .await?;
    let moved: Vec<Uuid> = moved.into_iter().map(|r| r.0).collect();
    let skipped: Vec<Uuid> = b.ids.iter().filter(|id| !moved.contains(id)).copied().collect();
    let mut ev = Event::new("asset.moved").details(json!({ "items": moved, "skipped": skipped.len() }));
    if let Some(f) = b.folder {
        ev = ev.target("folder", f, folder_title.as_deref());
    }
    audit::record(&state, Some(&p), Some(&meta), ev).await;
    Ok(Json(json!({ "moved": moved, "skipped": skipped, "folder": b.folder })))
}

fn dup_title(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            AppError::Conflict("a folder with that title already exists".into())
        }
        _ => e.into(),
    }
}
