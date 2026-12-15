//! Inspect and import jobs on an uploaded file.
//!
//! A job runs in the background under one of `ingest_permits`. It copies the object from storage
//! into a fresh work directory (streamed), unpacks a `.zip`, and runs `geohub-ingest` on it. An
//! import streams the features into `import_staging` and then creates the dataset with all of
//! them in one transaction, so a failed run leaves nothing behind. The job keeps a heartbeat on
//! its `file_imports` row from the moment it is queued; a row whose heartbeat stops (the API
//! died) is failed by [`reclaim_stale`].

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

use geohub_policy::Principal;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sqlx::PgPool;
use tokio::io::AsyncWriteExt;
use tokio::task::JoinHandle;
use uuid::Uuid;

use super::{runner, unpack, Workdir};
use crate::audit::{self, Event};
use crate::auth::ReqMeta;
use crate::datasource::sync;
use crate::error::{AppError, Result};
use crate::routes::schema::{valid_existing_name, MAX_FIELDS};
use crate::state::AppState;

/// The message of a job whose process stopped (Indonesian, shown to the user).
pub const INTERRUPTED: &str = "pemrosesan terhenti; coba lagi";

/// A geometry family, as `geohub-ingest read --family` takes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Family {
    Point,
    Line,
    Polygon,
}

impl Family {
    pub const ALL: [Family; 3] = [Family::Point, Family::Line, Family::Polygon];

    pub fn as_str(self) -> &'static str {
        match self {
            Family::Point => "point",
            Family::Line => "line",
            Family::Polygon => "polygon",
        }
    }
}

/// Where the geometry of the chosen layer comes from.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum GeometryMode {
    /// The layer's own geometry (every format but CSV and XLSX).
    Native,
    /// X (longitude) and Y (latitude) columns of a CSV or XLSX sheet.
    Xy { x: String, y: String },
    /// A WKT column of a CSV or XLSX sheet.
    Wkt { column: String },
    /// No geometry: the layer becomes a table.
    None,
}

/// A field of the layer as `inspect` reported it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceField {
    pub name: String,
    pub data_type: String,
}

/// A checked import request.
#[derive(Debug, Clone)]
pub struct ImportPlan {
    pub layer: String,
    pub s_srs: Option<String>,
    /// `None` exactly when `geometry` is [`GeometryMode::None`].
    pub family: Option<Family>,
    pub geometry: GeometryMode,
    pub title: String,
    pub description: String,
    pub folder: Option<Uuid>,
    pub access: String,
    pub fields: Vec<SourceField>,
}

#[derive(Debug, Clone)]
pub enum Task {
    Inspect { s_srs: Option<String>, layer: Option<String> },
    Import(ImportPlan),
}

/// A queued job: the row is already `queued`.
pub struct Job {
    pub id: Uuid,
    /// The original filename (labels and audit); the storage key holds a sanitized one.
    pub filename: String,
    pub storage_key: String,
    pub actor: Principal,
    pub meta: ReqMeta,
    pub task: Task,
}

enum Outcome {
    Inspected(Value),
    Imported { result: Value, details: Value, title: String, dataset_id: Uuid },
}

/// Runs `job` in the background.
pub fn spawn(state: &AppState, job: Job) {
    let state = state.clone();
    tokio::spawn(async move {
        let beat = heartbeat(&state, job.id);
        let res = run(&state, &job).await;
        beat.abort();
        finish(&state, &job, res).await;
    });
}

/// Renews the row's heartbeat while its job is queued or running.
fn heartbeat(state: &AppState, id: Uuid) -> JoinHandle<()> {
    let db = state.db.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(sync::HEARTBEAT).await;
            sqlx::query("UPDATE file_imports SET heartbeat_at = now() WHERE id = $1 AND status IN ('queued', 'running')")
                .bind(id)
                .execute(&db)
                .await
                .ok();
        }
    })
}

