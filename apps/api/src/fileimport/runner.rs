//! Runs the `geohub-ingest` child process.
//!
//! The child gets an empty environment, the ingest temp root as its working directory, and on
//! Linux an address-space and CPU-time limit. It is killed when the run times out, when the
//! caller's callback fails, or when the future is dropped. Exit code `2` is a user error whose
//! stderr line `{"id", "en"}` becomes `AppError::BadRequest`; any other failure is internal.

use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader, Take};
use tokio::process::{Child, ChildStdout, Command};
use tokio::task::JoinHandle;

use crate::config::Config;
use crate::error::AppError;

/// More stdout than this is an internal error.
const STDOUT_CAP: u64 = 4 << 30;
/// Stderr kept for the error message and the log; the rest is drained and dropped.
const STDERR_KEEP: u64 = 64 * 1024;
/// The user-facing message of a run that exceeds its timeout.
const TIMED_OUT: &str = "pemrosesan berkas melebihi batas waktu";
/// The user-facing message of an exit-2 failure whose stderr cannot be parsed.
const USER_ERROR_FALLBACK: &str = "berkas tidak dapat diproses";
/// The exit code of a user error.
const USER_ERROR: i32 = 2;

/// Runs `geohub-ingest <args>` and parses its stdout as one JSON document (`inspect`).
pub async fn run_json(cfg: &Config, args: &[String], timeout: Duration) -> Result<Value, AppError> {
    let mut run = Run::spawn(cfg, args, timeout)?;
    let work = async move {
        let mut out = Vec::new();
        run.stdout.read_to_end(&mut out).await.map_err(|e| AppError::internal(format!("geohub-ingest stdout: {e}")))?;
        run.finish().await?;
        serde_json::from_slice(&out).map_err(|e| AppError::internal(format!("geohub-ingest printed invalid JSON: {e}")))
    };
    tokio::time::timeout(timeout, work).await.unwrap_or_else(|_| Err(AppError::bad(TIMED_OUT)))
}

/// Runs `geohub-ingest <args>` (`read`), hands each NDJSON feature line to `on_line` in order,
/// and returns the **inner object** of the final `{"summary": {...}}` line, which is never
/// passed to `on_line`.
///
/// When this returns `Err`, `on_line` may already have seen some lines (the child can fail
/// after writing, or time out midway): the caller must discard everything it staged from them.
/// An `Err` from `on_line` stops the run, kills the child and is returned as is. A run that
/// exits 0 without a summary line is an internal error.
pub async fn run_lines(
    cfg: &Config,
    args: &[String],
    timeout: Duration,
    mut on_line: impl FnMut(Value) -> Result<(), AppError>,
) -> Result<Value, AppError> {
    let mut run = Run::spawn(cfg, args, timeout)?;
    let work = async move {
        let mut summary = None;
        let mut line = Vec::new();
        loop {
            line.clear();
            let n = run.stdout.read_until(b'\n', &mut line).await.map_err(|e| AppError::internal(format!("geohub-ingest stdout: {e}")))?;
            if n == 0 {
                break;
            }
            if line.trim_ascii().is_empty() {
                continue;
            }
            let value: Value =
                serde_json::from_slice(&line).map_err(|e| AppError::internal(format!("geohub-ingest printed an invalid line: {e}")))?;
            if summary.is_some() {
                return Err(AppError::internal("geohub-ingest printed a line after its summary"));
            }
            match value.as_object().filter(|o| o.len() == 1).and_then(|o| o.get("summary")) {
                Some(s) => summary = Some(s.clone()),
                None => on_line(value)?,
            }
        }
        run.finish().await?;
        summary.ok_or_else(|| AppError::internal("geohub-ingest exited without a summary line"))
    };
    tokio::time::timeout(timeout, work).await.unwrap_or_else(|_| Err(AppError::bad(TIMED_OUT)))
}

/// A running child. Dropping it kills the child (`kill_on_drop`).
struct Run {
    child: Child,
    stdout: BufReader<Take<ChildStdout>>,
    stderr: JoinHandle<String>,
}

