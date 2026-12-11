//! Import runs: fetch a resource from a data source and make the dataset
//! mirror it in one transaction.
//!
//! Feature ids are `UUIDv5(dataset id, canonical key)`, so a row keeps its id
//! (and its history and relation keys) across refreshes. Rows go to
//! `import_staging` first; nothing touches `features` until every page has
//! been fetched and checked. Only changed rows are written, so the history
//! trigger records real changes only, labelled "Sumber data: <title>".

use std::collections::HashSet;
use std::time::{Duration, Instant};

use geohub_policy::Permission;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use uuid::Uuid;

use super::{build, load, ConnectorCtx, FetchOpts, ResourceInfo};
use crate::acl;
use crate::error::AppError;
use crate::state::AppState;

pub const SCHEDULES: &[&str] = &["manual", "15m", "1h", "6h", "24h"];
const PAGE_SIZE: usize = 1000;
/// How often a running import renews its lease.
pub const HEARTBEAT: Duration = Duration::from_secs(20);
/// A running import without a heartbeat for this long is reclaimed.
pub const STALE_AFTER: &str = "2 minutes";

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ImportConfig {
    pub source_id: Uuid,
    pub resource: String,
    pub key_field: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub geometry_field: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fields: Option<Vec<String>>,
    pub schedule: String,
    pub configured_by: Uuid,
}

impl ImportConfig {
    pub fn of(config: &Value) -> Option<Self> {
        serde_json::from_value(config.get("import")?.clone()).ok()
    }
}

/// Interval of a schedule; `None` for manual.
pub fn interval(schedule: &str) -> Option<&'static str> {
    match schedule {
        "15m" => Some("15 minutes"),
        "1h" => Some("1 hour"),
        "6h" => Some("6 hours"),
        "24h" => Some("24 hours"),
        _ => None,
    }
}

#[derive(Serialize, Debug, Default)]
pub struct RunSummary {
    pub added: i32,
    pub updated: i32,
    pub deleted: i32,
    pub warnings: Vec<String>,
}

/// Fits a row geometry to the dataset type: single parts are wrapped into a
/// Multi* dataset; anything else must match. `Err` carries the row's type.
pub fn fit_geometry(g: Value, dataset_type: &str) -> Result<Value, String> {
    let t = g.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
    if t == dataset_type {
        return Ok(g);
    }
    if dataset_type == format!("Multi{t}") {
        return Ok(json!({ "type": dataset_type, "coordinates": [g.get("coordinates").cloned().unwrap_or(Value::Null)] }));
    }
    Err(t)
}

/// Dataset type for a type guessed from data: lines and polygons take their
/// Multi form, since sources commonly mix single and multi parts.
pub fn dataset_type_for(sampled: &str) -> &str {
    match sampled {
        "LineString" => "MultiLineString",
        "Polygon" => "MultiPolygon",
        other => other,
    }
}

pub fn feature_id(dataset_id: Uuid, key: &str) -> Uuid {
    Uuid::new_v5(&dataset_id, key.as_bytes())
}

fn fail(msg: impl Into<String>) -> AppError {
    AppError::BadRequest(msg.into())
}

/// User-facing text of a run error (internal details stay in the logs).
pub fn run_message(e: &AppError) -> String {
    match e {
        AppError::BadRequest(m) | AppError::Conflict(m) | AppError::BadGateway(m) => m.clone(),
        AppError::Forbidden(m) | AppError::Unavailable(m) => m.to_string(),
        AppError::NotFound => "not found".into(),
        other => {
            tracing::warn!(error = %other, "import run failed");
            "internal error".into()
        }
    }
}

