//! Asset files and feature attachments in object storage via presigned URLs.

use axum::{
    extract::{Path, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use geohub_policy::Permission;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::acl::{self, bind_all_as, row_predicate};
use crate::audit::{self, Event};
use crate::auth::{Auth, MaybeAuth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;
use crate::storage::{allowed_content_type, Storage};

fn storage(state: &AppState) -> Result<&Storage> {
    state.storage.as_ref().ok_or(AppError::Unavailable("object storage is not configured"))
}

#[derive(Deserialize)]
pub struct UploadReq {
    filename: String,
    content_type: String,
    size: i64,
}

fn check_upload(state: &AppState, b: &UploadReq) -> Result<&'static str> {
    let ext =
        allowed_content_type(&b.content_type).ok_or_else(|| AppError::bad(format!("content type not allowed: {}", b.content_type)))?;
    if b.filename.trim().is_empty() || b.filename.len() > 255 {
        return Err(AppError::bad("filename must be 1-255 characters"));
    }
    if b.size <= 0 || b.size as u64 > state.config.max_upload_bytes {
        return Err(AppError::PayloadTooLarge(format!("file must be 1..{} bytes", state.config.max_upload_bytes)));
    }
    Ok(ext)
}

pub(crate) async fn check_quota(state: &AppState, org_id: Uuid, extra: i64) -> Result<()> {
    let (used, quota): (i64, i64) = sqlx::query_as("SELECT storage_used_bytes, storage_quota_bytes FROM organizations WHERE id = $1")
        .bind(org_id)
        .fetch_one(&state.db)
        .await?;
    if used + extra > quota {
        return Err(AppError::PayloadTooLarge("organization storage quota exceeded".into()));
    }
    Ok(())
}

fn no_store(mut res: Response) -> Response {
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

// ------------------------------------------------------------------ asset file

/// Step 1: request a presigned PUT URL for the asset's file.
pub async fn upload_url(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>, Json(b): Json<UploadReq>) -> Result<Response> {
    let s = storage(&state)?;
    let ext = check_upload(&state, &b)?;
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Edit).await?;
    check_quota(&state, head.org_id, b.size).await?;
    let key = format!("org/{}/assets/{}/{}.{}", head.org_id, id, Uuid::new_v4(), ext);
    let url = s.presign_put(&key, &b.content_type);
    Ok(no_store(Json(json!({ "upload_url": url, "method": "PUT", "key": key, "headers": { "content-type": b.content_type }, "expires_in": crate::storage::UPLOAD_URL_TTL.as_secs() })).into_response()))
}

#[derive(Deserialize)]
pub struct CompleteReq {
    key: String,
    content_type: String,
    filename: Option<String>,
}

/// Step 2: confirm the upload; the API verifies the object and records it.
pub async fn upload_complete(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<CompleteReq>,
) -> Result<Json<Value>> {
    let s = storage(&state)?;
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Edit).await?;
    // The key must be one we issued for *this* asset.
    let prefix = format!("org/{}/assets/{}/", head.org_id, id);
    if !b.key.starts_with(&prefix) || b.key.contains("..") || allowed_content_type(&b.content_type).is_none() {
        return Err(AppError::bad("invalid upload key"));
    }
    let size = s.head(&state.http, &b.key).await?.ok_or_else(|| AppError::bad("object not found; upload first"))? as i64;
    if size as u64 > state.config.max_upload_bytes {
        s.delete(&state.http, &b.key).await.ok();
        return Err(AppError::PayloadTooLarge("uploaded file too large".into()));
    }
    let mut tx = state.db.begin().await?;
    let old: (Option<String>, i64) =
        sqlx::query_as("SELECT storage_key, size_bytes FROM assets WHERE id = $1 FOR UPDATE").bind(id).fetch_one(&mut *tx).await?;
    sqlx::query(
        "UPDATE assets SET storage_key = $2, size_bytes = $3, content_type = $4,
                config = (config - 'raster') || jsonb_build_object('filename', $5::text) WHERE id = $1",
    )
    .bind(id)
    .bind(&b.key)
    .bind(size)
    .bind(&b.content_type)
    .bind(b.filename.as_deref().unwrap_or("file"))
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE organizations SET storage_used_bytes = GREATEST(storage_used_bytes + $2 - $3, 0) WHERE id = $1")
        .bind(head.org_id)
        .bind(size)
        .bind(if old.0.is_some() { old.1 } else { 0 })
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    if let Some(old_key) = old.0.filter(|k| *k != b.key) {
        s.delete(&state.http, &old_key).await.ok();
    }
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("asset.file_uploaded")
            .target("asset", id, Some(&head.title))
            .details(json!({ "size": size, "content_type": b.content_type })),
    )
    .await;
    Ok(Json(json!({ "ok": true, "size_bytes": size })))
}

