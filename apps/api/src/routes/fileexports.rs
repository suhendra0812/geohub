//! File export: a dataset written to a file in the background, then downloaded by the user who
//! asked for it. Only that user sees the export (anyone else gets 404), and a download is
//! refused once they can no longer read the dataset or its access rules changed.

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use geohub_policy::Principal;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::fileexport::jobs::{self, Job, MAX_ACTIVE};
use crate::fileexport::Format;
use crate::state::AppState;

/// An error status with the shape of [`AppError`]'s responses, for the codes it has no variant for.
fn status(code: StatusCode, name: &str, message: &str) -> Response {
    (code, Json(json!({ "error": { "code": name, "message": message } }))).into_response()
}

fn gone() -> Response {
    status(StatusCode::GONE, "gone", "kebijakan berubah; ekspor ulang")
}

/// `EPSG:<n>`, or `None` when it is not one.
fn parse_crs(crs: &str) -> Option<String> {
    let code = crs.trim().strip_prefix("EPSG:").or_else(|| crs.trim().strip_prefix("epsg:"))?;
    (!code.is_empty() && code.len() <= 6 && code.bytes().all(|b| b.is_ascii_digit())).then(|| format!("EPSG:{code}"))
}

#[derive(Deserialize)]
pub struct ExportIn {
    format: String,
    crs: Option<String>,
}

/// `POST /api/assets/{id}/exports`
pub async fn create(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<ExportIn>,
) -> Result<Response> {
    let format: Format = b.format.parse().map_err(|_| AppError::bad("format tidak didukung (shp, gpkg, kml, csv, xlsx, dxf)"))?;
    let crs = match (format, b.crs.as_deref()) {
        (Format::Kml, _) | (_, None) => "EPSG:4326".to_string(),
        (_, Some(c)) => parse_crs(c).ok_or_else(|| AppError::bad("CRS harus berbentuk EPSG:<kode>"))?,
    };
    let (head, access) = match acl::dataset_access(&state, Some(&p), id).await {
        Err(AppError::Forbidden(_)) => return Err(AppError::NotFound),
        other => other?,
    };
    if !access.can_read() {
        return Err(AppError::NotFound);
    }
    if state.storage.is_none() {
        return Err(AppError::Unavailable("object storage is not configured"));
    }
    if matches!(format, Format::Shp | Format::Dxf) {
        let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
        if config["kind"] == "table" || config["geometry_type"] == "none" {
            return Err(AppError::bad("dataset tabel tidak dapat diekspor ke Shapefile atau DXF; gunakan CSV, Excel atau GeoPackage"));
        }
    }
    let fp = jobs::fingerprint(&state.db, id).await?;
    // The active-export limit is checked in the same statement as the insert.
    let export_id: Option<(Uuid,)> = sqlx::query_as(
        "INSERT INTO file_exports (org_id, user_id, asset_id, format, crs, fingerprint)
         SELECT $1, $2, $3, $4, $5, $6
          WHERE (SELECT count(*) FROM file_exports WHERE user_id = $2 AND status IN ('queued', 'running')) < $7
         RETURNING id",
    )
    .bind(p.org_id)
    .bind(p.user_id)
    .bind(id)
    .bind(format.as_str())
    .bind(&crs)
    .bind(&fp)
    .bind(MAX_ACTIVE)
    .fetch_optional(&state.db)
    .await?;
    let Some((export_id,)) = export_id else {
        return Ok(status(StatusCode::TOO_MANY_REQUESTS, "rate_limited", "tunggu ekspor sebelumnya selesai"));
    };
    let ev = Event::new("export.file.requested")
        .target("asset", id, Some(&head.title))
        .details(json!({ "format": format.as_str(), "crs": crs }));
    audit::record(&state, Some(&p), Some(&meta), ev).await;
    jobs::spawn(&state, Job { id: export_id, asset_id: id, format, crs, actor: p, meta });
    Ok((StatusCode::ACCEPTED, Json(json!({ "id": export_id }))).into_response())
}

#[derive(sqlx::FromRow)]
struct Export {
    id: Uuid,
    asset_id: Uuid,
    format: String,
    crs: String,
    status: String,
    message: Option<String>,
    progress_done: i64,
    progress_total: Option<i64>,
    feature_count: Option<i64>,
    warnings: Value,
    fingerprint: String,
    storage_key: Option<String>,
    filename: Option<String>,
    size_bytes: Option<i64>,
    created_at: chrono::DateTime<chrono::Utc>,
    finished_at: Option<chrono::DateTime<chrono::Utc>>,
}

/// The caller's own export (404 otherwise, and once it expired), after failing its job if its
/// heartbeat stopped.
async fn own(state: &AppState, p: &Principal, id: Uuid) -> Result<Export> {
    jobs::reclaim_stale(&state.db, Some(id)).await?;
    sqlx::query_as(
        "SELECT id, asset_id, format, crs, status, message, progress_done, progress_total, feature_count, warnings,
                fingerprint, storage_key, filename, size_bytes, created_at, finished_at
           FROM file_exports WHERE id = $1 AND user_id = $2 AND created_at >= now() - interval '24 hours'",
    )
    .bind(id)
    .bind(p.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)
}

/// `GET /api/exports/{id}`
pub async fn get(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let e = own(&state, &p, id).await?;
    Ok(Json(json!({
        "id": e.id,
        "asset_id": e.asset_id,
        "format": e.format,
        "crs": e.crs,
        "status": e.status,
        "message": e.message,
        "progress_done": e.progress_done,
        "progress_total": e.progress_total,
        "feature_count": e.feature_count,
        "warnings": e.warnings,
        "filename": e.filename,
        "size_bytes": e.size_bytes,
        "created_at": e.created_at,
        "finished_at": e.finished_at,
    })))
}

/// `GET /api/exports/{id}/download`: a redirect to the file.
pub async fn download(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Response> {
    let e = own(&state, &p, id).await?;
    let (Some(key), Some(filename)) = (e.storage_key.as_deref().filter(|_| e.status == "ok"), e.filename.as_deref()) else {
        return Err(AppError::Conflict("ekspor belum selesai".into()));
    };
    let readable = match acl::dataset_access(&state, Some(&p), e.asset_id).await {
        Ok((_, access)) => access.can_read(),
        Err(AppError::NotFound | AppError::Forbidden(_)) => false,
        Err(other) => return Err(other),
    };
    if !readable || jobs::fingerprint(&state.db, e.asset_id).await? != e.fingerprint {
        return Ok(gone());
    }
    let s = state.storage.as_ref().ok_or(AppError::Unavailable("object storage is not configured"))?;
    let details = json!({ "format": e.format, "crs": e.crs, "count": e.feature_count, "export_id": e.id });
    audit::record(&state, Some(&p), Some(&meta), Event::new("export.file.downloaded").target("asset", e.asset_id, None).details(details))
        .await;
    let url = s.presign_get(key, Some(filename));
    Ok((StatusCode::FOUND, [(header::LOCATION, url.as_str()), (header::CACHE_CONTROL, "no-store")]).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crs_must_be_an_epsg_code() {
        assert_eq!(parse_crs("EPSG:32748").as_deref(), Some("EPSG:32748"));
        assert_eq!(parse_crs(" epsg:4326 ").as_deref(), Some("EPSG:4326"));
        for bad in ["EPSG:", "EPSG:12a", "4326", "EPSG:1234567", "+proj=utm"] {
            assert_eq!(parse_crs(bad), None, "{bad}");
        }
    }
}
