//! Hosted feature data: GeoJSON read/replace and the offline sync protocol
//! used by the PWA field app.
//!
//! Sync protocol
//! * Pull: `GET /api/assets/{id}/sync?since=<cursor>` → changes with `seq > since`
//!   (including tombstones) and the next cursor.
//! * Push: `POST /api/assets/{id}/sync` with a batch of ops carrying
//!   client-generated UUIDs and the `base_version` they were edited from.
//!   Each op is applied in its own transaction and reported individually as
//!   `ok`, `conflict` (server copy returned), `denied` or `error`, so one bad
//!   edit never blocks the rest of the queue.

use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use geohub_policy::{DataAccess, FieldScope, Principal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::acl::{self, bind_all_as, row_predicate};
use crate::audit::{self, Event};
use crate::auth::{Auth, MaybeAuth, ReqMeta};
use crate::error::{AppError, Result};
use crate::routes::relations;
use crate::state::AppState;

const MAX_FEATURES_READ: i64 = 50_000;
const MAX_SYNC_OPS: usize = 1_000;

/// SQL expression returning `props` restricted to the bound field list
/// (`NULL` list → all fields).
pub(crate) fn masked_props(fields_param: usize) -> String {
    format!(
        "CASE WHEN ${fields_param}::text[] IS NULL THEN f.props
              ELSE COALESCE((SELECT jsonb_object_agg(k, v) FROM jsonb_each(f.props) e(k, v) WHERE k = ANY(${fields_param}::text[])), '{{}}'::jsonb) END"
    )
}

fn geojson_response(body: String) -> Response {
    let mut res = body.into_response();
    res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/geo+json"));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    res
}

#[derive(Deserialize)]
pub struct ReadQuery {
    bbox: Option<String>,
    limit: Option<i64>,
    as_of: Option<String>,
    /// With `parent_fid`: only child rows of that parent feature (relation id).
    related: Option<Uuid>,
    parent_fid: Option<Uuid>,
}

pub async fn read(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    Path(id): Path<Uuid>,
    Query(q): Query<ReadQuery>,
) -> Result<Response> {
    let (_, access) = acl::dataset_access(&state, p.as_ref(), id).await?;
    if !access.can_read() {
        return Ok(geojson_response(r#"{"type":"FeatureCollection","features":[]}"#.into()));
    }
    let limit = q.limit.unwrap_or(MAX_FEATURES_READ).clamp(1, MAX_FEATURES_READ);
    let bbox: Option<Vec<f64>> = q
        .bbox
        .as_deref()
        .map(|s| s.split(',').map(|x| x.trim().parse::<f64>()).collect::<std::result::Result<Vec<_>, _>>())
        .transpose()
        .map_err(|_| AppError::bad("invalid bbox"))?
        .filter(|v| v.len() == 4);
    // Related records: rows of this child table that point to one parent feature.
    let related_key: Option<String> = match (q.related, q.parent_fid) {
        (None, None) => None,
        (Some(rid), Some(_)) => {
            if q.as_of.is_some() {
                return Err(AppError::bad("related cannot be combined with as_of"));
            }
            let r = relations::child_relations(&state.db, id).await?.into_iter().find(|r| r.id == rid).ok_or(AppError::NotFound)?;
            if !access.fields.allows(&r.child_key) {
                return Err(AppError::NotFound);
            }
            Some(r.child_key)
        }
        _ => return Err(AppError::bad("related and parent_fid go together")),
    };
    if let Some(t) = q.as_of.as_deref() {
        let at = chrono::DateTime::parse_from_rfc3339(t)
            .map_err(|_| AppError::bad("as_of must be an RFC 3339 timestamp"))?
            .with_timezone(&chrono::Utc);
        return read_as_of(&state, p.as_ref(), id, &access, at, limit, bbox.as_ref()).await;
    }

    // $1 asset, $2 fields, $3 limit, $4..$7 bbox, $8 key, $9 parent fid, then policy binds.
    let pred = row_predicate(&access.read_rows, p.as_ref(), "f.props", "f.geom", 10);
    let sql = format!(
        "SELECT jsonb_build_object('type', 'FeatureCollection', 'features', COALESCE(jsonb_agg(x.feat), '[]'::jsonb))::text
           FROM (SELECT jsonb_build_object('type', 'Feature', 'id', f.id, 'version', f.version,
                                           'geometry', ST_AsGeoJSON(f.geom, 7)::jsonb, 'properties', {props}) AS feat
                   FROM features f
                  WHERE f.asset_id = $1 AND NOT f.deleted
                    AND ($4::float8 IS NULL OR f.geom && ST_MakeEnvelope($4, $5, $6, $7, 4326))
                    AND ($8::text IS NULL OR f.props ->> $8 = $9::text)
                    AND {pred}
                  ORDER BY f.seq LIMIT $3) x",
        props = masked_props(2),
        pred = pred.sql
    );
    let b = bbox.as_ref();
    let q_parent = q.parent_fid;
    let q = sqlx::query_as::<_, (String,)>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(access.fields.as_list())
        .bind(limit)
        .bind(b.map(|v| v[0]))
        .bind(b.map(|v| v[1]))
        .bind(b.map(|v| v[2]))
        .bind(b.map(|v| v[3]))
        .bind(&related_key)
        .bind(q_parent.map(|u| u.to_string()));
    let (body,) = bind_all_as(q, &pred.binds).fetch_one(&state.db).await?;
    Ok(geojson_response(body))
}

/// Features as they were at `at`: for each feature the latest history
/// snapshot at or before `at`; a `delete` snapshot means absent. Policies
/// are evaluated against that snapshot, like history reads.
async fn read_as_of(
    state: &AppState,
    p: Option<&Principal>,
    id: Uuid,
    access: &DataAccess,
    at: chrono::DateTime<chrono::Utc>,
    limit: i64,
    bbox: Option<&Vec<f64>>,
) -> Result<Response> {
    // $1 asset, $2 fields, $3 limit, $4..$7 bbox, $8 as_of, then policy binds.
    let pred = row_predicate(&access.read_rows, p, "f.props", "f.geom", 9);
    let sql = format!(
        "SELECT jsonb_build_object('type', 'FeatureCollection', 'features', COALESCE(jsonb_agg(x.feat), '[]'::jsonb))
           FROM (SELECT jsonb_build_object('type', 'Feature', 'id', f.id, 'version', f.version,
                                           'geometry', ST_AsGeoJSON(f.geom, 7)::jsonb, 'properties', {props}) AS feat
                   FROM (SELECT DISTINCT ON (h.feature_id) h.feature_id AS id, h.version, h.op, h.geom, h.props
                           FROM feature_history h
                          WHERE h.asset_id = $1 AND h.at <= $8
                          ORDER BY h.feature_id, h.version DESC) f
                  WHERE f.op <> 'delete'
                    AND ($4::float8 IS NULL OR f.geom && ST_MakeEnvelope($4, $5, $6, $7, 4326))
                    AND {pred}
                  ORDER BY f.id LIMIT $3) x",
        props = masked_props(2),
        pred = pred.sql
    );
    let q = sqlx::query_as::<_, (Value,)>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(access.fields.as_list())
        .bind(limit)
        .bind(bbox.map(|v| v[0]))
        .bind(bbox.map(|v| v[1]))
        .bind(bbox.map(|v| v[2]))
        .bind(bbox.map(|v| v[3]))
        .bind(at);
    let (mut fc,) = bind_all_as(q, &pred.binds).fetch_one(&state.db).await?;
    fc["history_start"] = json!(crate::routes::history::history_start(state).await?);
    Ok(geojson_response(fc.to_string()))
}

/// Replace every feature of an asset (Map Studio "save layer" path).
pub async fn replace(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(fc): Json<Value>,
) -> Result<Json<Value>> {
    let (head, access) = acl::dataset_access(&state, Some(&p), id).await?;
    acl::ensure_writable(&head)?;
    if !access.can_write() {
        return Err(AppError::Forbidden("edit permission required"));
    }
    if access.restricted {
        return Err(AppError::Forbidden("row/field policies apply; use the sync API for edits"));
    }
    let mut tx = state.db.begin().await?;
    let n = replace_all(&state, &mut tx, id, &fc, &p).await?;
    tx.commit().await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("features.replaced").target("asset", id, Some(&head.title)).details(json!({ "count": n })),
    )
    .await;
    Ok(Json(json!({ "ok": true, "count": n })))
}

pub async fn replace_all(state: &AppState, tx: &mut Transaction<'_, Postgres>, asset_id: Uuid, fc: &Value, p: &Principal) -> Result<u64> {
    if fc.get("type").and_then(Value::as_str) != Some("FeatureCollection") || !fc.get("features").is_some_and(Value::is_array) {
        return Err(AppError::bad("body must be a GeoJSON FeatureCollection"));
    }
    let user = p.user_id;
    let empty = Map::new();
    let features: Vec<&Value> = fc["features"].as_array().map(|a| a.iter().filter(|f| f.is_object()).collect()).unwrap_or_default();
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(asset_id).fetch_one(&mut **tx).await?;
    if relations::is_table(&config) && features.iter().any(|f| f.get("geometry").is_some_and(Value::is_object)) {
        return Err(AppError::bad(TABLE_GEOMETRY));
    }
    // Relation keys: the whole save is refused when any row's key is invalid.
    let rows: Vec<(Uuid, &Map<String, Value>)> = features
        .iter()
        .map(|f| {
            let id = f.get("id").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok()).unwrap_or(Uuid::nil());
            (id, f.get("properties").and_then(Value::as_object).unwrap_or(&empty))
        })
        .collect();
    if let Some(msg) = relations::check_keys(state, tx, Some(p), asset_id, &rows).await? {
        return Err(AppError::bad(format!("row {}: {}", msg.row + 1, msg.message)));
    }
    // Only rows that actually change are written, so unchanged features keep
    // their version (no needless re-download by sync clients) and feature
    // history records real edits only. Rows missing from the input are
    // tombstoned (sync clients receive the deletions).
    sqlx::query(
        "WITH input AS (SELECT f FROM jsonb_array_elements($2::jsonb -> 'features') AS f WHERE jsonb_typeof(f) = 'object'),
              prepared AS (
                SELECT CASE WHEN (f ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                             AND NOT EXISTS (SELECT 1 FROM features x WHERE x.id = (f ->> 'id')::uuid AND x.asset_id <> $1)
                            THEN (f ->> 'id')::uuid ELSE gen_random_uuid() END AS id,
                       CASE WHEN jsonb_typeof(f -> 'geometry') = 'object' THEN ST_SetSRID(ST_GeomFromGeoJSON(f -> 'geometry'), 4326) END AS geom,
                       CASE WHEN jsonb_typeof(f -> 'properties') = 'object' THEN f -> 'properties' ELSE '{}'::jsonb END AS props
                  FROM input),
              gone AS (
                UPDATE features SET deleted = TRUE, geom = NULL, props = '{}'::jsonb, updated_by = $3
                 WHERE asset_id = $1 AND NOT deleted AND id NOT IN (SELECT id FROM prepared)
                RETURNING 1)
         INSERT INTO features (id, asset_id, geom, props, created_by, updated_by)
         SELECT DISTINCT ON (id) id, $1, geom, props, $3, $3 FROM prepared
         ON CONFLICT (id) DO UPDATE SET geom = EXCLUDED.geom, props = EXCLUDED.props, deleted = FALSE, updated_by = EXCLUDED.updated_by
            WHERE features.asset_id = EXCLUDED.asset_id
              AND (features.deleted
                   OR features.props <> EXCLUDED.props
                   -- exact comparison: vertex order and every vertex count as an edit
                   OR (features.geom IS NULL) <> (EXCLUDED.geom IS NULL)
                   OR (features.geom IS NOT NULL AND NOT ST_OrderingEquals(features.geom, EXCLUDED.geom)))",
    )
    .bind(asset_id)
    .bind(fc)
    .bind(user)
    .execute(&mut **tx)
    .await?;
    refresh_extent(tx, asset_id).await?;
    let count = fc["features"].as_array().map_or(0, |a| a.iter().filter(|f| f.is_object()).count());
    Ok(count as u64)
}

pub async fn refresh_extent(tx: &mut Transaction<'_, Postgres>, asset_id: Uuid) -> Result<()> {
    sqlx::query(
        "UPDATE assets SET extent = (SELECT ST_SetSRID(ST_Extent(geom)::geometry, 4326) FROM features WHERE asset_id = $1 AND NOT deleted) WHERE id = $1",
    )
    .bind(asset_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

// ------------------------------------------------------------------ sync: pull

#[derive(Deserialize)]
pub struct PullQuery {
    since: Option<i64>,
    limit: Option<i64>,
}

pub async fn pull(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>, Query(q): Query<PullQuery>) -> Result<Response> {
    let (head, access) = acl::dataset_access(&state, Some(&p), id).await?;
    let since = q.since.unwrap_or(0).max(0);
    let limit = q.limit.unwrap_or(5_000).clamp(1, 20_000);
    let pred = row_predicate(&access.read_rows, Some(&p), "f.props", "f.geom", 5);
    // Tombstones are always delivered so clients drop rows they cached.
    let sql = format!(
        "SELECT jsonb_build_object(
                  'asset_id', $1::uuid,
                  'changes', COALESCE(jsonb_agg(x.c ORDER BY x.seq), '[]'::jsonb),
                  'cursor', COALESCE(max(x.seq), $3),
                  'has_more', count(*) >= $4)::text
           FROM (SELECT f.seq, jsonb_build_object('id', f.id, 'version', f.version, 'deleted', f.deleted,
                        'feature', CASE WHEN f.deleted THEN NULL ELSE jsonb_build_object('type', 'Feature', 'id', f.id,
                                   'geometry', ST_AsGeoJSON(f.geom, 7)::jsonb, 'properties', {props}) END) AS c
                   FROM features f
                  WHERE f.asset_id = $1 AND f.seq > $3 AND (f.deleted OR {pred})
                  ORDER BY f.seq LIMIT $4) x",
        props = masked_props(2),
        pred = pred.sql
    );
    let q = sqlx::query_as::<_, (String,)>(sqlx::AssertSqlSafe(sql)).bind(id).bind(access.fields.as_list()).bind(since).bind(limit);
    let (mut body,) = bind_all_as(q, &pred.binds).fetch_one(&state.db).await?;
    // Attach the caller's capabilities so the client can disable editing UI.
    let mut v: Value = serde_json::from_str(&body).map_err(AppError::internal)?;
    v["title"] = json!(head.title);
    v["can_write"] = json!(access.can_write());
    v["fields"] = json!(access.fields.as_list());
    body = v.to_string();
    let mut res = body.into_response();
    res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

// ------------------------------------------------------------------ sync: push

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Op {
    Upsert {
        id: Uuid,
        base_version: Option<i32>,
        geometry: Option<Value>,
        #[serde(default)]
        properties: Map<String, Value>,
    },
    Delete {
        id: Uuid,
        base_version: Option<i32>,
    },
}

#[derive(Deserialize)]
pub struct PushReq {
    ops: Vec<Op>,
}

#[derive(Serialize)]
pub(crate) struct OpResult {
    id: Uuid,
    pub(crate) status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    server: Option<Value>,
}

impl OpResult {
    fn new(id: Uuid, status: &'static str) -> Self {
        Self { id, status, version: None, message: None, server: None }
    }
}

pub async fn push(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(req): Json<PushReq>,
) -> Result<Json<Value>> {
    let (head, access) = acl::dataset_access(&state, Some(&p), id).await?;
    acl::ensure_writable(&head)?;
    if req.ops.len() > MAX_SYNC_OPS {
        return Err(AppError::bad(format!("too many ops (max {MAX_SYNC_OPS})")));
    }
    if !access.can_write() {
        return Err(AppError::Forbidden("you cannot edit this dataset"));
    }
    let mut results = Vec::with_capacity(req.ops.len());
    let (mut ok, mut failed) = (0usize, 0usize);
    for op in req.ops {
        let op_id = match &op {
            Op::Upsert { id, .. } | Op::Delete { id, .. } => *id,
        };
        let r = match apply_op(&state, &p, id, &access, op).await {
            Ok(r) => r,
            Err(AppError::BadRequest(m)) => OpResult { message: Some(m), ..OpResult::new(op_id, "error") },
            Err(e) => {
                tracing::warn!(error = %e, "sync op failed");
                OpResult { message: Some("internal error".into()), ..OpResult::new(op_id, "error") }
            }
        };
        if r.status == "ok" {
            ok += 1
        } else {
            failed += 1
        }
        results.push(r);
    }
    if ok > 0 {
        let mut tx = state.db.begin().await?;
        refresh_extent(&mut tx, id).await?;
        tx.commit().await?;
    }
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("features.synced").target("asset", id, Some(&head.title)).details(json!({ "applied": ok, "rejected": failed })),
    )
    .await;
    Ok(Json(json!({ "results": results })))
}

fn filter_fields(props: Map<String, Value>, fields: &FieldScope) -> Map<String, Value> {
    match fields {
        FieldScope::All => props,
        FieldScope::Only(_) => props.into_iter().filter(|(k, _)| fields.allows(k)).collect(),
    }
}

async fn server_copy(tx: &mut Transaction<'_, Postgres>, id: Uuid, access: &DataAccess) -> Result<Value> {
    let sql = format!(
        "SELECT jsonb_build_object('type', 'Feature', 'id', f.id, 'version', f.version, 'deleted', f.deleted,
                'geometry', ST_AsGeoJSON(f.geom, 7)::jsonb, 'properties', {}) FROM features f WHERE f.id = $1",
        masked_props(2)
    );
    let (v,): (Value,) = sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(id).bind(access.fields.as_list()).fetch_one(&mut **tx).await?;
    Ok(v)
}

async fn row_allowed(tx: &mut Transaction<'_, Postgres>, id: Uuid, access: &DataAccess, p: &Principal) -> Result<bool> {
    let pred = row_predicate(&access.write_rows, Some(p), "f.props", "f.geom", 2);
    let sql = format!("SELECT {} FROM features f WHERE f.id = $1", pred.sql);
    let q = sqlx::query_as::<_, (bool,)>(sqlx::AssertSqlSafe(sql)).bind(id);
    let (allowed,) = bind_all_as(q, &pred.binds).fetch_one(&mut **tx).await?;
    Ok(allowed)
}

const TABLE_GEOMETRY: &str = "this dataset is a table and has no geometry";

/// Table and relation checks for an upsert (see `routes::relations`).
/// `Some(result)` rejects the op.
#[allow(clippy::too_many_arguments)]
async fn check_child_upsert(
    state: &AppState,
    tx: &mut Transaction<'_, Postgres>,
    p: &Principal,
    asset_id: Uuid,
    access: &DataAccess,
    fid: Uuid,
    existing: Option<(Uuid, i32, bool)>,
    geometry: &Option<Value>,
    properties: &Map<String, Value>,
) -> Result<Option<OpResult>> {
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(asset_id).fetch_one(&mut **tx).await?;
    if relations::is_table(&config) && geometry.as_ref().is_some_and(Value::is_object) {
        return Ok(Some(OpResult { message: Some(TABLE_GEOMETRY.into()), ..OpResult::new(fid, "error") }));
    }
    let rels = relations::child_relations(&mut **tx, asset_id).await?;
    if rels.is_empty() {
        return Ok(None);
    }
    // A key hidden by the writer's column policy may not be written at all.
    for r in &rels {
        if !access.fields.allows(&r.child_key) && properties.contains_key(&r.child_key) {
            // The parent's title is named only to writers who can see the parent.
            let title = match acl::asset_with_permission(state, Some(p), r.parent_id).await {
                Ok((head, _)) => head.title,
                Err(_) => "parent".to_string(),
            };
            return Ok(Some(OpResult { message: Some(relations::key_message(&r.child_key, &title)), ..OpResult::new(fid, "denied") }));
        }
    }
    // Effective properties after the write: a live row merges the allowed keys
    // over its stored ones; a new or revived row has only what was sent.
    let mut effective = match existing {
        Some((_, _, false)) => {
            let (cur,): (Value,) = sqlx::query_as("SELECT props FROM features WHERE id = $1").bind(fid).fetch_one(&mut **tx).await?;
            cur.as_object().cloned().unwrap_or_default()
        }
        _ => Map::new(),
    };
    effective.extend(filter_fields(properties.clone(), &access.fields));
    if let Some(msg) = relations::check_keys(state, tx, Some(p), asset_id, &[(fid, &effective)]).await? {
        return Ok(Some(OpResult { message: Some(msg.message), ..OpResult::new(fid, "denied") }));
    }
    Ok(None)
}

pub(crate) async fn apply_op(state: &AppState, p: &Principal, asset_id: Uuid, access: &DataAccess, op: Op) -> Result<OpResult> {
    let mut tx = state.db.begin().await?;
    let (fid, base_version) = match &op {
        Op::Upsert { id, base_version, .. } | Op::Delete { id, base_version } => (*id, *base_version),
    };
    let existing: Option<(Uuid, i32, bool)> = sqlx::query_as("SELECT asset_id, version, deleted FROM features WHERE id = $1 FOR UPDATE")
        .bind(fid)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some((owner_asset, _, deleted)) = existing {
        if owner_asset != asset_id {
            return Ok(OpResult { message: Some("id belongs to another dataset".into()), ..OpResult::new(fid, "error") });
        }
        // Write scope first: an out-of-scope row is `denied` whatever its
        // version, so no conflict is stored for it and no server copy leaks.
        if !deleted && !row_allowed(&mut tx, fid, access, p).await? {
            return Ok(OpResult::new(fid, "denied"));
        }
    }
    if let Op::Upsert { geometry, properties, .. } = &op {
        if let Some(r) = check_child_upsert(state, &mut tx, p, asset_id, access, fid, existing, geometry, properties).await? {
            return Ok(r);
        }
    }
    if let Some((_, version, _)) = existing {
        if base_version.is_some_and(|b| b != version) {
            let server = server_copy(&mut tx, fid, access).await?;
            // Keep the losing edit for review by the dataset's managers.
            let (kind, submitted) = match &op {
                Op::Upsert { geometry, properties, .. } => (
                    "upsert",
                    Some(
                        json!({ "geometry": geometry.clone().filter(|g| g.is_object()), "properties": filter_fields(properties.clone(), &access.fields) }),
                    ),
                ),
                Op::Delete { .. } => ("delete", None),
            };
            sqlx::query(
                "INSERT INTO sync_conflicts (asset_id, feature_id, op, base_version, server_version, submitted, user_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)",
            )
            .bind(asset_id)
            .bind(fid)
            .bind(kind)
            .bind(base_version)
            .bind(version)
            .bind(submitted)
            .bind(p.user_id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            return Ok(OpResult { version: Some(version), server: Some(server), ..OpResult::new(fid, "conflict") });
        }
    }

    let version: i32 = match op {
        Op::Delete { .. } => {
            if existing.is_none_or(|e| e.2) {
                return Ok(OpResult { version: existing.map(|e| e.1), ..OpResult::new(fid, "ok") });
            }
            let (v,): (i32,) = sqlx::query_as(
                "UPDATE features SET deleted = TRUE, geom = NULL, props = '{}'::jsonb, updated_by = $2 WHERE id = $1 RETURNING version",
            )
            .bind(fid)
            .bind(p.user_id)
            .fetch_one(&mut *tx)
            .await?;
            v
        }
        Op::Upsert { geometry, properties, .. } => {
            let props = Value::Object(filter_fields(properties, &access.fields));
            let geom = geometry.filter(|g| g.is_object());
            if existing.is_some() {
                // Hidden fields are preserved: incoming (allowed) keys overlay the stored object.
                let (v,): (i32,) = sqlx::query_as(
                    "UPDATE features SET
                        geom = CASE WHEN $2::jsonb IS NULL THEN geom ELSE ST_SetSRID(ST_GeomFromGeoJSON($2::jsonb), 4326) END,
                        props = CASE WHEN deleted THEN $3 ELSE props || $3 END,
                        deleted = FALSE, updated_by = $4
                      WHERE id = $1 RETURNING version",
                )
                .bind(fid)
                .bind(&geom)
                .bind(&props)
                .bind(p.user_id)
                .fetch_one(&mut *tx)
                .await?;
                v
            } else {
                let (v,): (i32,) = sqlx::query_as(
                    "INSERT INTO features (id, asset_id, geom, props, created_by, updated_by)
                     VALUES ($1, $2, CASE WHEN $3::jsonb IS NULL THEN NULL ELSE ST_SetSRID(ST_GeomFromGeoJSON($3::jsonb), 4326) END, $4, $5, $5)
                     RETURNING version",
                )
                .bind(fid)
                .bind(asset_id)
                .bind(&geom)
                .bind(&props)
                .bind(p.user_id)
                .fetch_one(&mut *tx)
                .await?;
                v
            }
        }
    };

    // The resulting row must still be inside the caller's writable scope —
    // you cannot move a feature out of (or into) rows you are not allowed to touch.
    let (deleted,): (bool,) = sqlx::query_as("SELECT deleted FROM features WHERE id = $1").bind(fid).fetch_one(&mut *tx).await?;
    if !deleted && !row_allowed(&mut tx, fid, access, p).await? {
        tx.rollback().await?;
        return Ok(OpResult { message: Some("result is outside your editable rows".into()), ..OpResult::new(fid, "denied") });
    }
    tx.commit().await?;
    Ok(OpResult { version: Some(version), ..OpResult::new(fid, "ok") })
}