/// Fails queued or running jobs whose heartbeat stopped (all of them, or only `id`'s).
pub async fn reclaim_stale(db: &PgPool, id: Option<Uuid>) -> Result<u64> {
    let n = sqlx::query(
        "UPDATE file_imports SET status = 'error', message = $1
          WHERE status IN ('queued', 'running') AND heartbeat_at < now() - $2::interval AND ($3::uuid IS NULL OR id = $3)",
    )
    .bind(INTERRUPTED)
    .bind(sync::STALE_AFTER)
    .bind(id)
    .execute(db)
    .await?
    .rows_affected();
    if n > 0 {
        tracing::warn!(jobs = n, "file import interrupted (no heartbeat); try again");
    }
    Ok(n)
}

/// Hourly: fails stale jobs, then removes uploads older than 24 hours and their objects.
pub async fn housekeeping(state: &AppState) -> Result<()> {
    reclaim_stale(&state.db, None).await?;
    let old: Vec<(String,)> = sqlx::query_as(
        "DELETE FROM file_imports WHERE created_at < now() - interval '24 hours' AND status NOT IN ('queued', 'running')
         RETURNING storage_key",
    )
    .fetch_all(&state.db)
    .await?;
    if let Some(s) = &state.storage {
        for (key,) in old {
            if let Err(e) = s.delete(&state.http, &key).await {
                tracing::warn!(error = %e, "cannot delete an expired file import upload");
            }
        }
    }
    Ok(())
}

/// Waits for a permit, marks the row running and runs the job. `Ok(None)` when the row left
/// `queued` meanwhile (reclaimed or removed).
async fn run(state: &AppState, job: &Job) -> Result<Option<Outcome>> {
    let _permit = state.ingest_permits.clone().acquire_owned().await.map_err(AppError::internal)?;
    let started = sqlx::query("UPDATE file_imports SET status = 'running', heartbeat_at = now() WHERE id = $1 AND status = 'queued'")
        .bind(job.id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if started == 0 {
        return Ok(None);
    }
    // The child has its own timeout; this also bounds the download and the database work.
    let limit = Duration::from_secs(state.config.import_timeout_secs.saturating_mul(2) + 60);
    match tokio::time::timeout(limit, execute(state, job)).await {
        Ok(res) => res.map(Some),
        Err(_) => Err(AppError::bad("pemrosesan berkas melebihi batas waktu")),
    }
}

async fn finish(state: &AppState, job: &Job, res: Result<Option<Outcome>>) {
    let filename = job.filename.as_str();
    let saved = match res {
        Ok(None) => return,
        Ok(Some(Outcome::Inspected(doc))) => {
            sqlx::query("UPDATE file_imports SET status = 'ok', message = NULL, inspect = $2 WHERE id = $1 AND status = 'running'")
                .bind(job.id)
                .bind(&doc)
                .execute(&state.db)
                .await
        }
        Ok(Some(Outcome::Imported { result, details, title, dataset_id })) => {
            let ev = Event::new("import.file.ok").target("asset", dataset_id, Some(&title)).details(details);
            audit::record(state, Some(&job.actor), Some(&job.meta), ev).await;
            sqlx::query("UPDATE file_imports SET status = 'ok', message = NULL, result = $2 WHERE id = $1 AND status = 'running'")
                .bind(job.id)
                .bind(&result)
                .execute(&state.db)
                .await
        }
        Err(e) => {
            let message = sync::run_message(&e);
            if let Task::Import(plan) = &job.task {
                let details = json!({ "filename": filename, "layer": plan.layer, "message": message });
                let ev = Event::new("import.file.error").target("file_import", job.id, Some(filename)).details(details);
                audit::record(state, Some(&job.actor), Some(&job.meta), ev).await;
            }
            sqlx::query("UPDATE file_imports SET status = 'error', message = $2 WHERE id = $1 AND status = 'running'")
                .bind(job.id)
                .bind(&message)
                .execute(&state.db)
                .await
        }
    };
    if let Err(e) = saved {
        tracing::error!(error = %e, id = %job.id, "cannot record the end of a file import job");
    }
}

async fn execute(state: &AppState, job: &Job) -> Result<Outcome> {
    let work = Workdir::new(&state.config, Uuid::new_v4())?;
    // The child runs elsewhere (cwd = the ingest temp root): give it absolute paths.
    let dir = std::path::absolute(&work.dir).map_err(AppError::internal)?;
    let file = dir.join(super::sanitize_filename(&job.filename));
    download(state, &job.storage_key, &file).await?;
    let source = if super::allowed_extension(&job.filename).as_deref() == Some("zip") {
        let src = dir.join("src");
        let archive = file.clone();
        let into = src.clone();
        tokio::task::spawn_blocking(move || unpack::unpack(&archive, &into)).await.map_err(AppError::internal)??;
        src
    } else {
        file
    };
    let source = source.to_string_lossy().into_owned();
    match &job.task {
        Task::Inspect { s_srs, layer } => inspect(state, job.id, &source, s_srs.as_deref(), layer.as_deref()).await,
        Task::Import(plan) => {
            // Staging rows are keyed by the upload id: the row holds one job at a time, and the
            // data source scheduler keeps staging rows of active file imports.
            let run_id = job.id;
            sqlx::query("DELETE FROM import_staging WHERE run_id = $1").bind(run_id).execute(&state.db).await?;
            let res = import(state, job, plan, &source, run_id).await;
            sqlx::query("DELETE FROM import_staging WHERE run_id = $1").bind(run_id).execute(&state.db).await.ok();
            res
        }
    }
}

/// Streams an object into `dest`, refusing more than `max_upload_bytes`.
pub(crate) async fn download(state: &AppState, key: &str, dest: &Path) -> Result<()> {
    let s = state.storage.as_ref().ok_or(AppError::Unavailable("object storage is not configured"))?;
    let gateway = |e: reqwest::Error| AppError::BadGateway(format!("storage: {e}"));
    let mut res = state
        .http
        .get(s.presign_get_internal(key))
        .timeout(Duration::from_secs(state.config.import_timeout_secs))
        .send()
        .await
        .map_err(gateway)?;
    if res.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(AppError::bad("berkas tidak ditemukan; unggah ulang"));
    }
    if !res.status().is_success() {
        return Err(AppError::BadGateway(format!("storage GET {}", res.status())));
    }
    let mut out = tokio::fs::File::create(dest).await.map_err(|e| AppError::internal(format!("create {}: {e}", dest.display())))?;
    let mut total = 0u64;
    while let Some(chunk) = res.chunk().await.map_err(gateway)? {
        total += chunk.len() as u64;
        if total > state.config.max_upload_bytes {
            return Err(AppError::bad("berkas melebihi ukuran unggahan maksimum"));
        }
        out.write_all(&chunk).await.map_err(AppError::internal)?;
    }
    out.flush().await.map_err(AppError::internal)?;
    Ok(())
}

