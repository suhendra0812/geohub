//! File import: upload slots for geodata files, and the inspect and import jobs on them.
//!
//! The browser PUTs the file straight to storage, then asks for an inspection (the layer list)
//! and an import into a new dataset. Both run as background jobs; the page polls the upload.
//! Only the uploader sees or acts on an upload: anyone else gets 404.

use axum::{
    extract::{Path, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use geohub_policy::{may_set_visibility, Principal, Privilege, Visibility};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::fileimport::jobs::{self, Family, GeometryMode, ImportPlan, Job, SourceField, Task};
use crate::fileimport::{allowed_extension, sanitize_filename, EXTENSIONS};
use crate::state::AppState;
use crate::storage::Storage;

/// The content type of every upload: the PUT signature includes it.
const UPLOAD_CONTENT_TYPE: &str = "application/octet-stream";
/// The longest CRS text (`--s-srs`), enough for a WKT definition.
const MAX_CRS_LEN: usize = 16 * 1024;

fn storage(state: &AppState) -> Result<&Storage> {
    state.storage.as_ref().ok_or(AppError::Unavailable("object storage is not configured"))
}

#[derive(sqlx::FromRow)]
struct Upload {
    id: Uuid,
    filename: String,
    size_bytes: i64,
    storage_key: String,
    job: Option<String>,
    status: String,
    message: Option<String>,
    inspect: Option<Value>,
    result: Option<Value>,
}

impl Upload {
    fn json(&self) -> Value {
        json!({
            "id": self.id,
            "filename": self.filename,
            "size": self.size_bytes,
            "job": self.job,
            "status": self.status,
            "message": self.message,
            "inspect": self.inspect,
            "result": self.result,
        })
    }
}

/// The caller's own upload (404 otherwise), after failing its job if its heartbeat stopped.
async fn own(state: &AppState, p: &Principal, id: Uuid) -> Result<Upload> {
    auth::require(p, Privilege::ContentCreate)?;
    jobs::reclaim_stale(&state.db, Some(id)).await?;
    sqlx::query_as(
        "SELECT id, filename, size_bytes, storage_key, job, status, message, inspect, result
           FROM file_imports WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(p.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)
}

/// The size of the uploaded object; an oversized one is deleted.
async fn uploaded_size(state: &AppState, u: &Upload) -> Result<i64> {
    let s = storage(state)?;
    let size = s.head(&state.http, &u.storage_key).await?.ok_or_else(|| AppError::bad("berkas belum diunggah"))?;
    if size > state.config.max_upload_bytes {
        s.delete(&state.http, &u.storage_key).await.ok();
        return Err(AppError::bad("berkas melebihi ukuran unggahan maksimum"));
    }
    Ok(size as i64)
}

/// Puts a job on the row; 409 while one is queued or running.
async fn queue(state: &AppState, id: Uuid, job: &str, size: i64) -> Result<()> {
    let queued = sqlx::query(
        "UPDATE file_imports SET job = $2, status = 'queued', message = NULL, heartbeat_at = now(), size_bytes = $3,
                result = CASE WHEN $2 = 'import' THEN NULL ELSE result END
          WHERE id = $1 AND status NOT IN ('queued', 'running')",
    )
    .bind(id)
    .bind(job)
    .bind(size)
    .execute(&state.db)
    .await?
    .rows_affected();
    if queued == 0 {
        return Err(AppError::Conflict("berkas ini sedang diproses; tunggu hingga selesai".into()));
    }
    Ok(())
}

fn accepted() -> Response {
    (StatusCode::ACCEPTED, Json(json!({ "status": "queued" }))).into_response()
}

/// A text option passed to `geohub-ingest` (a layer, column or CRS).
fn check_arg(what: &str, v: &str, max: usize) -> Result<()> {
    if v.trim().is_empty() || v.len() > max || v.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')) {
        return Err(AppError::bad(format!("{what} tidak valid")));
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct SlotIn {
    filename: String,
    size: i64,
}

/// `POST /api/imports/files`: an upload slot and its presigned PUT URL.
pub async fn create(State(state): State<AppState>, Auth(p): Auth, Json(b): Json<SlotIn>) -> Result<Response> {
    auth::require(&p, Privilege::ContentCreate)?;
    let filename = b.filename.trim();
    if filename.is_empty() || filename.chars().count() > 255 || filename.chars().any(char::is_control) {
        return Err(AppError::bad("nama berkas harus 1-255 karakter"));
    }
    if allowed_extension(filename).is_none() {
        return Err(AppError::bad(format!("jenis berkas tidak didukung (yang didukung: {})", EXTENSIONS.join(", "))));
    }
    if b.size <= 0 || b.size as u64 > state.config.max_upload_bytes {
        return Err(AppError::bad(format!("ukuran berkas harus 1..{} byte", state.config.max_upload_bytes)));
    }
    let s = storage(&state)?;
    crate::routes::files::check_quota(&state, p.org_id, b.size).await?;
    let id = Uuid::new_v4();
    let key = format!("imports/{}/{}/{}", p.org_id, id, sanitize_filename(filename));
    sqlx::query("INSERT INTO file_imports (id, org_id, user_id, filename, size_bytes, storage_key) VALUES ($1,$2,$3,$4,$5,$6)")
        .bind(id)
        .bind(p.org_id)
        .bind(p.user_id)
        .bind(filename)
        .bind(b.size)
        .bind(&key)
        .execute(&state.db)
        .await?;
    let url = s.presign_put(&key, UPLOAD_CONTENT_TYPE);
    let mut res = Json(json!({
        "id": id,
        "upload_url": url,
        "method": "PUT",
        "headers": { "content-type": UPLOAD_CONTENT_TYPE },
        "expires_in": crate::storage::UPLOAD_URL_TTL.as_secs(),
    }))
    .into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

/// `GET /api/imports/files/{id}`
pub async fn get(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    Ok(Json(own(&state, &p, id).await?.json()))
}

#[derive(Deserialize)]
pub struct InspectIn {
    s_srs: Option<String>,
    layer: Option<String>,
}

/// `POST /api/imports/files/{id}/inspect`: lists the layers (one layer, with `layer`).
pub async fn inspect(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<InspectIn>,
) -> Result<Response> {
    let u = own(&state, &p, id).await?;
    if let Some(s) = &b.s_srs {
        check_arg("CRS", s, MAX_CRS_LEN)?;
    }
    if let Some(l) = &b.layer {
        check_arg("nama lapisan", l, 1024)?;
    }
    let size = uploaded_size(&state, &u).await?;
    queue(&state, id, "inspect", size).await?;
    let task = Task::Inspect { s_srs: b.s_srs, layer: b.layer };
    jobs::spawn(&state, Job { id, filename: u.filename, storage_key: u.storage_key, actor: p, meta, task });
    Ok(accepted())
}

#[derive(Deserialize)]
pub struct ImportIn {
    layer: String,
    s_srs: Option<String>,
    family: Option<Family>,
    geometry: GeometryMode,
    title: String,
    description: Option<String>,
    folder: Option<Uuid>,
    access: Option<String>,
}

/// The family to import: `None` for a table. X/Y columns give points; otherwise the requested
/// family, or the layer's only one.
fn choose_family(geometry: &GeometryMode, requested: Option<Family>, layer: &Value) -> Result<Option<Family>> {
    match geometry {
        GeometryMode::None => Ok(None),
        GeometryMode::Xy { .. } => match requested {
            None | Some(Family::Point) => Ok(Some(Family::Point)),
            Some(_) => Err(AppError::bad("kolom X/Y hanya menghasilkan titik (point)")),
        },
        GeometryMode::Native | GeometryMode::Wkt { .. } => {
            if requested.is_some() {
                return Ok(requested);
            }
            let present: Vec<Family> =
                Family::ALL.into_iter().filter(|f| layer["families"][f.as_str()].as_u64().unwrap_or(0) > 0).collect();
            match present[..] {
                [only] => Ok(Some(only)),
                _ => Err(AppError::bad("pilih jenis geometri: point, line atau polygon")),
            }
        }
    }
}

/// Checks the request against the inspected layer and turns it into a plan.
fn plan(b: ImportIn, inspect: Option<&Value>, access: Visibility) -> Result<ImportPlan> {
    let inspect = inspect.ok_or_else(|| AppError::bad("periksa berkas terlebih dahulu"))?;
    let layer = inspect["layers"]
        .as_array()
        .and_then(|ls| ls.iter().find(|l| l["name"].as_str() == Some(b.layer.as_str())))
        .ok_or_else(|| AppError::bad(format!("lapisan '{}' tidak ditemukan", b.layer)))?;
    let tabular = !layer["geometry_columns"].is_null();
    match &b.geometry {
        GeometryMode::Native if tabular => return Err(AppError::bad("pilih kolom geometri (X/Y atau WKT) untuk CSV atau XLSX")),
        GeometryMode::Xy { .. } | GeometryMode::Wkt { .. } if !tabular => {
            return Err(AppError::bad("kolom geometri hanya untuk CSV atau XLSX; lapisan ini sudah memiliki geometri"))
        }
        GeometryMode::Xy { x, y } => {
            check_arg("kolom X", x, 255)?;
            check_arg("kolom Y", y, 255)?;
        }
        GeometryMode::Wkt { column } => check_arg("kolom WKT", column, 255)?,
        _ => {}
    }
    let family = choose_family(&b.geometry, b.family, layer)?;
    let s_srs = b.s_srs.filter(|s| !s.trim().is_empty());
    if let Some(s) = &s_srs {
        check_arg("CRS", s, MAX_CRS_LEN)?;
    }
    if family.is_some() && s_srs.is_none() && layer["crs"].is_null() {
        return Err(AppError::bad("CRS tidak diketahui; pilih CRS"));
    }
    let fields = layer["fields"]
        .as_array()
        .map(|fs| {
            fs.iter()
                .filter_map(|f| {
                    Some(SourceField { name: f["name"].as_str()?.to_string(), data_type: f["type"].as_str().unwrap_or("text").to_string() })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(ImportPlan {
        layer: b.layer,
        s_srs,
        family,
        geometry: b.geometry,
        title: b.title.trim().to_string(),
        description: b.description.unwrap_or_default(),
        folder: b.folder,
        access: access.as_str().to_string(),
        fields,
    })
}

/// `POST /api/imports/files/{id}/import`: creates a new dataset from one layer.
pub async fn import(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<ImportIn>,
) -> Result<Response> {
    let u = own(&state, &p, id).await?;
    // The same checks as `assets::create`.
    let title = b.title.trim();
    if title.is_empty() || title.chars().count() > 200 {
        return Err(AppError::bad("title must be 1-200 characters"));
    }
    if b.description.as_ref().is_some_and(|d| d.len() > 10_000) {
        return Err(AppError::bad("description too long (max 10000)"));
    }
    let access: Visibility = b.access.as_deref().unwrap_or("private").parse().map_err(|_| AppError::bad("invalid access"))?;
    if !may_set_visibility(&p, access) {
        return Err(AppError::Forbidden("not allowed to share at this level"));
    }
    if let Some(f) = b.folder {
        crate::routes::folders::owned_folder(&state, p.user_id, f).await?;
    }
    let plan = plan(b, u.inspect.as_ref(), access)?;
    let size = uploaded_size(&state, &u).await?;
    queue(&state, id, "import", size).await?;
    let details = json!({ "filename": u.filename, "layer": plan.layer });
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("import.file.started").target("file_import", id, Some(&u.filename)).details(details),
    )
    .await;
    jobs::spawn(&state, Job { id, filename: u.filename, storage_key: u.storage_key, actor: p, meta, task: Task::Import(plan) });
    Ok(accepted())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer() -> Value {
        json!({ "name": "places", "families": { "point": 2, "line": 1, "polygon": 0, "collection": 0, "none": 0 },
                "fields": [{ "name": "Name", "type": "text" }], "crs": { "epsg": 4326 }, "geometry_columns": null })
    }

    fn body(v: Value) -> ImportIn {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn family_comes_from_the_request_or_the_only_one_present() {
        let l = layer();
        assert_eq!(choose_family(&GeometryMode::Native, Some(Family::Line), &l).unwrap(), Some(Family::Line));
        assert!(choose_family(&GeometryMode::Native, None, &l).is_err(), "two families: the user must pick");
        let only_lines = json!({ "families": { "point": 0, "line": 3, "polygon": 0 } });
        assert_eq!(choose_family(&GeometryMode::Native, None, &only_lines).unwrap(), Some(Family::Line));
        let xy = GeometryMode::Xy { x: "lon".into(), y: "lat".into() };
        assert_eq!(choose_family(&xy, None, &l).unwrap(), Some(Family::Point));
        assert!(choose_family(&xy, Some(Family::Polygon), &l).is_err());
        assert_eq!(choose_family(&GeometryMode::None, Some(Family::Line), &l).unwrap(), None);
    }

    #[test]
    fn import_needs_an_inspected_layer() {
        let b = || body(json!({ "layer": "places", "geometry": { "mode": "native" }, "family": "point", "title": " Tempat " }));
        assert!(plan(b(), None, Visibility::Private).is_err(), "not inspected yet");
        let inspect = json!({ "layers": [layer()] });
        let p = plan(b(), Some(&inspect), Visibility::Org).unwrap();
        assert_eq!(p.title, "Tempat");
        assert_eq!(p.access, "org");
        assert_eq!(p.family, Some(Family::Point));
        assert_eq!(p.fields, [SourceField { name: "Name".into(), data_type: "text".into() }]);
        let other = body(json!({ "layer": "nope", "geometry": { "mode": "native" }, "family": "point", "title": "x" }));
        assert!(plan(other, Some(&inspect), Visibility::Private).is_err());
    }

    #[test]
    fn geometry_columns_only_for_tabular_layers() {
        let inspect = json!({ "layers": [layer()] });
        let xy = body(json!({ "layer": "places", "geometry": { "mode": "xy", "x": "lon", "y": "lat" }, "title": "x" }));
        assert!(plan(xy, Some(&inspect), Visibility::Private).is_err());
        let mut csv = layer();
        csv["geometry_columns"] = json!({ "x": "lon", "y": "lat" });
        let inspect = json!({ "layers": [csv] });
        let native = body(json!({ "layer": "places", "geometry": { "mode": "native" }, "family": "point", "title": "x" }));
        assert!(plan(native, Some(&inspect), Visibility::Private).is_err());
        let table = body(json!({ "layer": "places", "geometry": { "mode": "none" }, "title": "x" }));
        assert_eq!(plan(table, Some(&inspect), Visibility::Private).unwrap().family, None);
    }

    #[test]
    fn an_unknown_crs_must_be_given() {
        let mut dxf = layer();
        dxf["crs"] = Value::Null;
        let inspect = json!({ "layers": [dxf] });
        let b = |s_srs: Value| {
            body(json!({ "layer": "places", "geometry": { "mode": "native" }, "family": "line", "title": "x", "s_srs": s_srs }))
        };
        assert!(plan(b(Value::Null), Some(&inspect), Visibility::Private).is_err());
        assert!(plan(b(json!("  ")), Some(&inspect), Visibility::Private).is_err());
        assert_eq!(plan(b(json!("EPSG:32748")), Some(&inspect), Visibility::Private).unwrap().s_srs.as_deref(), Some("EPSG:32748"));
        // A table needs no CRS.
        let table = body(json!({ "layer": "places", "geometry": { "mode": "none" }, "title": "x" }));
        assert!(plan(table, Some(&inspect), Visibility::Private).is_ok());
    }

    #[test]
    fn option_text_is_checked() {
        assert!(check_arg("CRS", "EPSG:4326", 100).is_ok());
        assert!(check_arg("CRS", "PROJCRS[\"x\",\n  BASE]", 100).is_ok());
        assert!(check_arg("CRS", " ", 100).is_err());
        assert!(check_arg("kolom", "a\0b", 100).is_err());
        assert!(check_arg("kolom", &"x".repeat(101), 100).is_err());
    }
}