/// Converts a value to the field's schema type; `None` when it does not fit.
pub(crate) fn coerce(v: &Value, data_type: &str) -> Option<Value> {
    if v.is_null() {
        return Some(Value::Null);
    }
    match data_type {
        "integer" => match v {
            Value::Number(n) if n.is_i64() || n.is_u64() => Some(v.clone()),
            Value::Number(n) => n.as_f64().filter(|f| f.fract() == 0.0).map(|f| json!(f as i64)),
            Value::String(s) => s.trim().parse::<i64>().ok().map(Value::from),
            Value::Bool(b) => Some(json!(*b as i64)),
            _ => None,
        },
        "decimal" => match v {
            Value::Number(_) => Some(v.clone()),
            Value::String(s) => s.trim().parse::<f64>().ok().filter(|f| f.is_finite()).map(Value::from),
            _ => None,
        },
        "boolean" => match v {
            Value::Bool(_) => Some(v.clone()),
            Value::Number(n) => n.as_i64().filter(|i| *i == 0 || *i == 1).map(|i| json!(i == 1)),
            Value::String(s) => match s.trim().to_ascii_lowercase().as_str() {
                "true" | "t" | "1" | "yes" | "y" => Some(json!(true)),
                "false" | "f" | "0" | "no" | "n" => Some(json!(false)),
                _ => None,
            },
            _ => None,
        },
        "date" | "text" => Some(match v {
            Value::String(_) => v.clone(),
            Value::Number(_) | Value::Bool(_) => Value::String(v.to_string().trim_matches('"').to_string()),
            _ => Value::String(v.to_string()),
        }),
        _ => Some(v.clone()),
    }
}

/// Fields of a new imported dataset, from the source description.
pub fn schema_fields(info: &ResourceInfo, fields: Option<&[String]>) -> Vec<Value> {
    info.fields
        .iter()
        .filter(|f| fields.is_none_or(|w| w.contains(&f.name)))
        .map(|f| json!({ "name": f.name, "dataType": f.data_type, "nullable": true }))
        .collect()
}

/// Checks that the person who set up the import may still use it.
async fn check_authority(state: &AppState, cfg: &ImportConfig, dataset_id: Uuid) -> Result<(), AppError> {
    let lost = || AppError::Forbidden("the person who set up this import no longer has access");
    let p = crate::auth::principal_for_user(state, cfg.configured_by).await?.ok_or_else(lost)?;
    for id in [dataset_id, cfg.source_id] {
        match acl::asset_with_permission(state, Some(&p), id).await {
            Ok((_, perm)) if perm >= Permission::Manage => {}
            _ => return Err(lost()),
        }
    }
    Ok(())
}

/// Runs one import of `dataset_id` under `run_id` (already marked running).
pub async fn run_import(state: &AppState, dataset_id: Uuid, run_id: Uuid) -> Result<RunSummary, AppError> {
    let res = run_inner(state, dataset_id, run_id).await;
    sqlx::query("DELETE FROM import_staging WHERE run_id = $1").bind(run_id).execute(&state.db).await.ok();
    res
}

