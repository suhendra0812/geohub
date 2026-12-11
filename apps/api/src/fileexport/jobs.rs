//! Export jobs: a dataset streamed from one database snapshot into `geohub-ingest write`, then
//! uploaded to storage for the requester to download.
//!
//! A job shares the import permits, timeout and child sandbox. It keeps a heartbeat (and its
//! progress) on its `file_exports` row while queued or running; a row whose heartbeat stops (the
//! API died) is failed by [`reclaim_stale`]. Scratch files live in a work directory under
//! `GEOHUB_EXPORT_TMP` that is removed whatever the outcome; nothing is uploaded unless the
//! file was written in full.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use geohub_policy::Principal;
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::task::JoinHandle;
use uuid::Uuid;

use super::{source, Format};
use crate::acl;
use crate::audit::{self, Event};
use crate::auth::ReqMeta;
use crate::datasource::sync;
use crate::error::{AppError, Result};
use crate::fileimport::jobs::INTERRUPTED;
use crate::fileimport::{runner, sanitize_filename, Workdir};
use crate::state::AppState;

/// Most exports one user may have queued or running at once.
pub const MAX_ACTIVE: i64 = 3;
/// A rough upper bound of the bytes one feature takes in a file, for the free-space check; a
/// full disk mid-write still fails the job cleanly.
const BYTES_PER_FEATURE: u64 = 1024;

/// A queued export: the row is already `queued`.
pub struct Job {
    pub id: Uuid,
    pub asset_id: Uuid,
    pub format: Format,
    pub crs: String,
    pub actor: Principal,
    pub meta: ReqMeta,
}

struct Outcome {
    title: String,
    count: u64,
    warnings: Vec<String>,
    key: String,
    filename: String,
    size: u64,
}

/// The access fingerprint of a dataset: its policies and its schema. A download is refused
/// once it changed, since the file may hold rows or fields the user can no longer read.
pub async fn fingerprint<'e>(db: impl sqlx::PgExecutor<'e>, asset_id: Uuid) -> Result<String> {
    let (fp,): (String,) = sqlx::query_as(
        "SELECT md5(COALESCE((SELECT string_agg(p.id::text || ':' || p.rule::text, ',' ORDER BY p.id)
                                FROM asset_policies p WHERE p.asset_id = $1), ''))
                || '|' || md5(COALESCE((SELECT (config -> 'schema')::text FROM assets WHERE id = $1), ''))",
    )
    .bind(asset_id)
    .fetch_one(db)
    .await?;
    Ok(fp)
}

/// Runs `job` in the background.
pub fn spawn(state: &AppState, job: Job) {
    let state = state.clone();
    tokio::spawn(async move {
        let progress = Arc::new(AtomicU64::new(0));
        let beat = heartbeat(&state, job.id, progress.clone());
        let res = run(&state, &job, &progress).await;
        beat.abort();
        finish(&state, &job, res).await;
    });
}

/// Renews the row's heartbeat, and its progress, while its job is queued or running.
fn heartbeat(state: &AppState, id: Uuid, progress: Arc<AtomicU64>) -> JoinHandle<()> {
    let db = state.db.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(sync::HEARTBEAT).await;
            sqlx::query(
                "UPDATE file_exports SET heartbeat_at = now(), progress_done = $2 WHERE id = $1 AND status IN ('queued', 'running')",
            )
            .bind(id)
            .bind(progress.load(Ordering::Relaxed) as i64)
            .execute(&db)
            .await
            .ok();
        }
    })
}

/// Fails queued or running exports whose heartbeat stopped (all of them, or only `id`'s).
pub async fn reclaim_stale(db: &PgPool, id: Option<Uuid>) -> Result<u64> {
    let n = sqlx::query(
        "UPDATE file_exports SET status = 'error', message = $1, finished_at = now()
          WHERE status IN ('queued', 'running') AND heartbeat_at < now() - $2::interval AND ($3::uuid IS NULL OR id = $3)",
    )
    .bind(INTERRUPTED)
    .bind(sync::STALE_AFTER)
    .bind(id)
    .execute(db)
    .await?
    .rows_affected();
    if n > 0 {
        tracing::warn!(jobs = n, "file export interrupted (no heartbeat)");
    }
    Ok(n)
}

/// Hourly: fails stale exports, then removes finished ones older than 24 hours and their files.
pub async fn housekeeping(state: &AppState) -> Result<()> {
    reclaim_stale(&state.db, None).await?;
    let old: Vec<(Option<String>,)> = sqlx::query_as(
        "DELETE FROM file_exports WHERE created_at < now() - interval '24 hours' AND status NOT IN ('queued', 'running')
         RETURNING storage_key",
    )
    .fetch_all(&state.db)
    .await?;
    if let Some(s) = &state.storage {
        for key in old.into_iter().filter_map(|(k,)| k) {
            if let Err(e) = s.delete(&state.http, &key).await {
                tracing::warn!(error = %e, "cannot delete an expired file export");
            }
        }
    }
    Ok(())
}

