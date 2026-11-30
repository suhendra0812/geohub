//! Feature history: per-feature version timeline.
//!
//! Snapshots are written by the `features_history` trigger (migration 0003).
//! Reads alias `feature_history` as `f` so the row predicate and column mask
//! used for live features apply unchanged — evaluated against each snapshot,
//! so a version is shown only if the caller could read that version's content
//! under the current policy.

use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::acl::{self, bind_all_as, row_predicate};
use crate::auth::MaybeAuth;
use crate::error::{AppError, Result};
use crate::routes::features::masked_props;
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