async fn inspect(state: &AppState, id: Uuid, source: &str, s_srs: Option<&str>, layer: Option<&str>) -> Result<Outcome> {
    let mut args = vec!["inspect".to_string(), source.to_string()];
    if let Some(s) = s_srs {
        args.push(format!("--s-srs={s}"));
    }
    if let Some(l) = layer {
        args.push(format!("--layer={l}"));
    }
    let doc = runner::run_json(&state.config, &args, Duration::from_secs(state.config.import_timeout_secs)).await?;
    if layer.is_none() {
        return Ok(Outcome::Inspected(doc));
    }
    let (old,): (Option<Value>,) = sqlx::query_as("SELECT inspect FROM file_imports WHERE id = $1").bind(id).fetch_one(&state.db).await?;
    Ok(Outcome::Inspected(merge_layers(old, doc)))
}

/// An inspection of one layer replaces that layer in the earlier inspection of the whole file,
/// so the page keeps the full layer list.
fn merge_layers(old: Option<Value>, new: Value) -> Value {
    let Some(mut old) = old.filter(|o| o["layers"].is_array()) else {
        return new;
    };
    let fresh = new["layers"].as_array().cloned().unwrap_or_default();
    let layers = old["layers"].as_array_mut().expect("checked above");
    for layer in fresh {
        match layers.iter_mut().find(|l| l["name"] == layer["name"]) {
            Some(slot) => *slot = layer,
            None => layers.push(layer),
        }
    }
    old
}

