//! Runs the `geohub-ingest` child process.
//!
//! The child gets an empty environment, the ingest temp root as its working directory, and on
//! Linux an address-space and CPU-time limit. It is killed when the run times out, when the
//! caller's callback fails, or when the future is dropped. Exit code `2` is a user error whose
//! stderr line `{"id", "en"}` becomes `AppError::BadRequest`, as does a death by a signal that
//! a resource limit causes (see [`signal_message`]); any other failure is internal.

use std::future::Future;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader, Take};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::task::JoinHandle;

use crate::config::Config;
use crate::error::AppError;

/// More stdout than this is an internal error.
const STDOUT_CAP: u64 = 4 << 30;
/// The largest `run_json` output; `inspect` prints a few KiB.
const JSON_CAP: u64 = 16 << 20;
/// The largest single NDJSON line of `run_lines`, newline included. It bounds the memory one
/// feature of an uploaded file can take in the API process, which has no memory limit.
const LINE_CAP: usize = 32 << 20;
/// The user-facing message of a line over [`LINE_CAP`].
const LINE_TOO_LONG: &str = "satu fitur dalam berkas terlalu besar";
/// Feature lines per `run_lines` callback.
const BATCH_LINES: usize = 1000;
/// Raw bytes per `run_lines` callback, counted from the line lengths before parsing. A batch is
/// flushed once it reaches this, so its parsed `Value`s stay bounded even when lines are large.
const BATCH_BYTES: usize = 16 << 20;
/// Stderr kept for the error message and the log; the rest is drained and dropped.
const STDERR_KEEP: u64 = 64 * 1024;
/// The user-facing message of a run that exceeds its timeout.
const TIMED_OUT: &str = "pemrosesan berkas melebihi batas waktu";
/// The user-facing message of an exit-2 failure whose stderr cannot be parsed.
const USER_ERROR_FALLBACK: &str = "berkas tidak dapat diproses";
/// The exit code of a user error.
const USER_ERROR: i32 = 2;
/// The user-facing message of a child killed by a resource limit (or crashing on the file).
#[cfg(target_os = "linux")]
const RESOURCE_LIMIT: &str = "berkas terlalu besar atau rumit untuk diproses; batas memori/CPU tercapai";
/// Threads terrio's decoders use in the child: `RLIMIT_CPU` counts the CPU time of all of them.
const CHILD_THREADS: &str = "2";

/// Runs `geohub-ingest <args>` and parses its stdout as one JSON document (`inspect`).
/// More than [`JSON_CAP`] bytes of output is an internal error.
pub async fn run_json(cfg: &Config, args: &[String], timeout: Duration) -> Result<Value, AppError> {
    run_json_with(cfg, args, timeout, JSON_CAP).await
}

async fn run_json_with(cfg: &Config, args: &[String], timeout: Duration, cap: u64) -> Result<Value, AppError> {
    let mut run = Run::spawn(cfg, args, timeout)?;
    let work = async move {
        let out = run.read_stdout(cap).await?;
        run.finish().await?;
        serde_json::from_slice(&out).map_err(|e| AppError::internal(format!("geohub-ingest printed invalid JSON: {e}")))
    };
    tokio::time::timeout(timeout, work).await.unwrap_or_else(|_| Err(AppError::bad(TIMED_OUT)))
}

