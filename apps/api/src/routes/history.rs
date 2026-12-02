//! Feature history: per-feature version timeline.
//!
//! Snapshots are written by the `features_history` trigger (migration 0003).
//! Reads alias `feature_history` as `f` so the row predicate and column mask
//! used for live features apply unchanged — evaluated against each snapshot,
//! so a version is shown only if the caller could read that version's content
//! under the current policy.

use std::collections::HashSet;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use serde_json::{Map, Value};
use uuid::Uuid;

use crate::acl::{self, bind_all_as, row_predicate};
use crate::audit::{self, Event};
use crate::auth::{Auth, MaybeAuth, ReqMeta};
use crate::error::{AppError, Result};
use crate::routes::features::{apply_op, masked_props, refresh_extent, Op, OpResult};
use crate::state::AppState;

const MAX_VERSIONS: i64 = 200;

#[derive(Deserialize)]
pub struct HistoryQuery {
    before_version: Option<i32>,
}

pub async fn history_start(state: &AppState) -> Result<chrono::DateTime<chrono::Utc>> {
    let (t,): (chrono::DateTime<chrono::Utc>,) = sqlx::query_as("SELECT min(started_at) FROM history_meta").fetch_one(&state.db).await?;
    Ok(t)
}

pub async fn feature_history(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    Path((id, fid)): Path<(Uuid, Uuid)>,
    Query(q): Query<HistoryQuery>,
) -> Result<Json<Value>> {
    let (_, access) = acl::dataset_access(&state, p.as_ref(), id).await?;
    if !access.can_read() {
        return Err(AppError::NotFound);
    }
    // $1 asset, $2 feature, $3 before_version, $4 fields, $5.. policy binds.
    let pred = row_predicate(&access.read_rows, p.as_ref(), "f.props", "f.geom", 5);
    let sql = format!(
        "SELECT COALESCE(jsonb_agg(x.v ORDER BY x.version DESC), '[]'::jsonb)
           FROM (SELECT f.version, jsonb_build_object(
                        'version', f.version, 'op', f.op, 'at', f.at,
                        'actor', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id', u.id, 'username', u.username) END,
                        'actor_label', f.actor_label,
                        'geometry', ST_AsGeoJSON(f.geom, 7)::jsonb,
                        'properties', {props}) AS v
                   FROM feature_history f LEFT JOIN users u ON u.id = f.actor
                  WHERE f.asset_id = $1 AND f.feature_id = $2 AND ($3::int IS NULL OR f.version < $3)
                    AND {pred}
                  ORDER BY f.version DESC LIMIT {MAX_VERSIONS}) x",
        props = masked_props(4),
        pred = pred.sql
    );
    let q = sqlx::query_as::<_, (Value,)>(sqlx::AssertSqlSafe(sql)).bind(id).bind(fid).bind(q.before_version).bind(access.fields.as_list());
    let (versions,) = bind_all_as(q, &pred.binds).fetch_one(&state.db).await?;
    if versions.as_array().is_none_or(Vec::is_empty) {
        return Err(AppError::NotFound);
    }
    let start = history_start(&state).await?;
    Ok(Json(serde_json::json!({ "feature_id": fid, "history_start": start, "versions": versions })))
}

#[derive(Deserialize)]
pub struct RestoreReq {
    version: i32,
}

/// Map an [`OpResult`] to an HTTP response: `ok` → 200, `denied` → 403, anything else → 400.
pub(crate) fn op_response(r: &OpResult) -> (StatusCode, Json<Value>) {
    let code = match r.status {
        "ok" => StatusCode::OK,
        "denied" => StatusCode::FORBIDDEN,
        _ => StatusCode::BAD_REQUEST,
    };
    (code, Json(serde_json::to_value(r).unwrap_or(Value::Null)))
}

/// Restore a feature to an earlier version, as a new edit on top of the
/// current one. Keys no longer in the dataset schema are dropped; keys the
/// feature has now but the old version lacked are cleared, so the visible
/// result matches that version.
pub async fn restore(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path((id, fid)): Path<(Uuid, Uuid)>,
    Json(b): Json<RestoreReq>,
) -> Result<(StatusCode, Json<Value>)> {
    let (head, access) = acl::dataset_access(&state, Some(&p), id).await?;
    acl::ensure_writable(&head)?;
    if !access.can_write() {
        return Err(AppError::Forbidden("edit permission required"));
    }
    let pred = row_predicate(&access.read_rows, Some(&p), "f.props", "f.geom", 4);
    let sql = format!(
        "SELECT f.op, ST_AsGeoJSON(f.geom, 7)::jsonb, f.props FROM feature_history f
          WHERE f.asset_id = $1 AND f.feature_id = $2 AND f.version = $3 AND {}",
        pred.sql
    );
    let q = sqlx::query_as::<_, (String, Option<Value>, Value)>(sqlx::AssertSqlSafe(sql)).bind(id).bind(fid).bind(b.version);
    let (op, geometry, props) = bind_all_as(q, &pred.binds).fetch_optional(&state.db).await?.ok_or(AppError::NotFound)?;
    if op == "delete" {
        return Err(AppError::bad("a delete version cannot be restored"));
    }

    let (schema, current): (Option<Value>, Option<Value>) = sqlx::query_as(
        "SELECT a.config -> 'schema', (SELECT props FROM features WHERE id = $2 AND asset_id = $1 AND NOT deleted) FROM assets a WHERE a.id = $1",
    )
    .bind(id)
    .bind(fid)
    .fetch_one(&state.db)
    .await?;
    let known: Option<HashSet<String>> = schema
        .as_ref()
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .map(|a| a.iter().filter_map(|f| f["name"].as_str().map(String::from)).collect());
    let mut properties: Map<String, Value> = props.as_object().cloned().unwrap_or_default();
    if let Some(known) = &known {
        properties.retain(|k, _| known.contains(k));
    }
    if let Some(Value::Object(cur)) = current {
        for k in cur.keys() {
            if !properties.contains_key(k) {
                properties.insert(k.clone(), Value::Null);
            }
        }
    }

    let r = apply_op(&state, &p, id, &access, Op::Upsert { id: fid, base_version: None, geometry, properties }).await?;
    if r.status == "ok" {
        let mut tx = state.db.begin().await?;
        refresh_extent(&mut tx, id).await?;
        tx.commit().await?;
        audit::record(
            &state,
            Some(&p),
            Some(&meta),
            Event::new("features.restored")
                .target("asset", id, Some(&head.title))
                .details(serde_json::json!({ "feature_id": fid, "version": b.version })),
        )
        .await;
    }
    Ok(op_response(&r))
}
