//! GeoHub API server.

mod acl;
mod audit;
mod auth;
mod config;
mod datasource;
mod error;
mod fileexport;
mod fileimport;
mod mfa;
mod net;
mod oidc;
mod ratelimit;
mod routes;
mod secrets;
mod state;
mod storage;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use sqlx::postgres::PgPoolOptions;
use tracing_subscriber::EnvFilter;

/// Marks the process non-dumpable, so that a process of the same user (the `geohub-ingest`
/// child, which parses untrusted files) cannot read `/proc/<api>/environ` or attach to it.
/// A failure is logged, not fatal.
#[cfg(target_os = "linux")]
fn deny_same_uid_inspection() {
    // SAFETY: prctl(PR_SET_DUMPABLE, 0) only changes a flag of this process.
    if unsafe { libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0) } != 0 {
        tracing::warn!(error = %std::io::Error::last_os_error(), "cannot mark the process non-dumpable");
    }
}

#[cfg(not(target_os = "linux"))]
fn deny_same_uid_inspection() {}

/// `geohub-api healthcheck` — dependency-free probe for distroless images.
fn healthcheck() -> i32 {
    use std::io::{Read, Write};
    let port = std::env::var("BIND_ADDR").ok().and_then(|b| b.rsplit(':').next().map(str::to_string)).unwrap_or_else(|| "8080".into());
    let Ok(mut s) = std::net::TcpStream::connect_timeout(&format!("127.0.0.1:{port}").parse().expect("addr"), Duration::from_secs(3))
    else {
        return 1;
    };
    let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
    if s.write_all(b"GET /health HTTP/1.0\r\nHost: localhost\r\n\r\n").is_err() {
        return 1;
    }
    let mut buf = String::new();
    let _ = s.read_to_string(&mut buf);
    if buf.starts_with("HTTP/1.1 200") || buf.starts_with("HTTP/1.0 200") {
        0
    } else {
        1
    }
}