async fn run_inner(state: &AppState, dataset_id: Uuid, run_id: Uuid) -> Result<RunSummary, AppError> {
    let started = Instant::now();
    let deadline = Duration::from_secs(state.config.import_timeout_secs);
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(dataset_id).fetch_one(&state.db).await?;
    let cfg = ImportConfig::of(&config).ok_or_else(|| fail("this dataset is not imported from a data source"))?;
    let source: Option<(String,)> = sqlx::query_as("SELECT title FROM assets WHERE id = $1 AND asset_type = 'datasource'")
        .bind(cfg.source_id)
        .fetch_optional(&state.db)
        .await?;
    let (source_title,) = source.ok_or_else(|| fail("the data source was deleted"))?;
    check_authority(state, &cfg, dataset_id).await?;

    let (kind, settings, secrets) = load(state, cfg.source_id).await?;
    let ctx = ConnectorCtx::from_state(state)?;
    let conn = build(&kind, &settings, &secrets, &ctx)?;
    let info = conn.describe(&cfg.resource).await?;
    let mut summary = RunSummary::default();

    // Dataset geometry: fixed at creation; "none" means a table.
    let geometry_type = config.get("geometry_type").and_then(Value::as_str).unwrap_or("none").to_string();
    let want_geom = geometry_type != "none" && cfg.geometry_field.is_some();
    let opts = FetchOpts {
        key_field: cfg.key_field.clone(),
        geometry_field: if want_geom { cfg.geometry_field.clone() } else { None },
        fields: cfg.fields.clone(),
        page_size: PAGE_SIZE,
        check_keys: true,
    };

    // Field types come from the dataset schema (kept stable across refreshes).
    let mut schema: Vec<Value> = config.get("schema").and_then(Value::as_array).cloned().unwrap_or_default();
    let known: HashSet<String> = schema.iter().filter_map(|f| f.get("name")?.as_str().map(String::from)).collect();
    for f in schema_fields(&info, cfg.fields.as_deref()) {
        if !known.contains(f["name"].as_str().unwrap_or_default()) {
            schema.push(f);
        }
    }
    let types: std::collections::HashMap<String, String> = schema
        .iter()
        .filter_map(|f| {
            Some((f.get("name")?.as_str()?.to_string(), f.get("dataType").and_then(Value::as_str).unwrap_or("text").to_string()))
        })
        .collect();

    // ---- 1. fetch every page into staging
    let mut seen: HashSet<String> = HashSet::new();
    let mut cursor: Option<String> = None;
    let mut bad_values = 0usize;
    loop {
        if started.elapsed() > deadline {
            return Err(fail(format!("the import took longer than {} seconds", deadline.as_secs())));
        }
        let page = conn.fetch_page(&cfg.resource, &opts, cursor.as_deref()).await?;
        let mut batch = Vec::with_capacity(page.rows.len());
        for row in page.rows {
            if !seen.insert(row.key.clone()) {
                return Err(fail(format!("key {} appears more than once in {}", row.key, cfg.key_field)));
            }
            if seen.len() as u64 > state.config.import_max_rows {
                return Err(fail(format!("the source has more than {} rows", state.config.import_max_rows)));
            }
            let geometry = match row.geometry.filter(|g| want_geom && g.is_object()) {
                Some(g) => Some(
                    fit_geometry(g, &geometry_type)
                        .map_err(|t| fail(format!("key {}: geometry type {t} does not match the dataset ({geometry_type})", row.key)))?,
                ),
                None => None,
            };
            let mut props = Map::new();
            for (k, v) in row.properties {
                let t = types.get(&k).map(String::as_str).unwrap_or("text");
                match coerce(&v, t) {
                    Some(c) => {
                        props.insert(k, c);
                    }
                    None => {
                        bad_values += 1;
                        props.insert(k, Value::Null);
                    }
                }
            }
            batch.push(json!({ "id": feature_id(dataset_id, &row.key), "g": geometry, "p": props }));
        }
        if !batch.is_empty() {
            sqlx::query(
                "INSERT INTO import_staging (run_id, id, geom, props)
                 SELECT $1, (r ->> 'id')::uuid,
                        CASE WHEN jsonb_typeof(r -> 'g') = 'object' THEN
                             CASE WHEN $3::int IS NULL THEN ST_SetSRID(ST_GeomFromGeoJSON(r -> 'g'), 4326)
                                  ELSE ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(r -> 'g'), $3::int), 4326) END END,
                        r -> 'p'
                   FROM jsonb_array_elements($2::jsonb) r",
            )
            .bind(run_id)
            .bind(Value::Array(batch))
            .bind(page.srid)
            .execute(&state.db)
            .await
            .map_err(|e| {
                tracing::warn!(error = %e, "staging insert failed");
                fail("the source returned a geometry that cannot be stored")
            })?;
        }
        match page.next {
            Some(n) if Some(&n) != cursor.as_ref() => cursor = Some(n),
            _ => break,
        }
    }
    if bad_values > 0 {
        summary.warnings.push(format!("{bad_values} values did not match their field type and were left empty"));
    }

    // ---- 2. never wipe a dataset because a source came back empty
    let (live,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM features WHERE asset_id = $1 AND NOT deleted").bind(dataset_id).fetch_one(&state.db).await?;
    if seen.is_empty() && live > 0 {
        return Err(fail("the source returned no rows; the dataset was left unchanged"));
    }

    // ---- 3. apply in one transaction
    let mut tx = state.db.begin().await?;
    sqlx::query("SELECT set_config('geohub.actor_label', $1, true)").bind(format!("Sumber data: {source_title}")).execute(&mut *tx).await?;
    let deleted = sqlx::query(
        "UPDATE features SET deleted = TRUE, geom = NULL, props = '{}'::jsonb, updated_by = NULL
          WHERE asset_id = $1 AND NOT deleted AND NOT EXISTS (SELECT 1 FROM import_staging s WHERE s.run_id = $2 AND s.id = features.id)",
    )
    .bind(dataset_id)
    .bind(run_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    let written: Vec<(bool,)> = sqlx::query_as(
        "INSERT INTO features (id, asset_id, geom, props, created_by, updated_by)
         SELECT s.id, $1, s.geom, s.props, NULL, NULL FROM import_staging s WHERE s.run_id = $2
         ON CONFLICT (id) DO UPDATE SET geom = EXCLUDED.geom, props = EXCLUDED.props, deleted = FALSE, updated_by = NULL
            WHERE features.asset_id = EXCLUDED.asset_id
              AND (features.deleted
                   OR features.props <> EXCLUDED.props
                   OR (features.geom IS NULL) <> (EXCLUDED.geom IS NULL)
                   OR (features.geom IS NOT NULL AND NOT ST_OrderingEquals(features.geom, EXCLUDED.geom)))
         RETURNING (xmax = 0)",
    )
    .bind(dataset_id)
    .bind(run_id)
    .fetch_all(&mut *tx)
    .await?;
    summary.deleted = deleted as i32;
    summary.added = written.iter().filter(|(ins,)| *ins).count() as i32;
    summary.updated = written.len() as i32 - summary.added;
    if schema.len() != config.get("schema").and_then(Value::as_array).map_or(0, Vec::len) {
        sqlx::query("UPDATE assets SET config = jsonb_set(config, '{schema}', $2) WHERE id = $1")
            .bind(dataset_id)
            .bind(Value::Array(schema))
            .execute(&mut *tx)
            .await?;
    }
    crate::routes::features::refresh_extent(&mut tx, dataset_id).await?;
    tx.commit().await?;
    Ok(summary)
}

/// Marks a queued run as running, runs it, and records the outcome.
pub async fn execute(state: &AppState, dataset_id: Uuid, run_id: Uuid) -> Result<RunSummary, AppError> {
    sqlx::query("UPDATE import_runs SET status = 'running', started_at = COALESCE(started_at, now()), heartbeat_at = now() WHERE id = $1")
        .bind(run_id)
        .execute(&state.db)
        .await?;
    // The lease: other instances reclaim a run whose heartbeat stops.
    let beat = {
        let st = state.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(HEARTBEAT).await;
                sqlx::query("UPDATE import_runs SET heartbeat_at = now() WHERE id = $1 AND status = 'running'")
                    .bind(run_id)
                    .execute(&st.db)
                    .await
                    .ok();
            }
        })
    };
    let timeout = Duration::from_secs(state.config.import_timeout_secs + 30);
    let res = match tokio::time::timeout(timeout, run_import(state, dataset_id, run_id)).await {
        Ok(r) => r,
        Err(_) => Err(fail("the import timed out")),
    };
    beat.abort();
    // A timed-out run is cancelled before its own cleanup.
    sqlx::query("DELETE FROM import_staging WHERE run_id = $1").bind(run_id).execute(&state.db).await.ok();
    match &res {
        Ok(s) => {
            sqlx::query(
                "UPDATE import_runs SET status = 'ok', finished_at = now(), rows_added = $2, rows_updated = $3, rows_deleted = $4, warnings = $5
                  WHERE id = $1",
            )
            .bind(run_id)
            .bind(s.added)
            .bind(s.updated)
            .bind(s.deleted)
            .bind(json!(s.warnings))
            .execute(&state.db)
            .await?;
        }
        Err(e) => {
            sqlx::query("UPDATE import_runs SET status = 'error', finished_at = now(), message = $2 WHERE id = $1")
                .bind(run_id)
                .bind(run_message(e))
                .execute(&state.db)
                .await?;
        }
    }
    res
}

