//! Hosted rasters: an uploaded GeoTIFF becomes a Cloud Optimized GeoTIFF in EPSG:3857 that the
//! map reads straight from storage with range requests.
//!
//! The upload is the asset file flow (`/upload`, `/upload/complete`). `POST /raster` then runs
//! `geohub-ingest raster` on it in the background, under the shared ingest permits, and replaces
//! the stored object with the COG. `config.raster` records the outcome. Reads go through the API
//! (`GET /raster/cog`), which checks the asset's access on every request and forwards the range.

use std::time::Duration;

use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::Response,
    Json,
};
use geohub_policy::Permission;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{Auth, MaybeAuth, ReqMeta};
use crate::datasource::sync;
use crate::error::{AppError, Result};
use crate::fileimport::{jobs, runner, Workdir};
use crate::state::AppState;

/// A `processing` state older than this is a crashed run; `POST /raster` may start over.
const STALE_AFTER_SECS: i64 = 3600;

#[derive(Deserialize)]
pub struct ProcessReq {
    /// The CRS of an upload that declares none (EPSG:32748, WKT...).
    s_srs: Option<String>,
}

/// Starts converting the asset's uploaded file to a COG.
pub async fn process(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<ProcessReq>,
) -> Result<(StatusCode, Json<Value>)> {
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Edit).await?;
    if head.asset_type != "raster" {
        return Err(AppError::bad("only a raster asset can be processed"));
    }
    let key = head.storage_key.clone().ok_or_else(|| AppError::bad("unggah berkas raster dulu"))?;
    let s_srs = b.s_srs.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
    if s_srs.as_ref().is_some_and(|s| s.len() > 4000) {
        return Err(AppError::bad("CRS sumber terlalu panjang"));
    }
    // One run at a time: only an idle or stale asset moves to `processing`.
    let started = sqlx::query(
        "UPDATE assets SET config = jsonb_set(config - 'raster', '{raster}', jsonb_build_object('status', 'processing', 'started_at', now()))
          WHERE id = $1 AND (config #>> '{raster,status}' IS DISTINCT FROM 'processing'
                             OR (config #>> '{raster,started_at}')::timestamptz < now() - make_interval(secs => $2))",
    )
    .bind(id)
    .bind(STALE_AFTER_SECS as f64)
    .execute(&state.db)
    .await?
    .rows_affected();
    if started == 0 {
        return Err(AppError::Conflict("raster sedang diproses".into()));
    }
    let title = head.title.clone();
    let org_id = head.org_id;
    tokio::spawn(async move {
        let res = run(&state, id, org_id, &key, s_srs.as_deref()).await;
        finish(&state, &p, &meta, id, &title, res).await;
    });
    Ok((StatusCode::ACCEPTED, Json(json!({ "status": "processing" }))))
}

async fn run(state: &AppState, id: Uuid, org_id: Uuid, key: &str, s_srs: Option<&str>) -> Result<Value> {
    let _permit = state.ingest_permits.clone().acquire_owned().await.map_err(AppError::internal)?;
    let timeout = Duration::from_secs(state.config.import_timeout_secs);
    // The child has its own timeout; this also bounds the download, the upload and the database work.
    tokio::time::timeout(timeout.saturating_mul(2) + Duration::from_secs(60), execute(state, id, org_id, key, s_srs, timeout))
        .await
        .unwrap_or_else(|_| Err(AppError::bad("pemrosesan raster melebihi batas waktu")))
}

async fn execute(state: &AppState, id: Uuid, org_id: Uuid, key: &str, s_srs: Option<&str>, timeout: Duration) -> Result<Value> {
    let s = state.storage.as_ref().ok_or(AppError::Unavailable("object storage is not configured"))?;
    let work = Workdir::new(&state.config, Uuid::new_v4())?;
    let (input, output) = (work.dir.join("upload.tif"), work.dir.join("cog.tif"));
    jobs::download(state, key, &input).await?;

    let mut args: Vec<String> = vec!["raster".into(), input.to_string_lossy().into_owned(), output.to_string_lossy().into_owned()];
    if let Some(s) = s_srs {
        args.extend(["--s-srs".into(), s.to_owned()]);
    }
    let report = runner::run_json(&state.config, &args, timeout).await?;
    let bounds: Vec<f64> = report
        .get("bounds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_f64).collect())
        .filter(|b: &Vec<f64>| b.len() == 4)
        .ok_or_else(|| AppError::internal("geohub-ingest raster printed no bounds"))?;

    let cog_key = format!("org/{org_id}/assets/{id}/{}.tif", Uuid::new_v4());
    let size = s.put_file(&state.http, &cog_key, &output, "image/tiff").await? as i64;

    let mut tx = state.db.begin().await?;
    let old: (Option<String>, i64) =
        sqlx::query_as("SELECT storage_key, size_bytes FROM assets WHERE id = $1 FOR UPDATE").bind(id).fetch_one(&mut *tx).await?;
    if old.0.as_deref() != Some(key) {
        // The file was replaced or the asset deleted while we worked: drop our result.
        drop(tx);
        s.delete(&state.http, &cog_key).await.ok();
        return Err(AppError::Conflict("berkas diganti saat diproses; proses ulang".into()));
    }
    let mut info = report.clone();
    info["status"] = json!("ready");
    sqlx::query(
        "UPDATE assets SET storage_key = $2, size_bytes = $3, content_type = 'image/tiff',
                extent = ST_MakeEnvelope($4, $5, $6, $7, 4326),
                config = jsonb_set(config, '{raster}', $8::jsonb)
          WHERE id = $1",
    )
    .bind(id)
    .bind(&cog_key)
    .bind(size)
    .bind(bounds[0])
    .bind(bounds[1])
    .bind(bounds[2])
    .bind(bounds[3])
    .bind(&info)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE organizations SET storage_used_bytes = GREATEST(storage_used_bytes + $2 - $3, 0) WHERE id = $1")
        .bind(org_id)
        .bind(size)
        .bind(old.1)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    s.delete(&state.http, key).await.ok();
    Ok(report)
}

async fn finish(state: &AppState, p: &geohub_policy::Principal, meta: &ReqMeta, id: Uuid, title: &str, res: Result<Value>) {
    let (event, saved) = match res {
        Ok(report) => (
            Event::new("raster.processed")
                .target("asset", id, Some(title))
                .details(json!({ "width": report["width"], "height": report["height"] })),
            Ok(()),
        ),
        Err(e) => {
            let message = sync::run_message(&e);
            let saved = sqlx::query(
                "UPDATE assets SET config = jsonb_set(config - 'raster', '{raster}', jsonb_build_object('status', 'error', 'message', $2::text))
                  WHERE id = $1 AND config #>> '{raster,status}' = 'processing'",
            )
            .bind(id)
            .bind(&message)
            .execute(&state.db)
            .await
            .map(|_| ());
            (Event::new("raster.error").target("asset", id, Some(title)).details(json!({ "message": message })), saved)
        }
    };
    if let Err(e) = saved {
        tracing::error!(error = %e, %id, "cannot record the end of a raster run");
    }
    audit::record(state, Some(p), Some(meta), event).await;
}

/// The COG's bytes, range requests included. Access is checked on every request.
pub async fn cog(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Response> {
    let s = state.storage.as_ref().ok_or(AppError::Unavailable("object storage is not configured"))?;
    let (head, _) = acl::asset_with_permission(&state, p.as_ref(), id).await?;
    let ready: (bool,) = sqlx::query_as("SELECT COALESCE(config #>> '{raster,status}' = 'ready', false) FROM assets WHERE id = $1")
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    let key = head.storage_key.filter(|_| head.asset_type == "raster" && ready.0).ok_or(AppError::NotFound)?;

    let mut req = state.http.get(s.presign_get_internal(&key));
    if let Some(range) = headers.get(header::RANGE) {
        req = req.header(header::RANGE, range);
    }
    let up = req.send().await.map_err(|e| AppError::BadGateway(format!("storage: {e}")))?;
    if !matches!(up.status(), reqwest::StatusCode::OK | reqwest::StatusCode::PARTIAL_CONTENT | reqwest::StatusCode::RANGE_NOT_SATISFIABLE) {
        return Err(AppError::BadGateway(format!("storage GET {}", up.status())));
    }
    let mut res = Response::builder().status(up.status().as_u16());
    for name in [header::CONTENT_LENGTH, header::CONTENT_RANGE, header::ETAG] {
        if let Some(v) = up.headers().get(&name) {
            res = res.header(name, v.clone());
        }
    }
    res.header(header::CONTENT_TYPE, "image/tiff")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "private, max-age=60")
        .header(HeaderName::from_static("x-content-type-options"), HeaderValue::from_static("nosniff"))
        .body(Body::from_stream(up.bytes_stream()))
        .map_err(AppError::internal)
}