/// The `geohub-ingest read` arguments of an import.
fn read_args(source: &str, plan: &ImportPlan, max_rows: u64) -> Vec<String> {
    let mut args = vec!["read".into(), source.into(), format!("--layer={}", plan.layer), format!("--max-rows={max_rows}")];
    if plan.geometry == GeometryMode::None {
        args.push("--no-geometry".into());
        return args;
    }
    if let Some(s) = &plan.s_srs {
        args.push(format!("--s-srs={s}"));
    }
    if let Some(f) = plan.family {
        args.push(format!("--family={}", f.as_str()));
    }
    match &plan.geometry {
        GeometryMode::Xy { x, y } => args.extend([format!("--x={x}"), format!("--y={y}")]),
        GeometryMode::Wkt { column } => args.push(format!("--wkt={column}")),
        GeometryMode::Native | GeometryMode::None => {}
    }
    args
}

/// Maps the file's property names to dataset field names: a name that passes
/// `valid_existing_name` is kept; an invalid one, or a case-insensitive duplicate, becomes
/// `field_<n>`. Names the inspection did not list are added as text when first seen.
#[derive(Debug, Default)]
pub(crate) struct FieldMap {
    /// Dataset fields in order: (name, type).
    fields: Vec<(String, String)>,
    /// Source name → index in `fields`.
    by_source: HashMap<String, usize>,
    /// Lower-cased dataset names in use.
    taken: HashSet<String>,
    /// (source, dataset) name of every rename.
    renames: Vec<(String, String)>,
}

impl FieldMap {
    pub(crate) fn new(fields: &[SourceField]) -> Self {
        let mut map = Self::default();
        for f in fields {
            if !map.by_source.contains_key(&f.name) {
                map.add(&f.name, &f.data_type);
            }
        }
        map
    }

    fn add(&mut self, source: &str, data_type: &str) -> usize {
        let name = if valid_existing_name(source) && !self.taken.contains(&source.to_lowercase()) {
            source.to_string()
        } else {
            let mut n = self.fields.len() + 1;
            while self.taken.contains(&format!("field_{n}")) {
                n += 1;
            }
            let name = format!("field_{n}");
            self.renames.push((source.to_string(), name.clone()));
            name
        };
        self.taken.insert(name.to_lowercase());
        self.fields.push((name, data_type.to_string()));
        self.by_source.insert(source.to_string(), self.fields.len() - 1);
        self.fields.len() - 1
    }

    /// The dataset name and type of a source property.
    fn target(&mut self, source: &str) -> (&str, &str) {
        let i = match self.by_source.get(source) {
            Some(i) => *i,
            None => self.add(source, "text"),
        };
        let (name, ty) = &self.fields[i];
        (name, ty)
    }

    /// A staging row `{"id", "g", "p"}` from a `read` line, its values coerced to the field
    /// types; `bad` counts values that did not fit and were left empty.
    pub(crate) fn row(&mut self, line: Value, bad: &mut u64) -> Value {
        let Value::Object(mut line) = line else {
            return json!({ "id": Uuid::new_v4(), "g": null, "p": {} });
        };
        let g = line.remove("g").unwrap_or(Value::Null);
        let mut props = Map::new();
        if let Some(Value::Object(p)) = line.remove("p") {
            for (k, v) in p {
                let (name, ty) = self.target(&k);
                let value = sync::coerce(&v, ty).unwrap_or_else(|| {
                    *bad += 1;
                    Value::Null
                });
                props.insert(name.to_string(), value);
            }
        }
        json!({ "id": Uuid::new_v4(), "g": g, "p": props })
    }

    /// A user error once the file has more fields than a dataset may hold.
    pub(crate) fn check_limit(&self) -> Result<()> {
        if self.fields.len() > MAX_FIELDS {
            return Err(AppError::BadRequest(format!(
                "berkas memiliki lebih dari {MAX_FIELDS} kolom; dataset paling banyak {MAX_FIELDS} kolom"
            )));
        }
        Ok(())
    }