/// Waits for a permit, marks the row running and runs the job. `Ok(None)` when the row left
/// `queued` meanwhile (reclaimed or removed).
async fn run(state: &AppState, job: &Job, progress: &AtomicU64) -> Result<Option<Outcome>> {
    let _permit = state.ingest_permits.clone().acquire_owned().await.map_err(AppError::internal)?;
    let started = sqlx::query("UPDATE file_exports SET status = 'running', heartbeat_at = now() WHERE id = $1 AND status = 'queued'")
        .bind(job.id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if started == 0 {
        return Ok(None);
    }
    // The child has its own timeout; this also bounds the database reads and the upload.
    let limit = Duration::from_secs(state.config.import_timeout_secs.saturating_mul(2) + 60);
    match tokio::time::timeout(limit, execute(state, job, progress)).await {
        Ok(res) => res.map(Some),
        Err(_) => Err(AppError::bad("pemrosesan berkas melebihi batas waktu")),
    }
}

async fn finish(state: &AppState, job: &Job, res: Result<Option<Outcome>>) {
    let details = |extra: Value| {
        let mut d = json!({ "format": job.format.as_str(), "crs": job.crs });
        if let (Some(d), Some(e)) = (d.as_object_mut(), extra.as_object()) {
            d.extend(e.clone());
        }
        d
    };
    let saved = match res {
        Ok(None) => return,
        Ok(Some(o)) => {
            let ev =
                Event::new("export.file.ok").target("asset", job.asset_id, Some(&o.title)).details(details(json!({ "count": o.count })));
            audit::record(state, Some(&job.actor), Some(&job.meta), ev).await;
            sqlx::query(
                "UPDATE file_exports SET status = 'ok', message = NULL, feature_count = $2, progress_done = $2, warnings = $3,
                        storage_key = $4, filename = $5, size_bytes = $6, finished_at = now()
                  WHERE id = $1 AND status = 'running'",
            )
            .bind(job.id)
            .bind(o.count as i64)
            .bind(json!(o.warnings))
            .bind(&o.key)
            .bind(&o.filename)
            .bind(o.size as i64)
            .execute(&state.db)
            .await
        }
        Err(e) => {
            let message = sync::run_message(&e);
            let ev = Event::new("export.file.error").target("asset", job.asset_id, None).details(details(json!({ "message": message })));
            audit::record(state, Some(&job.actor), Some(&job.meta), ev).await;
            sqlx::query("UPDATE file_exports SET status = 'error', message = $2, finished_at = now() WHERE id = $1 AND status = 'running'")
                .bind(job.id)
                .bind(&message)
                .execute(&state.db)
                .await
        }
    };
    if let Err(e) = saved {
        tracing::error!(error = %e, id = %job.id, "cannot record the end of a file export job");
    }
}

/// The MIME type of a downloaded file.
fn content_type(format: Format) -> &'static str {
    match format {
        Format::Shp => "application/zip",
        Format::Gpkg => "application/geopackage+sqlite3",
        Format::Kml => "application/vnd.google-earth.kml+xml",
        Format::Csv => "text/csv; charset=utf-8",
        Format::Xlsx => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Format::Dxf => "image/vnd.dxf",
    }
}