impl Run {
    fn spawn(cfg: &Config, args: &[String], timeout: Duration) -> Result<Run, AppError> {
        // The working directory holds nothing of value; inputs are passed as absolute paths.
        std::fs::create_dir_all(&cfg.ingest_tmp).map_err(|e| AppError::internal(format!("create {}: {e}", cfg.ingest_tmp.display())))?;
        let mut cmd = Command::new(&cfg.ingest_bin);
        cmd.args(args)
            .env_clear()
            .current_dir(&cfg.ingest_tmp)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        limit_resources(&mut cmd, cfg.ingest_memory_mb, timeout);

        let mut child = cmd.spawn().map_err(|e| AppError::internal(format!("spawn {}: {e}", cfg.ingest_bin.display())))?;
        let stdout = child.stdout.take().expect("stdout is piped");
        let stderr = child.stderr.take().expect("stderr is piped");
        Ok(Run { child, stdout: BufReader::new(stdout.take(STDOUT_CAP)), stderr: tokio::spawn(drain_stderr(stderr)) })
    }

    /// Waits for the exit, after stdout has been read to its end, and maps a failure.
    async fn finish(mut self) -> Result<(), AppError> {
        if self.stdout.get_ref().limit() == 0 {
            return Err(AppError::internal("geohub-ingest wrote more than 4 GiB to stdout"));
        }
        let status = self.child.wait().await.map_err(|e| AppError::internal(format!("wait for geohub-ingest: {e}")))?;
        if status.success() {
            return Ok(());
        }
        let stderr = (&mut self.stderr).await.unwrap_or_default();
        if status.code() == Some(USER_ERROR) {
            return Err(AppError::BadRequest(user_message(&stderr)));
        }
        tracing::error!(%status, stderr = %stderr.trim(), "geohub-ingest failed");
        Err(AppError::internal(format!("geohub-ingest exited with {status}")))
    }
}

/// Reads stderr to its end, keeping the first [`STDERR_KEEP`] bytes, so the child never blocks
/// on a full pipe.
async fn drain_stderr(mut stderr: impl AsyncRead + Unpin) -> String {
    let mut kept = Vec::new();
    let _ = (&mut stderr).take(STDERR_KEEP).read_to_end(&mut kept).await;
    let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
    String::from_utf8_lossy(&kept).into_owned()
}

/// The Indonesian message of an exit-2 stderr line `{"id", "en"}`, else its English one.
fn user_message(stderr: &str) -> String {
    stderr
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line.trim()).ok())
        .find_map(|v| ["id", "en"].iter().find_map(|k| v.get(k).and_then(Value::as_str).filter(|m| !m.is_empty()).map(str::to_string)))
        .unwrap_or_else(|| USER_ERROR_FALLBACK.to_string())
}

/// Sets `RLIMIT_AS` to `memory_mb` MiB and `RLIMIT_CPU` to the timeout in the child, between
/// fork and exec.
#[cfg(target_os = "linux")]
fn limit_resources(cmd: &mut Command, memory_mb: u64, timeout: Duration) {
    let memory = memory_mb.saturating_mul(1024 * 1024);
    let cpu_secs = timeout.as_secs().saturating_add(u64::from(timeout.subsec_nanos() > 0)).max(1);
    let set = |resource, value: u64| {
        let limit = libc::rlimit { rlim_cur: value, rlim_max: value };
        // SAFETY: setrlimit is async-signal-safe and `limit` outlives the call.
        if unsafe { libc::setrlimit(resource, &limit) } == 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    };
    // SAFETY: the closure only calls setrlimit and reads errno: no allocation, no locks.
    unsafe {
        cmd.pre_exec(move || {
            set(libc::RLIMIT_AS, memory)?;
            set(libc::RLIMIT_CPU, cpu_secs)
        });
    }
}