/// Runs `geohub-ingest <args>` (`write`) in `cwd` (also its `TMPDIR`), hands its stdin to
/// `feed`, and returns the **inner object** of its `{"summary": {...}}` stdout line. The
/// timeout covers `feed` too.
///
/// A child that fails early closes its stdin, so `feed` then sees a broken pipe: the child's
/// exit status and stderr take precedence over `feed`'s error. `feed`'s error is returned only
/// when the child succeeded.
#[cfg_attr(not(test), expect(dead_code, reason = "the export job calls it"))]
pub async fn run_with_input<F, Fut>(cfg: &Config, args: &[String], timeout: Duration, cwd: &Path, feed: F) -> Result<Value, AppError>
where
    F: FnOnce(ChildStdin) -> Fut,
    Fut: Future<Output = Result<(), AppError>>,
{
    let mut run = Run::spawn_in(cfg, args, timeout, cwd, Stdio::piped())?;
    let stdin = run.child.stdin.take().expect("stdin is piped");
    let work = async move {
        // Feed and read together: a child blocked on a full stdout pipe would never drain stdin.
        let (fed, out) = tokio::join!(feed(stdin), run.read_stdout(JSON_CAP));
        let finished = run.finish().await;
        finished?;
        fed?;
        let out = out?;
        let last = out.split(|&b| b == b'\n').rev().find(|l| !l.trim_ascii().is_empty()).unwrap_or_default();
        let value: Value =
            serde_json::from_slice(last).map_err(|e| AppError::internal(format!("geohub-ingest printed an invalid summary: {e}")))?;
        value.get("summary").cloned().ok_or_else(|| AppError::internal("geohub-ingest exited without a summary line"))
    };
    tokio::time::timeout(timeout, work).await.unwrap_or_else(|_| Err(AppError::bad(TIMED_OUT)))
}

/// Runs `geohub-ingest <args>` (`read`), hands its NDJSON feature lines to `on_batch` in order,
/// in batches of [`BATCH_LINES`] (the last one possibly shorter), and returns the **inner
/// object** of the final `{"summary": {...}}` line, which is never in a batch. A batch also
/// closes once its raw lines reach [`BATCH_BYTES`], so it can exceed that budget by one line
/// (at most [`LINE_CAP`]). The last partial batch is awaited before the summary is returned. The timeout covers the whole run, the
/// callback's awaits included.
///
/// When this returns `Err`, `on_batch` may already have seen some lines (the child can fail
/// after writing, or time out midway): the caller must discard everything it staged from them.
/// An `Err` from `on_batch` stops the run, kills the child and is returned as is. A line over
/// [`LINE_CAP`] bytes is a `BadRequest` (one feature of the user's file is too large). A run
/// that exits 0 without a summary line is an internal error.
pub async fn run_lines<F, Fut>(cfg: &Config, args: &[String], timeout: Duration, on_batch: F) -> Result<Value, AppError>
where
    F: FnMut(Vec<Value>) -> Fut,
    Fut: Future<Output = Result<(), AppError>>,
{
    run_lines_with(cfg, args, timeout, Limits { line_cap: LINE_CAP, batch_lines: BATCH_LINES, batch_bytes: BATCH_BYTES }, on_batch).await
}

/// The bounds of [`run_lines`]; tests use small ones.
struct Limits {
    line_cap: usize,
    batch_lines: usize,
    batch_bytes: usize,
}

async fn run_lines_with<F, Fut>(
    cfg: &Config,
    args: &[String],
    timeout: Duration,
    limits: Limits,
    mut on_batch: F,
) -> Result<Value, AppError>
where
    F: FnMut(Vec<Value>) -> Fut,
    Fut: Future<Output = Result<(), AppError>>,
{
    let mut run = Run::spawn(cfg, args, timeout)?;
    let work = async move {
        let mut summary = None;
        let mut batch = Vec::with_capacity(limits.batch_lines);
        let mut batch_bytes = 0;
        let mut line = Vec::new();
        while read_line_capped(&mut run.stdout, &mut line, limits.line_cap).await? {
            if line.trim_ascii().is_empty() {
                continue;
            }
            batch_bytes += line.len();
            let value: Value =
                serde_json::from_slice(&line).map_err(|e| AppError::internal(format!("geohub-ingest printed an invalid line: {e}")))?;
            if summary.is_some() {
                return Err(AppError::internal("geohub-ingest printed a line after its summary"));
            }
            match value.as_object().filter(|o| o.len() == 1).and_then(|o| o.get("summary")) {
                Some(s) => summary = Some(s.clone()),
                None => {
                    batch.push(value);
                    if batch.len() >= limits.batch_lines || batch_bytes >= limits.batch_bytes {
                        on_batch(std::mem::replace(&mut batch, Vec::with_capacity(limits.batch_lines))).await?;
                        batch_bytes = 0;
                    }
                }
            }
        }
        if !batch.is_empty() {
            on_batch(batch).await?;
        }
        run.finish().await?;
        summary.ok_or_else(|| AppError::internal("geohub-ingest exited without a summary line"))
    };
    tokio::time::timeout(timeout, work).await.unwrap_or_else(|_| Err(AppError::bad(TIMED_OUT)))
}