async fn execute(state: &AppState, job: &Job, progress: &AtomicU64) -> Result<Outcome> {
    let storage = state.storage.as_ref().ok_or(AppError::Unavailable("object storage is not configured"))?;
    let (head, access) = acl::dataset_access(state, Some(&job.actor), job.asset_id).await?;
    if !access.can_read() {
        return Err(AppError::NotFound);
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY").execute(&mut *tx).await?;
    // The download check compares against what this snapshot saw.
    let fp = fingerprint(&mut *tx, job.asset_id).await?;
    let schema = source::profile(&mut tx, &head, &access, &job.actor, job.format).await?;
    let total = schema.profile["count"].as_u64().unwrap_or(0);
    sqlx::query("UPDATE file_exports SET fingerprint = $2, progress_total = $3 WHERE id = $1")
        .bind(job.id)
        .bind(&fp)
        .bind(total as i64)
        .execute(&state.db)
        .await?;

    let work = Workdir::new_in(&state.config.export_tmp, job.id)?;
    let dir = std::path::absolute(&work.dir).map_err(AppError::internal)?;
    check_free_space(&dir, total.saturating_mul(BYTES_PER_FEATURE))?;
    // With a dummy extension, so a dot in the title is not taken for one.
    let base = sanitize_filename(&format!("{}.x", head.title)).trim_end_matches(".x").to_string();
    let written_ext = if job.format == Format::Shp { "shp" } else { job.format.extension() };
    let out = dir.join(format!("{base}.{written_ext}"));
    let mut args = vec![
        "write".to_string(),
        format!("--format={}", job.format.as_str()),
        format!("--out={}", out.display()),
        format!("--layer-name={}", head.title),
    ];
    if job.format != Format::Kml {
        args.push(format!("--t-srs={}", job.crs));
    }
    let timeout = Duration::from_secs(state.config.import_timeout_secs);
    let (asset_id, actor) = (job.asset_id, &job.actor);
    let (access, schema_ref, tx_ref) = (&access, &schema, &mut tx);
    let summary = runner::run_with_input(&state.config, &args, timeout, &dir, move |stdin| async move {
        source::stream(tx_ref, asset_id, access, actor, schema_ref, stdin, |n| progress.store(n, Ordering::Relaxed)).await.map(|_| ())
    })
    .await?;
    tx.rollback().await.ok();

    let count = summary["written"].as_u64().unwrap_or(0);
    let mut warnings = schema.warnings.clone();
    warnings.extend(summary["warnings"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string));
    let (file, filename) = if job.format == Format::Shp {
        let files: Vec<PathBuf> =
            summary["files"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|f| dir.join(f)).collect();
        let zip = dir.join(format!("{base}.zip"));
        let into = zip.clone();
        tokio::task::spawn_blocking(move || zip_files(&files, &into)).await.map_err(AppError::internal)??;
        (zip, format!("{base}.zip"))
    } else {
        (out, format!("{base}.{written_ext}"))
    };
    let key = format!("exports/{}/{}/{}", head.org_id, job.id, filename);
    let size = storage.put_file(&state.http, &key, &file, content_type(job.format)).await?;
    Ok(Outcome { title: head.title, count, warnings, key, filename, size })
}

/// Zips `files` (flat, by file name) into `into`. A listed file that is missing is an error.
fn zip_files(files: &[PathBuf], into: &Path) -> Result<()> {
    use std::io::Write;
    let fail = |e: &dyn std::fmt::Display| AppError::internal(format!("zip {}: {e}", into.display()));
    let out = std::fs::File::create(into).map_err(|e| fail(&e))?;
    let mut w = zip::ZipWriter::new(std::io::BufWriter::new(out));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
    for f in files {
        let name = f.file_name().and_then(|n| n.to_str()).ok_or_else(|| fail(&"a file without a name"))?;
        w.start_file(name, opts).map_err(|e| fail(&e))?;
        let mut src = std::fs::File::open(f).map_err(|e| fail(&format!("{}: {e}", f.display())))?;
        std::io::copy(&mut src, &mut w).map_err(|e| fail(&e))?;
    }
    w.finish().map_err(|e| fail(&e))?.flush().map_err(|e| fail(&e))?;
    Ok(())
}

/// Refuses an export the scratch volume clearly cannot hold.
#[cfg(target_os = "linux")]
fn check_free_space(dir: &Path, needed: u64) -> Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(dir.as_os_str().as_bytes()).map_err(AppError::internal)?;
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `path` is NUL-terminated and `st` is a valid out-pointer.
    if unsafe { libc::statvfs(path.as_ptr(), &mut st) } != 0 {
        return Err(AppError::internal(format!("statvfs {}: {}", dir.display(), std::io::Error::last_os_error())));
    }
    let free = (st.f_bavail as u64).saturating_mul(st.f_frsize as u64);
    if free < needed {
        return Err(AppError::bad("ruang sementara tidak cukup"));
    }
    Ok(())
}

/// Free-space checks are Linux-only (production and CI).
#[cfg(not(target_os = "linux"))]
fn check_free_space(_dir: &Path, _needed: u64) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zip_files_holds_every_file_by_name() {
        let dir = std::env::temp_dir().join(format!("geohub-export-zip-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let files: Vec<PathBuf> = ["a.shp", "a.dbf", "fields.txt"].iter().map(|n| dir.join(n)).collect();
        for f in &files {
            std::fs::write(f, b"x").unwrap();
        }
        let into = dir.join("a.zip");
        zip_files(&files, &into).unwrap();
        let archive = zip::ZipArchive::new(std::fs::File::open(&into).unwrap()).unwrap();
        let mut names: Vec<String> = archive.file_names().map(|n| n.unwrap().into_owned()).collect();
        names.sort();
        assert_eq!(names, ["a.dbf", "a.shp", "fields.txt"]);
        assert!(zip_files(&[dir.join("missing.shx")], &dir.join("b.zip")).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