/// Resource limits are Linux-only (production and CI); elsewhere only the timeout applies.
#[cfg(not(target_os = "linux"))]
fn limit_resources(_cmd: &mut Command, _memory_mb: u64, _timeout: Duration) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fileimport::tests::config;
    use std::path::PathBuf;

    /// The workspace's `geohub-ingest` debug build, if it has been built.
    fn ingest_bin() -> Option<PathBuf> {
        let bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/debug")
            .join(format!("geohub-ingest{}", std::env::consts::EXE_SUFFIX));
        if bin.is_file() {
            Some(bin)
        } else {
            eprintln!("skipping: {} is not built (cargo build -p geohub-ingest)", bin.display());
            None
        }
    }

    fn fixture(name: &str) -> String {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ingest/tests/fixtures").join(name).to_string_lossy().into_owned()
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    const TIMEOUT: Duration = Duration::from_secs(60);

    #[tokio::test]
    async fn runner_maps_exit_2_to_bad_request() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let missing = std::env::temp_dir().join("geohub-no-such-file.gpkg").to_string_lossy().into_owned();
        match run_json(&cfg, &args(&["inspect", &missing]), TIMEOUT).await {
            Err(AppError::BadRequest(msg)) => assert!(!msg.is_empty() && !msg.starts_with('{'), "{msg}"),
            other => panic!("expected BadRequest, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn runner_maps_usage_error_to_internal() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let result = run_json(&cfg, &args(&["no-such-subcommand"]), TIMEOUT).await;
        assert!(matches!(result, Err(AppError::Internal(_))), "{result:?}");
    }

    #[tokio::test]
    async fn run_json_parses_inspect() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let doc = run_json(&cfg, &args(&["inspect", &fixture("points_wkt_lonlat.csv")]), TIMEOUT).await.unwrap();
        assert!(doc.is_object(), "{doc}");
    }

    #[tokio::test]
    async fn run_lines_streams_features_and_returns_the_summary() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let path = fixture("points_wkt_lonlat.csv");
        let doc = run_json(&cfg, &args(&["inspect", &path]), TIMEOUT).await.unwrap();
        let layer = doc["layers"][0]["name"].as_str().expect("a layer name").to_string();
        let mut lines = Vec::new();
        let summary = run_lines(&cfg, &args(&["read", &path, "--layer", &layer, "--family", "point"]), TIMEOUT, |line| {
            lines.push(line);
            Ok(())
        })
        .await
        .unwrap();
        assert_eq!(lines.len(), 2);
        assert!(lines.iter().all(|l| l.get("g").is_some() && l.get("summary").is_none()), "{lines:?}");
        assert_eq!(summary["read"], 2, "{summary}");
        assert_eq!(summary["written"], 2, "{summary}");
    }

    #[tokio::test]
    async fn run_lines_is_an_error_when_the_child_fails_after_writing() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let path = fixture("points_wkt_lonlat.csv");
        let doc = run_json(&cfg, &args(&["inspect", &path]), TIMEOUT).await.unwrap();
        let layer = doc["layers"][0]["name"].as_str().expect("a layer name").to_string();
        let mut seen = 0;
        let result = run_lines(&cfg, &args(&["read", &path, "--layer", &layer, "--family", "point", "--max-rows", "1"]), TIMEOUT, |_| {
            seen += 1;
            Ok(())
        })
        .await;
        assert!(matches!(result, Err(AppError::BadRequest(_))), "{result:?} after {seen} lines");
    }

    #[tokio::test]
    async fn run_lines_stops_on_a_callback_error() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let path = fixture("points_wkt_lonlat.csv");
        let doc = run_json(&cfg, &args(&["inspect", &path]), TIMEOUT).await.unwrap();
        let layer = doc["layers"][0]["name"].as_str().expect("a layer name").to_string();
        let result =
            run_lines(&cfg, &args(&["read", &path, "--layer", &layer, "--family", "point"]), TIMEOUT, |_| Err(AppError::bad("stop"))).await;
        assert!(matches!(result, Err(AppError::BadRequest(ref m)) if m == "stop"), "{result:?}");
    }

    #[test]
    fn user_message_prefers_id_then_en_then_a_generic_message() {
        assert_eq!(user_message("{\"id\":\"pesan\",\"en\":\"message\"}\n"), "pesan");
        assert_eq!(user_message("noise\n{\"id\":\"\",\"en\":\"message\"}\n"), "message");
        assert_eq!(user_message("not json"), USER_ERROR_FALLBACK);
    }

    #[tokio::test]
    async fn runner_reports_a_missing_binary_as_internal() {
        let mut cfg = config();
        cfg.ingest_bin = std::env::temp_dir().join("geohub-no-such-binary");
        let result = run_json(&cfg, &args(&["inspect", "x"]), TIMEOUT).await;
        assert!(matches!(result, Err(AppError::Internal(_))), "{result:?}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn runner_times_out() {
        let mut cfg = config();
        cfg.ingest_bin = PathBuf::from("/bin/sleep");
        let started = std::time::Instant::now();
        let result = run_json(&cfg, &args(&["30"]), Duration::from_secs(1)).await;
        assert!(started.elapsed() < Duration::from_secs(10));
        match result {
            Err(AppError::BadRequest(msg)) => assert_eq!(msg, "pemrosesan berkas melebihi batas waktu"),
            other => panic!("expected the timeout BadRequest, got {other:?}"),
        }
    }
}