/// Reads the next `\n`-terminated line (the last may lack it) into `line`, which is cleared
/// first. Returns `false` at the end of the stream. A line longer than `cap` bytes, newline
/// included, is refused before more than `cap` bytes plus one buffer are held.
async fn read_line_capped(reader: &mut (impl AsyncBufRead + Unpin), line: &mut Vec<u8>, cap: usize) -> Result<bool, AppError> {
    line.clear();
    loop {
        let buf = reader.fill_buf().await.map_err(stdout_error)?;
        if buf.is_empty() {
            return Ok(!line.is_empty());
        }
        let (take, done) = match buf.iter().position(|&b| b == b'\n') {
            Some(i) => (i + 1, true),
            None => (buf.len(), false),
        };
        if line.len() + take > cap {
            return Err(AppError::bad(LINE_TOO_LONG));
        }
        line.extend_from_slice(&buf[..take]);
        reader.consume(take);
        if done {
            return Ok(true);
        }
    }
}

fn stdout_error(e: std::io::Error) -> AppError {
    AppError::internal(format!("geohub-ingest stdout: {e}"))
}

/// A running child. Dropping it kills the child (`kill_on_drop`).
struct Run {
    child: Child,
    stdout: BufReader<Take<ChildStdout>>,
    stderr: JoinHandle<String>,
}

impl Run {
    /// Spawns in the ingest temp root, with no stdin.
    fn spawn(cfg: &Config, args: &[String], timeout: Duration) -> Result<Run, AppError> {
        Run::spawn_in(cfg, args, timeout, &cfg.ingest_tmp, Stdio::null())
    }

    fn spawn_in(cfg: &Config, args: &[String], timeout: Duration, cwd: &Path, stdin: Stdio) -> Result<Run, AppError> {
        // The working directory holds nothing of value; inputs are passed as absolute paths.
        std::fs::create_dir_all(cwd).map_err(|e| AppError::internal(format!("create {}: {e}", cwd.display())))?;
        let mut cmd = Command::new(&cfg.ingest_bin);
        cmd.args(args)
            .env_clear()
            // Bounded decoder threads, so the CPU-time limit is close to the wall-clock timeout,
            // and temporary files in the work root rather than the system's.
            .env("RAYON_NUM_THREADS", CHILD_THREADS)
            .env("TMPDIR", cwd)
            .current_dir(cwd)
            .stdin(stdin)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        limit_resources(&mut cmd, cfg.ingest_memory_mb, timeout);

        let mut child = cmd.spawn().map_err(|e| AppError::internal(format!("spawn {}: {e}", cfg.ingest_bin.display())))?;
        let stdout = child.stdout.take().expect("stdout is piped");
        let stderr = child.stderr.take().expect("stderr is piped");
        Ok(Run { child, stdout: BufReader::new(stdout.take(STDOUT_CAP)), stderr: tokio::spawn(drain_stderr(stderr)) })
    }