    pub(crate) fn schema(&self) -> Vec<Value> {
        self.fields.iter().map(|(name, ty)| json!({ "name": name, "dataType": ty, "nullable": true })).collect()
    }
}

/// The readable warnings of an import: skipped features, renamed fields, emptied values.
fn warnings(summary: &Value, renames: &[(String, String)], bad_values: u64) -> Vec<String> {
    let mut out = Vec::new();
    let skipped = |k: &str| summary["skipped"][k].as_u64().unwrap_or(0);
    for (key, what) in [
        ("other_family", "dengan jenis geometri lain"),
        ("collection", "berupa GeometryCollection"),
        ("no_geometry", "tanpa geometri"),
        ("invalid", "dengan koordinat tidak valid"),
    ] {
        let n = skipped(key);
        if n > 0 {
            out.push(format!("{n} fitur {what} dilewati"));
        }
    }
    for (from, to) in renames {
        out.push(format!("kolom \"{from}\" diganti nama menjadi \"{to}\""));
    }
    if bad_values > 0 {
        out.push(format!("{bad_values} nilai tidak sesuai tipe kolomnya dan dikosongkan"));
    }
    out
}

/// Stages a batch of rows `{"id", "g", "p"}` (geometry in EPSG:4326 or null).
async fn stage(db: &PgPool, run_id: Uuid, rows: Vec<Value>) -> Result<()> {
    sqlx::query(
        "INSERT INTO import_staging (run_id, id, geom, props)
         SELECT $1, (r ->> 'id')::uuid,
                CASE WHEN jsonb_typeof(r -> 'g') = 'object' THEN ST_SetSRID(ST_GeomFromGeoJSON(r -> 'g'), 4326) END,
                r -> 'p'
           FROM jsonb_array_elements($2::jsonb) r",
    )
    .bind(run_id)
    .bind(Value::Array(rows))
    .execute(db)
    .await
    .map_err(|e| {
        tracing::warn!(error = %e, "file import staging insert failed");
        AppError::bad("berkas berisi geometri yang tidak dapat disimpan")
    })?;
    Ok(())
}