#[tokio::main]
async fn main() {
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        std::process::exit(healthcheck());
    }
    dotenvy::dotenv().ok();
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info,tower_http=info,sqlx=warn"));
    if std::env::var("LOG_FORMAT").as_deref() == Ok("json") {
        tracing_subscriber::fmt().json().with_env_filter(filter).init();
    } else {
        tracing_subscriber::fmt().with_env_filter(filter).init();
    }
    deny_same_uid_inspection();

    if let Err(e) = run().await {
        tracing::error!("fatal: {e}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let config = config::Config::from_env()?;
    tracing::info!(version = %config.app_version, production = config.production, "starting GeoHub API");
    if !config.production {
        tracing::warn!("development mode (APP_ENV=development): private and loopback hosts are reachable, plain http is allowed and weak secrets are accepted. Never use it for a deployment people sign in to.");
    }
    // Fail at start-up, not on the first export, when the scratch volume is not writable.
    std::fs::create_dir_all(&config.export_tmp).map_err(|e| format!("create {}: {e}", config.export_tmp.display()))?;

    let db = connect(&config).await?;
    sqlx::migrate!("./migrations").run(&db).await.map_err(|e| format!("migrations failed: {e}"))?;
    tracing::info!("database migrations applied");
    bootstrap(&db, &config).await?;

    let state = Arc::new(state::Inner::new(db, config.clone())?);
    if let Some(s) = &state.storage {
        s.ensure_bucket(&state.http).await;
    }
    spawn_housekeeping(state.clone());
    datasource::scheduler::spawn(state.clone());

    let app = routes::router(state.clone());
    let listener = tokio::net::TcpListener::bind(config.bind).await.map_err(|e| format!("bind {}: {e}", config.bind))?;
    tracing::info!("listening on {}", config.bind);
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(shutdown_signal())
        .await
        .map_err(|e| e.to_string())
}

async fn connect(config: &config::Config) -> Result<sqlx::PgPool, String> {
    let mut last = String::new();
    for attempt in 1..=30 {
        match PgPoolOptions::new()
            .max_connections(config.db_max_connections)
            .acquire_timeout(Duration::from_secs(5))
            .connect(&config.database_url)
            .await
        {
            Ok(pool) => return Ok(pool),
            Err(e) => {
                last = e.to_string();
                tracing::warn!(attempt, "database not ready: {last}");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    }
    Err(format!("could not connect to database: {last}"))
}

/// First-run setup: create the organization and an admin account from
/// GEOHUB_ADMIN_* env vars when the database has no users. No default
/// credentials are ever baked into the image.
async fn bootstrap(db: &sqlx::PgPool, config: &config::Config) -> Result<(), String> {
    let (users,): (i64,) = sqlx::query_as("SELECT count(*) FROM users").fetch_one(db).await.map_err(|e| e.to_string())?;
    if users > 0 {
        return Ok(());
    }
    let Some(admin) = &config.bootstrap_admin else {
        tracing::warn!("no users exist — set GEOHUB_ADMIN_USERNAME and GEOHUB_ADMIN_PASSWORD to create the first admin");
        return Ok(());
    };
    let hash = auth::hash_password(&admin.password).map_err(|e| e.to_string())?;
    let mut tx = db.begin().await.map_err(|e| e.to_string())?;
    let (org_id,): (uuid::Uuid,) = sqlx::query_as(
        "INSERT INTO organizations (slug, name) VALUES ($1, $2) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id",
    )
    .bind(&admin.org_slug)
    .bind(&admin.org_name)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query("INSERT INTO users (org_id, username, email, display_name, password_hash, role) VALUES ($1,$2,$3,$4,$5,'admin')")
        .bind(org_id)
        .bind(&admin.username)
        .bind(admin.email.to_lowercase())
        .bind(&admin.username)
        .bind(hash)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    tracing::info!(username = %admin.username, org = %admin.org_slug, "bootstrap admin created");
    Ok(())
}

/// Periodic cleanup of expired sessions, keys, shares and stale uploads. The first tick runs at
/// start-up, so file import jobs a previous process left behind are failed then.
fn spawn_housekeeping(state: state::AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(3600));
        loop {
            tick.tick().await;
            let stmts = [
                "DELETE FROM sessions WHERE expires_at < now() - interval '7 days' OR revoked_at < now() - interval '7 days'",
                "DELETE FROM api_keys WHERE expires_at < now() - interval '30 days' OR revoked_at < now() - interval '30 days'",
                "DELETE FROM asset_shares WHERE expires_at < now() - interval '1 day'",
                "DELETE FROM notifications WHERE read AND created_at < now() - interval '90 days'",
            ];
            for s in stmts {
                if let Err(e) = sqlx::query(s).execute(&state.db).await {
                    tracing::warn!(error = %e, "housekeeping failed");
                }
            }
            // Pending attachments never completed within a day: drop record and object.
            if let Ok(rows) = sqlx::query_as::<_, (uuid::Uuid, String)>(
                "DELETE FROM attachments WHERE status = 'pending' AND created_at < now() - interval '1 day' RETURNING id, storage_key",
            )
            .fetch_all(&state.db)
            .await
            {
                if let Some(s) = &state.storage {
                    for (_, key) in rows {
                        s.delete(&state.http, &key).await.ok();
                    }
                }
            }
            // File imports: fail jobs without a heartbeat, drop uploads older than a day.
            if let Err(e) = fileimport::jobs::housekeeping(&state).await {
                tracing::warn!(error = %e, "file import housekeeping failed");
            }
            // File exports: the same, for exported files.
            if let Err(e) = fileexport::jobs::housekeeping(&state).await {
                tracing::warn!(error = %e, "file export housekeeping failed");
            }
        }
    });
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c().await.ok();
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = terminate => {} }
    tracing::info!("shutdown signal received");
}
