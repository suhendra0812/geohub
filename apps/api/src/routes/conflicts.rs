//! Sync conflicts kept for review: edits from offline clients that lost
//! against a newer server version. Managers of the dataset can apply the
//! losing edit (as a new version on top of the current one) or dismiss it.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use geohub_policy::Permission;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::routes::features::{apply_op, refresh_extent, Op};
use crate::routes::history::op_response;
use crate::state::AppState;

const MAX_CONFLICTS: i64 = 200;

#[derive(Deserialize)]
pub struct ListQuery {
    status: Option<String>,
}

pub async fn list(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>, Query(q): Query<ListQuery>) -> Result<Json<Value>> {
    acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let all = match q.status.as_deref() {
        None | Some("open") => false,
        Some("all") => true,
        Some(_) => return Err(AppError::bad("status must be open or all")),
    };
    let (rows,): (Value,) = sqlx::query_as(
        "SELECT COALESCE(jsonb_agg(x.c ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
           SELECT c.created_at, jsonb_build_object(
                    'id', c.id, 'feature_id', c.feature_id, 'op', c.op,
                    'base_version', c.base_version, 'server_version', c.server_version,
                    'submitted', c.submitted,
                    'user', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id', u.id, 'username', u.username) END,
                    'created_at', c.created_at, 'resolved_at', c.resolved_at, 'resolution', c.resolution,
                    'current', (SELECT jsonb_build_object('type', 'Feature', 'id', f.id, 'version', f.version,
                                       'geometry', ST_AsGeoJSON(f.geom, 7)::jsonb, 'properties', f.props)
                                  FROM features f WHERE f.id = c.feature_id AND NOT f.deleted)) AS c
             FROM sync_conflicts c LEFT JOIN users u ON u.id = c.user_id
            WHERE c.asset_id = $1 AND ($2 OR c.resolved_at IS NULL)
            ORDER BY c.created_at DESC LIMIT $3) x",
    )
    .bind(id)
    .bind(all)
    .bind(MAX_CONFLICTS)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(rows))
}

/// `(feature_id, op, submitted, resolved_at)` of one stored conflict.
type ConflictRow = (Uuid, String, Option<Value>, Option<chrono::DateTime<chrono::Utc>>);

async fn open_conflict(state: &AppState, id: Uuid, cid: Uuid) -> Result<(Uuid, String, Option<Value>)> {
    let row: Option<ConflictRow> =
        sqlx::query_as("SELECT feature_id, op, submitted, resolved_at FROM sync_conflicts WHERE id = $1 AND asset_id = $2")
            .bind(cid)
            .bind(id)
            .fetch_optional(&state.db)
            .await?;
    let (fid, op, submitted, resolved) = row.ok_or(AppError::NotFound)?;
    if resolved.is_some() {
        return Err(AppError::Conflict("this conflict is already resolved".into()));
    }
    Ok((fid, op, submitted))
}

async fn resolve(state: &AppState, cid: Uuid, by: Uuid, resolution: &str) -> Result<bool> {
    let r = sqlx::query(
        "UPDATE sync_conflicts SET resolved_at = now(), resolved_by = $2, resolution = $3 WHERE id = $1 AND resolved_at IS NULL",
    )
    .bind(cid)
    .bind(by)
    .bind(resolution)
    .execute(&state.db)
    .await?;
    Ok(r.rows_affected() == 1)
}

pub async fn apply(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path((id, cid)): Path<(Uuid, Uuid)>,
) -> Result<(StatusCode, Json<Value>)> {
    let head = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?.0;
    acl::ensure_writable(&head)?;
    let (fid, op, submitted) = open_conflict(&state, id, cid).await?;
    // The manager applying it is the one acting: their write access applies.
    let (_, access) = acl::dataset_access(&state, Some(&p), id).await?;
    let op = if op == "delete" {
        Op::Delete { id: fid, base_version: None }
    } else {
        let s = submitted.unwrap_or_default();
        let properties: Map<String, Value> = s["properties"].as_object().cloned().unwrap_or_default();
        Op::Upsert { id: fid, base_version: None, geometry: s.get("geometry").cloned().filter(Value::is_object), properties }
    };
    let r = apply_op(&state, &p, id, &access, op).await?;
    if r.status == "ok" {
        if !resolve(&state, cid, p.user_id, "applied").await? {
            return Err(AppError::Conflict("this conflict is already resolved".into()));
        }
        let mut tx = state.db.begin().await?;
        refresh_extent(&mut tx, id).await?;
        tx.commit().await?;
        audit::record(
            &state,
            Some(&p),
            Some(&meta),
            Event::new("conflict.applied").target("asset", id, Some(&head.title)).details(json!({ "conflict_id": cid, "feature_id": fid })),
        )
        .await;
    }
    Ok(op_response(&r))
}

pub async fn dismiss(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path((id, cid)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    let head = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?.0;
    let (fid, _, _) = open_conflict(&state, id, cid).await?;
    if !resolve(&state, cid, p.user_id, "dismissed").await? {
        return Err(AppError::Conflict("this conflict is already resolved".into()));
    }
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("conflict.dismissed").target("asset", id, Some(&head.title)).details(json!({ "conflict_id": cid, "feature_id": fid })),
    )
    .await;
    Ok(Json(json!({ "ok": true })))
}