/// Queues a run; `None` when one is already queued or running.
pub async fn queue(state: &AppState, dataset_id: Uuid, by: Option<Uuid>) -> Result<Option<Uuid>, AppError> {
    let r: Option<(Uuid,)> = sqlx::query_as(
        "INSERT INTO import_runs (dataset_id, status, triggered_by) VALUES ($1, 'queued', $2)
         ON CONFLICT (dataset_id) WHERE status IN ('queued', 'running') DO NOTHING RETURNING id",
    )
    .bind(dataset_id)
    .bind(by)
    .fetch_optional(&state.db)
    .await?;
    Ok(r.map(|(id,)| id))
}

/// Wakes the scheduler so a queued run starts now.
pub fn wake(state: &AppState) {
    state.import_notify.notify_one();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feature_id_is_stable_and_scoped() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        assert_eq!(feature_id(a, "7"), feature_id(a, "7"));
        assert_ne!(feature_id(a, "7"), feature_id(a, "8"));
        assert_ne!(feature_id(a, "7"), feature_id(b, "7"));
    }

    #[test]
    fn values_follow_the_field_type() {
        assert_eq!(coerce(&json!("12"), "integer"), Some(json!(12)));
        assert_eq!(coerce(&json!(12.0), "integer"), Some(json!(12)));
        assert_eq!(coerce(&json!("abc"), "integer"), None);
        assert_eq!(coerce(&json!("2.5"), "decimal"), Some(json!(2.5)));
        assert_eq!(coerce(&json!("ya"), "boolean"), None);
        assert_eq!(coerce(&json!(1), "boolean"), Some(json!(true)));
        assert_eq!(coerce(&json!(5), "text"), Some(json!("5")));
        assert_eq!(coerce(&Value::Null, "integer"), Some(Value::Null));
    }

    #[test]
    fn single_parts_fit_multi_datasets() {
        let poly = json!({ "type": "Polygon", "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 0]]] });
        let fitted = fit_geometry(poly.clone(), "MultiPolygon").unwrap();
        assert_eq!(fitted["type"], "MultiPolygon");
        assert_eq!(fitted["coordinates"][0], poly["coordinates"]);
        assert_eq!(fit_geometry(poly.clone(), "Polygon").unwrap(), poly);
        let line = json!({ "type": "LineString", "coordinates": [[0, 0], [1, 1]] });
        assert_eq!(fit_geometry(line, "MultiLineString").unwrap()["type"], "MultiLineString");
        let multi = json!({ "type": "MultiPolygon", "coordinates": [] });
        assert!(fit_geometry(multi, "Polygon").is_err(), "a multi part cannot become single");
        assert!(fit_geometry(json!({ "type": "Point", "coordinates": [0, 0] }), "MultiPolygon").is_err());
    }

    #[test]
    fn generic_geometry_columns_import_as_multi() {
        assert_eq!(dataset_type_for("Polygon"), "MultiPolygon");
        assert_eq!(dataset_type_for("LineString"), "MultiLineString");
        assert_eq!(dataset_type_for("Point"), "Point");
        assert_eq!(dataset_type_for("MultiPoint"), "MultiPoint");
    }
}