/// Redirect to a short-lived presigned download URL.
pub async fn download(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Response> {
    let s = storage(&state)?;
    let (head, _) = acl::asset_with_permission(&state, p.as_ref(), id).await?;
    let key = head.storage_key.clone().ok_or(AppError::NotFound)?;
    let (filename,): (Option<String>,) =
        sqlx::query_as("SELECT config ->> 'filename' FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
    let url = s.presign_get(&key, Some(filename.as_deref().unwrap_or(&head.title)));
    audit::record(&state, p.as_ref(), Some(&meta), Event::new("asset.downloaded").target("asset", id, Some(&head.title))).await;
    let mut res = StatusCode::FOUND.into_response();
    res.headers_mut().insert(header::LOCATION, HeaderValue::from_str(&url).map_err(AppError::internal)?);
    Ok(no_store(res))
}

// ------------------------------------------------------------------ attachments

#[derive(Serialize, sqlx::FromRow)]
pub struct AttachmentOut {
    id: Uuid,
    feature_id: Option<Uuid>,
    filename: String,
    content_type: String,
    size_bytes: i64,
    status: String,
    created_at: DateTime<Utc>,
}

/// Is the feature inside the caller's readable (or writable) rows?
async fn feature_in_scope(state: &AppState, p: Option<&geohub_policy::Principal>, asset_id: Uuid, fid: Uuid, write: bool) -> Result<()> {
    let (_, access) = acl::dataset_access(state, p, asset_id).await?;
    let scope = if write { &access.write_rows } else { &access.read_rows };
    let pred = row_predicate(scope, p, "f.props", "f.geom", 3);
    let sql = format!("SELECT {} FROM features f WHERE f.id = $1 AND f.asset_id = $2 AND NOT f.deleted", pred.sql);
    let q = sqlx::query_as::<_, (bool,)>(sqlx::AssertSqlSafe(sql)).bind(fid).bind(asset_id);
    match bind_all_as(q, &pred.binds).fetch_optional(&state.db).await? {
        Some((true,)) => Ok(()),
        Some((false,)) if write => Err(AppError::Forbidden("feature is outside your editable rows")),
        _ => Err(AppError::NotFound),
    }
}

pub async fn list_attachments(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    Path((id, fid)): Path<(Uuid, Uuid)>,
) -> Result<Json<Vec<AttachmentOut>>> {
    feature_in_scope(&state, p.as_ref(), id, fid, false).await?;
    let rows = sqlx::query_as(
        "SELECT id, feature_id, filename, content_type, size_bytes, status, created_at FROM attachments
          WHERE asset_id = $1 AND feature_id = $2 AND status = 'ready' ORDER BY created_at",
    )
    .bind(id)
    .bind(fid)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

pub async fn create_attachment(
    State(state): State<AppState>,
    Auth(p): Auth,
    Path((id, fid)): Path<(Uuid, Uuid)>,
    Json(b): Json<UploadReq>,
) -> Result<Response> {
    acl::ensure_writable(&acl::asset_with_permission(&state, Some(&p), id).await?.0)?;
    let s = storage(&state)?;
    let ext = check_upload(&state, &b)?;
    feature_in_scope(&state, Some(&p), id, fid, true).await?;
    let (head, _) = acl::asset_with_permission(&state, Some(&p), id).await?;
    check_quota(&state, head.org_id, b.size).await?;
    let aid = Uuid::new_v4();
    let key = format!("org/{}/attachments/{}/{}.{}", head.org_id, id, aid, ext);
    sqlx::query("INSERT INTO attachments (id, asset_id, feature_id, storage_key, filename, content_type, size_bytes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(aid)
        .bind(id)
        .bind(fid)
        .bind(&key)
        .bind(b.filename.trim())
        .bind(&b.content_type)
        .bind(b.size)
        .bind(p.user_id)
        .execute(&state.db)
        .await?;
    let url = s.presign_put(&key, &b.content_type);
    Ok(no_store(
        Json(json!({ "id": aid, "upload_url": url, "method": "PUT", "headers": { "content-type": b.content_type } })).into_response(),
    ))
}

pub async fn complete_attachment(State(state): State<AppState>, Auth(p): Auth, Path(aid): Path<Uuid>) -> Result<Json<AttachmentOut>> {
    let s = storage(&state)?;
    let (asset_id, fid, key, created_by): (Uuid, Option<Uuid>, String, Option<Uuid>) =
        sqlx::query_as("SELECT asset_id, feature_id, storage_key, created_by FROM attachments WHERE id = $1 AND status = 'pending'")
            .bind(aid)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound)?;
    if created_by != Some(p.user_id) {
        return Err(AppError::NotFound);
    }
    let size = s.head(&state.http, &key).await?.ok_or_else(|| AppError::bad("object not found; upload first"))? as i64;
    let (head, _) = acl::asset_with_permission(&state, Some(&p), asset_id).await?;
    let mut tx = state.db.begin().await?;
    let row: AttachmentOut = sqlx::query_as(
        "UPDATE attachments SET status = 'ready', size_bytes = $2 WHERE id = $1
         RETURNING id, feature_id, filename, content_type, size_bytes, status, created_at",
    )
    .bind(aid)
    .bind(size)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("UPDATE organizations SET storage_used_bytes = storage_used_bytes + $2 WHERE id = $1")
        .bind(head.org_id)
        .bind(size)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let _ = fid;
    Ok(Json(row))
}

pub async fn get_attachment(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, Path(aid): Path<Uuid>) -> Result<Response> {
    let s = storage(&state)?;
    let (asset_id, fid, key, filename): (Uuid, Option<Uuid>, String, String) =
        sqlx::query_as("SELECT asset_id, feature_id, storage_key, filename FROM attachments WHERE id = $1 AND status = 'ready'")
            .bind(aid)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound)?;
    match fid {
        Some(fid) => feature_in_scope(&state, p.as_ref(), asset_id, fid, false).await?,
        None => {
            acl::asset_with_permission(&state, p.as_ref(), asset_id).await?;
        }
    }
    let url = s.presign_get(&key, Some(&filename));
    let mut res = StatusCode::FOUND.into_response();
    res.headers_mut().insert(header::LOCATION, HeaderValue::from_str(&url).map_err(AppError::internal)?);
    Ok(no_store(res))
}

pub async fn delete_attachment(State(state): State<AppState>, Auth(p): Auth, Path(aid): Path<Uuid>) -> Result<Json<Value>> {
    let (asset_id, fid, key, size): (Uuid, Option<Uuid>, String, i64) = sqlx::query_as(
        "SELECT asset_id, feature_id, storage_key, CASE WHEN status = 'ready' THEN size_bytes ELSE 0 END FROM attachments WHERE id = $1",
    )
    .bind(aid)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    match fid {
        Some(fid) => feature_in_scope(&state, Some(&p), asset_id, fid, true).await?,
        None => {
            acl::require_permission(&state, Some(&p), asset_id, Permission::Edit).await?;
        }
    }
    let (head, _) = acl::asset_with_permission(&state, Some(&p), asset_id).await?;
    sqlx::query("DELETE FROM attachments WHERE id = $1").bind(aid).execute(&state.db).await?;
    sqlx::query("UPDATE organizations SET storage_used_bytes = GREATEST(storage_used_bytes - $2, 0) WHERE id = $1")
        .bind(head.org_id)
        .bind(size)
        .execute(&state.db)
        .await?;
    if let Some(s) = &state.storage {
        s.delete(&state.http, &key).await.ok();
    }
    Ok(Json(json!({ "ok": true })))
}