async fn import(state: &AppState, job: &Job, plan: &ImportPlan, source: &str, run_id: Uuid) -> Result<Outcome> {
    let cfg = &state.config;
    let args = read_args(source, plan, cfg.import_max_rows);
    let mut fields = FieldMap::new(&plan.fields);
    fields.check_limit()?;
    let mut bad_values = 0u64;
    let db = state.db.clone();
    let summary = runner::run_lines(cfg, &args, Duration::from_secs(cfg.import_timeout_secs), |batch| {
        let rows: Vec<Value> = batch.into_iter().map(|line| fields.row(line, &mut bad_values)).collect();
        // Properties the inspection did not list add fields: stop as soon as there are too many.
        let within = fields.check_limit();
        let db = db.clone();
        async move {
            within?;
            stage(&db, run_id, rows).await
        }
    })
    .await?;
    let warnings = warnings(&summary, &fields.renames, bad_values);
    let written = summary["written"].as_u64().unwrap_or(0);
    if written == 0 {
        let mut msg = String::from("tidak ada fitur yang dapat diimpor");
        if !warnings.is_empty() {
            msg = format!("{msg}: {}", warnings.join("; "));
        }
        return Err(AppError::BadRequest(msg));
    }

    // Lines and polygons are always Multi; points only when a Multi point was read.
    let (geometry_type, multi) = match plan.family {
        None => ("none", false),
        Some(Family::Line) => ("MultiLineString", true),
        Some(Family::Polygon) => ("MultiPolygon", true),
        Some(Family::Point) => {
            let (any,): (bool,) =
                sqlx::query_as("SELECT EXISTS (SELECT 1 FROM import_staging WHERE run_id = $1 AND GeometryType(geom) = 'MULTIPOINT')")
                    .bind(run_id)
                    .fetch_one(&state.db)
                    .await?;
            if any {
                ("MultiPoint", true)
            } else {
                ("Point", false)
            }
        }
    };
    let config = json!({
        "kind": if geometry_type == "none" { "table" } else { "vector" },
        "geometry_type": geometry_type,
        "schema": fields.schema(),
    });

    let user = job.actor.user_id;
    let mut tx = state.db.begin().await?;
    sqlx::query("SELECT set_config('geohub.actor_label', $1, true)").bind(format!("Berkas: {}", job.filename)).execute(&mut *tx).await?;
    let (dataset_id,): (Uuid,) = sqlx::query_as(
        "INSERT INTO assets (org_id, owner_id, asset_type, title, description, tags, access, config, folder_id)
         VALUES ($1,$2,'dataset',$3,$4,'{}',$5,$6,$7) RETURNING id",
    )
    .bind(job.actor.org_id)
    .bind(user)
    .bind(&plan.title)
    .bind(&plan.description)
    .bind(&plan.access)
    .bind(&config)
    .bind(plan.folder)
    .fetch_one(&mut *tx)
    .await?;
    let added = sqlx::query(
        "INSERT INTO features (id, asset_id, geom, props, created_by, updated_by)
         SELECT s.id, $1, CASE WHEN $3 THEN ST_Multi(s.geom) ELSE s.geom END, s.props, $4, $4
           FROM import_staging s WHERE s.run_id = $2",
    )
    .bind(dataset_id)
    .bind(run_id)
    .bind(multi)
    .bind(user)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    // Never commit a partial dataset: every feature the child wrote must have been staged.
    if added != written {
        return Err(AppError::internal(format!("file import {}: {written} features read, {added} staged", job.id)));
    }
    crate::routes::features::refresh_extent(&mut tx, dataset_id).await?;
    tx.commit().await?;

    let result = json!({ "dataset_id": dataset_id, "added": added, "warnings": warnings });
    let details = json!({
        "filename": job.filename,
        "layer": plan.layer,
        "read": summary["read"],
        "added": added,
        "skipped": summary["skipped"],
        "dataset_id": dataset_id,
    });
    Ok(Outcome::Imported { result, details, title: plan.title.clone(), dataset_id })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(geometry: GeometryMode, family: Option<Family>) -> ImportPlan {
        ImportPlan {
            layer: "roads".into(),
            s_srs: Some("EPSG:32748".into()),
            family,
            geometry,
            title: "Jalan".into(),
            description: String::new(),
            folder: None,
            access: "private".into(),
            fields: Vec::new(),
        }
    }

    #[test]
    fn read_args_follow_the_geometry_mode() {
        let native = read_args("/t/src", &plan(GeometryMode::Native, Some(Family::Line)), 500);
        assert_eq!(native, ["read", "/t/src", "--layer=roads", "--max-rows=500", "--s-srs=EPSG:32748", "--family=line"]);
        let xy = read_args("/t/a.csv", &plan(GeometryMode::Xy { x: "lon".into(), y: "lat".into() }, Some(Family::Point)), 9);
        assert_eq!(&xy[4..], ["--s-srs=EPSG:32748", "--family=point", "--x=lon", "--y=lat"]);
        let wkt = read_args("/t/a.csv", &plan(GeometryMode::Wkt { column: "-geom".into() }, Some(Family::Polygon)), 9);
        assert_eq!(&wkt[4..], ["--s-srs=EPSG:32748", "--family=polygon", "--wkt=-geom"]);
        let none = read_args("/t/a.csv", &plan(GeometryMode::None, None), 9);
        assert_eq!(&none[4..], ["--no-geometry"]);
    }

    #[test]
    fn geometry_mode_parses_the_route_shape() {
        let m: GeometryMode = serde_json::from_value(json!({ "mode": "xy", "x": "lon", "y": "lat" })).unwrap();
        assert_eq!(m, GeometryMode::Xy { x: "lon".into(), y: "lat".into() });
        let m: GeometryMode = serde_json::from_value(json!({ "mode": "wkt", "column": "wkt" })).unwrap();
        assert_eq!(m, GeometryMode::Wkt { column: "wkt".into() });
        assert_eq!(serde_json::from_value::<GeometryMode>(json!({ "mode": "none" })).unwrap(), GeometryMode::None);
        assert_eq!(serde_json::from_value::<GeometryMode>(json!({ "mode": "native" })).unwrap(), GeometryMode::Native);
        assert!(serde_json::from_value::<GeometryMode>(json!({ "mode": "xy", "x": "lon" })).is_err());
    }

    fn src(name: &str, ty: &str) -> SourceField {
        SourceField { name: name.into(), data_type: ty.into() }
    }

    #[test]
    fn invalid_and_duplicate_names_are_renamed() {
        let mut map = FieldMap::new(&[src("nama", "text"), src("NAMA", "text"), src("", "integer"), src("lebar", "decimal")]);
        let names: Vec<_> = map.schema().iter().map(|f| f["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["nama", "field_2", "field_3", "lebar"]);
        assert_eq!(map.renames, [("NAMA".to_string(), "field_2".to_string()), (String::new(), "field_3".to_string())]);
        assert_eq!(map.schema()[2], json!({ "name": "field_3", "dataType": "integer", "nullable": true }));
        // A property the inspection did not list is added as text.
        let mut bad = 0;
        let row = map.row(json!({ "g": null, "p": { "lebar": "2.5", "NAMA": "x", "baru": 7, "": "abc" } }), &mut bad);
        assert_eq!(row["p"], json!({ "lebar": 2.5, "field_2": "x", "baru": "7", "field_3": null }));
        assert_eq!(bad, 1, "'abc' is not an integer");
        assert!(Uuid::parse_str(row["id"].as_str().unwrap()).is_ok());
        assert_eq!(map.schema().last().unwrap()["name"], "baru");
    }

    #[test]
    fn a_renamed_field_never_takes_an_existing_name() {
        let map = FieldMap::new(&[src("field_1", "text"), src("bad\u{1}", "text")]);
        let names: Vec<_> = map.schema().iter().map(|f| f["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["field_1", "field_2"]);
    }

    #[test]
    fn more_fields_than_a_dataset_holds_is_a_user_error() {
        let listed: Vec<SourceField> = (0..MAX_FIELDS).map(|i| src(&format!("k{i}"), "text")).collect();
        let mut map = FieldMap::new(&listed);
        assert!(map.check_limit().is_ok());
        // One property the inspection did not list goes over the limit.
        map.row(json!({ "g": null, "p": { "baru": 1 } }), &mut 0);
        match map.check_limit() {
            Err(AppError::BadRequest(msg)) => assert!(msg.contains(&MAX_FIELDS.to_string()), "{msg}"),
            other => panic!("expected a BadRequest, got {other:?}"),
        }
    }

    #[test]
    fn warnings_are_one_readable_line_each() {
        let summary = json!({ "read": 3, "written": 2, "skipped": { "other_family": 1, "collection": 0, "no_geometry": 0, "invalid": 2 } });
        let w = warnings(&summary, &[("NAMA".into(), "field_2".into())], 4);
        assert_eq!(
            w,
            [
                "1 fitur dengan jenis geometri lain dilewati",
                "2 fitur dengan koordinat tidak valid dilewati",
                "kolom \"NAMA\" diganti nama menjadi \"field_2\"",
                "4 nilai tidak sesuai tipe kolomnya dan dikosongkan",
            ]
        );
        assert!(warnings(&json!({ "read": 1, "written": 1, "skipped": {} }), &[], 0).is_empty());
    }

    #[test]
    fn one_layer_inspection_replaces_that_layer() {
        let old = json!({ "layers": [{ "name": "a", "crs": null }, { "name": "b", "crs": null }] });
        let new = json!({ "layers": [{ "name": "b", "crs": { "epsg": 32748 } }] });
        let merged = merge_layers(Some(old), new.clone());
        assert_eq!(merged["layers"].as_array().unwrap().len(), 2);
        assert_eq!(merged["layers"][1]["crs"]["epsg"], 32748);
        assert_eq!(merge_layers(None, new.clone()), new);
    }
}