    /// Reads stdout to its end, at most `cap` bytes; more is an internal error.
    async fn read_stdout(&mut self, cap: u64) -> Result<Vec<u8>, AppError> {
        let mut out = Vec::new();
        (&mut self.stdout).take(cap + 1).read_to_end(&mut out).await.map_err(stdout_error)?;
        if out.len() as u64 > cap {
            return Err(AppError::internal(format!("geohub-ingest wrote more than {cap} bytes of JSON")));
        }
        Ok(out)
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
        if let Some(message) = signal_message(&status) {
            tracing::warn!(%status, stderr = %stderr.trim(), "geohub-ingest was killed by a signal");
            return Err(AppError::BadRequest(message.to_string()));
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

/// The user message of a child killed by a signal that a resource limit or the file itself
/// causes: `SIGABRT` (an allocation over `RLIMIT_AS` aborts), `SIGKILL` (the kernel's OOM
/// killer, or the hard CPU limit), `SIGXCPU` (`RLIMIT_CPU`), `SIGSEGV` (a stack overflow on a
/// deeply nested file) and `SIGBUS` (a mapped file that shrinks or cannot be paged in).
#[cfg(target_os = "linux")]
fn signal_message(status: &std::process::ExitStatus) -> Option<&'static str> {
    use std::os::unix::process::ExitStatusExt;
    let signal = status.signal()?;
    [libc::SIGABRT, libc::SIGKILL, libc::SIGXCPU, libc::SIGSEGV, libc::SIGBUS].contains(&signal).then_some(RESOURCE_LIMIT)
}

/// The resource limits, and so these signals, are Linux-only.
#[cfg(not(target_os = "linux"))]
fn signal_message(_status: &std::process::ExitStatus) -> Option<&'static str> {
    None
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
    use crate::fileimport::Workdir;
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
        let summary = run_lines(&cfg, &args(&["read", &path, "--layer", &layer, "--family", "point"]), TIMEOUT, |batch| {
            lines.extend(batch);
            async { Ok(()) }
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
        let result =
            run_lines(&cfg, &args(&["read", &path, "--layer", &layer, "--family", "point", "--max-rows", "1"]), TIMEOUT, |batch| {
                seen += batch.len();
                async { Ok(()) }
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
        let result = run_lines(&cfg, &args(&["read", &path, "--layer", &layer, "--family", "point"]), TIMEOUT, |_| async {
            Err(AppError::bad("stop"))
        })
        .await;
        assert!(matches!(result, Err(AppError::BadRequest(ref m)) if m == "stop"), "{result:?}");
    }

    #[tokio::test]
    async fn read_line_capped_splits_lines_and_refuses_a_long_one() {
        let mut input = BufReader::new(&b"ab\n\ncdef\nlast"[..]);
        let mut line = Vec::new();
        let mut lines = Vec::new();
        while read_line_capped(&mut input, &mut line, 5).await.unwrap() {
            lines.push(String::from_utf8(line.clone()).unwrap());
        }
        assert_eq!(lines, ["ab\n", "\n", "cdef\n", "last"]);

        let mut input = BufReader::new(&b"ok\ntoo long\n"[..]);
        assert!(read_line_capped(&mut input, &mut line, 5).await.unwrap());
        match read_line_capped(&mut input, &mut line, 5).await {
            Err(AppError::BadRequest(msg)) => assert_eq!(msg, LINE_TOO_LONG),
            other => panic!("expected BadRequest, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn run_lines_refuses_a_line_over_the_cap() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let path = fixture("points_wkt_lonlat.csv");
        let doc = run_json(&cfg, &args(&["inspect", &path]), TIMEOUT).await.unwrap();
        let layer = doc["layers"][0]["name"].as_str().expect("a layer name").to_string();
        let limits = Limits { line_cap: 8, batch_lines: BATCH_LINES, batch_bytes: BATCH_BYTES };
        let result =
            run_lines_with(&cfg, &args(&["read", &path, "--layer", &layer, "--family", "point"]), TIMEOUT, limits, |_| async { Ok(()) })
                .await;
        assert!(matches!(result, Err(AppError::BadRequest(ref m)) if m == LINE_TOO_LONG), "{result:?}");
    }

    #[tokio::test]
    async fn run_json_refuses_output_over_the_cap() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let result = run_json_with(&cfg, &args(&["inspect", &fixture("points_wkt_lonlat.csv")]), TIMEOUT, 8).await;
        assert!(matches!(result, Err(AppError::Internal(_))), "{result:?}");
    }

    /// A three-feature CSV in the temp dir, for batch tests that need a partial final batch.
    fn three_points(name: &str) -> String {
        let path = std::env::temp_dir().join(name);
        std::fs::write(
            &path,
            "nama,wkt,lon,lat\nA,POINT (106.8 -6.1),110.1,-7.1\nB,POINT (106.9 -6.2),110.2,-7.2\nC,POINT (107.0 -6.3),110.3,-7.3\n",
        )
        .expect("write the three-point CSV");
        path.to_string_lossy().into_owned()
    }

    /// Runs `read` over `path` with `limits` and returns the sizes of the batches the callback got.
    async fn batch_sizes(cfg: &Config, path: &str, limits: Limits) -> Vec<usize> {
        let doc = run_json(cfg, &args(&["inspect", path]), TIMEOUT).await.unwrap();
        let layer = doc["layers"][0]["name"].as_str().expect("a layer name").to_string();
        let mut sizes = Vec::new();
        let summary = run_lines_with(cfg, &args(&["read", path, "--layer", &layer, "--family", "point"]), TIMEOUT, limits, |batch| {
            sizes.push(batch.len());
            async { Ok(()) }
        })
        .await
        .unwrap();
        assert_eq!(summary["written"], 3, "{summary}");
        sizes
    }

    #[tokio::test]
    async fn run_lines_batches_and_flushes_the_last_partial_batch() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let path = three_points("geohub-runner-partial-batch.csv");
        let limits = Limits { line_cap: LINE_CAP, batch_lines: 2, batch_bytes: BATCH_BYTES };
        assert_eq!(batch_sizes(&cfg, &path, limits).await, [2, 1]);
    }

    #[tokio::test]
    async fn run_lines_flushes_a_batch_at_the_byte_budget() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let path = three_points("geohub-runner-byte-budget.csv");
        // The line count is never reached, so every flush is caused by the byte budget.
        let limits = Limits { line_cap: LINE_CAP, batch_lines: BATCH_LINES, batch_bytes: 1 };
        assert_eq!(batch_sizes(&cfg, &path, limits).await, [1, 1, 1]);
    }

    /// Writes `lines` as NDJSON to the child's stdin and closes it.
    async fn feed_lines(mut stdin: ChildStdin, lines: Vec<Value>) -> Result<(), AppError> {
        use tokio::io::AsyncWriteExt;
        for line in lines {
            let mut bytes = serde_json::to_vec(&line).expect("json");
            bytes.push(b'\n');
            stdin.write_all(&bytes).await.map_err(|e| AppError::internal(format!("stdin: {e}")))?;
        }
        Ok(())
    }

    fn write_schema(geometry: Value, count: u64) -> Value {
        serde_json::json!({"schema": {"fields": [{"name": "nama", "type": "text"}], "geometry": geometry, "display": false,
            "profile": {"count": count, "bbox": null, "has_z": false, "fields": {"nama": {"max_bytes": 1}}}}})
    }

    fn write_feature(i: u64) -> Value {
        serde_json::json!({"g": {"type": "Point", "coordinates": [106.8, -6.2]}, "p": {"nama": format!("{}", i % 10)}})
    }

    #[tokio::test]
    async fn run_with_input_feeds_stdin_and_returns_summary() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let work = Workdir::new_in(&cfg.ingest_tmp, uuid::Uuid::new_v4()).unwrap();
        let out = work.dir.join("titik.csv").to_string_lossy().into_owned();
        let mut lines = vec![write_schema(serde_json::json!("Point"), 3)];
        lines.extend((0..3).map(write_feature));
        let a = args(&["write", "--format=csv", &format!("--out={out}"), "--layer-name=titik"]);
        let summary = run_with_input(&cfg, &a, TIMEOUT, &work.dir, |stdin| feed_lines(stdin, lines)).await.unwrap();
        assert_eq!(summary["written"], 3, "{summary}");
        assert!(std::path::Path::new(&out).is_file());
    }

    #[tokio::test]
    async fn run_with_input_child_error_beats_broken_pipe() {
        let Some(bin) = ingest_bin() else { return };
        let mut cfg = config();
        cfg.ingest_bin = bin;
        let work = Workdir::new_in(&cfg.ingest_tmp, uuid::Uuid::new_v4()).unwrap();
        let out = work.dir.join("tabel.shp").to_string_lossy().into_owned();
        // A table to Shapefile is refused on the schema line; the rest of the (large) input then
        // meets a closed pipe.
        let mut lines = vec![write_schema(Value::Null, 200_000)];
        lines.extend((0..200_000).map(write_feature));
        let a = args(&["write", "--format=shp", &format!("--out={out}"), "--layer-name=tabel"]);
        match run_with_input(&cfg, &a, TIMEOUT, &work.dir, |stdin| feed_lines(stdin, lines)).await {
            Err(AppError::BadRequest(msg)) => assert!(!msg.is_empty() && !msg.starts_with('{'), "{msg}"),
            other => panic!("expected the child's BadRequest, got {other:?}"),
        }
    }

    #[test]
    fn export_tmp_defaults_under_temp_dir() {
        let cfg = Config::from_env().expect("config");
        if std::env::var_os("GEOHUB_EXPORT_TMP").is_none() {
            assert_eq!(cfg.export_tmp, std::env::temp_dir().join("geohub-export"));
        }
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

    #[cfg(target_os = "linux")]
    #[test]
    fn resource_signals_are_user_errors() {
        use std::os::unix::process::ExitStatusExt;
        use std::process::ExitStatus;
        // A raw wait status of a signal number alone is a death by that signal.
        for signal in [libc::SIGABRT, libc::SIGKILL, libc::SIGXCPU, libc::SIGSEGV, libc::SIGBUS] {
            assert_eq!(signal_message(&ExitStatus::from_raw(signal)), Some(RESOURCE_LIMIT), "signal {signal}");
        }
        assert_eq!(signal_message(&ExitStatus::from_raw(libc::SIGTERM)), None);
        // Exit code 1 (status 1 << 8) is not a signal.
        assert_eq!(signal_message(&ExitStatus::from_raw(1 << 8)), None);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn runner_maps_a_cpu_limit_kill_to_bad_request() {
        let mut cfg = config();
        cfg.ingest_bin = PathBuf::from("/bin/sh");
        match run_json(&cfg, &args(&["-c", "kill -XCPU $$"]), TIMEOUT).await {
            Err(AppError::BadRequest(msg)) => assert_eq!(msg, RESOURCE_LIMIT),
            other => panic!("expected the resource-limit BadRequest, got {other:?}"),
        }
        let result = run_json(&cfg, &args(&["-c", "kill -TERM $$"]), TIMEOUT).await;
        assert!(matches!(result, Err(AppError::Internal(_))), "{result:?}");
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn child_gets_bounded_threads_and_the_ingest_tmpdir() {
        let mut cfg = config();
        cfg.ingest_bin = PathBuf::from("/bin/sh");
        cfg.ingest_tmp = std::env::temp_dir().join("geohub-runner-env");
        let doc = run_json(&cfg, &args(&["-c", r#"printf '{"threads":"%s","tmp":"%s"}' "$RAYON_NUM_THREADS" "$TMPDIR""#]), TIMEOUT)
            .await
            .unwrap();
        assert_eq!(doc["threads"], CHILD_THREADS);
        assert_eq!(doc["tmp"], cfg.ingest_tmp.to_string_lossy().as_ref());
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
