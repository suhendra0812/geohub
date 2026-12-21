//! Import scheduler: queues due imports and runs queued ones.
//!
//! Every API instance runs this loop. Claims use `FOR UPDATE SKIP LOCKED`
//! and the unique index on active runs, so instances never run the same
//! dataset twice. A `Notify` wakes the loop when someone queues a refresh.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Semaphore;
use uuid::Uuid;

use super::sync::{self, RunSummary};
use crate::error::AppError;
use crate::state::AppState;

/// Failed runs in a row before the schedule pauses.
pub const MAX_FAILURES: i32 = 5;

pub fn spawn(state: AppState) {
    tokio::spawn(async move {
        let permits = Arc::new(Semaphore::new(state.config.import_concurrency));
        let tick = Duration::from_secs(state.config.import_tick_secs);
        loop {
            if let Err(e) = reclaim_stale(&state).await {
                tracing::warn!(error = %e, "import scheduler: reclaiming stale runs failed");
            }
            if let Err(e) = queue_due(&state).await {
                tracing::warn!(error = %e, "import scheduler: queueing due imports failed");
            }
            match claim_queued(&state, permits.available_permits() as i64).await {
                Ok(runs) => {
                    for (dataset_id, run_id) in runs {
                        let Ok(permit) = permits.clone().acquire_owned().await else { break };
                        let st = state.clone();
                        tokio::spawn(async move {
                            let res = sync::execute(&st, dataset_id, run_id).await;
                            finish(&st, dataset_id, &res).await;
                            drop(permit);
                            st.import_notify.notify_one();
                        });
                    }
                }
                Err(e) => tracing::warn!(error = %e, "import scheduler: claiming runs failed"),
            }
            tokio::select! {
                _ = tokio::time::sleep(tick) => {}
                _ = state.import_notify.notified() => {}
            }
        }
    });
}

/// Runs whose process died (no heartbeat within the lease) become errors so
/// the dataset can run again; staging rows of finished runs are dropped. File imports stage
/// under their `file_imports` id, so their rows stay while that job is active.
pub async fn reclaim_stale(state: &AppState) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE import_runs SET status = 'error', finished_at = now(), message = 'interrupted'
          WHERE status = 'running' AND COALESCE(heartbeat_at, started_at, created_at) < now() - $1::interval",
    )
    .bind(sync::STALE_AFTER)
    .execute(&state.db)
    .await?;
    sqlx::query(
        "DELETE FROM import_staging s WHERE NOT EXISTS
           (SELECT 1 FROM import_runs r WHERE r.id = s.run_id AND r.status IN ('queued', 'running'))
           AND NOT EXISTS (SELECT 1 FROM file_imports f WHERE f.id = s.run_id AND f.status IN ('queued', 'running'))",
    )
    .execute(&state.db)
    .await?;
    Ok(())
}

/// Queues a run for every due, unpaused schedule and moves its next run time.
pub async fn queue_due(state: &AppState) -> Result<(), AppError> {
    let mut tx = state.db.begin().await?;
    let due: Vec<(Uuid,)> = sqlx::query_as(
        "SELECT s.dataset_id FROM import_schedule s
          WHERE NOT s.paused AND s.next_run_at IS NOT NULL AND s.next_run_at <= now()
          ORDER BY s.next_run_at FOR UPDATE SKIP LOCKED LIMIT 50",
    )
    .fetch_all(&mut *tx)
    .await?;
    for (id,) in due {
        sqlx::query(
            "INSERT INTO import_runs (dataset_id, status) VALUES ($1, 'queued')
             ON CONFLICT (dataset_id) WHERE status IN ('queued', 'running') DO NOTHING",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
        let schedule: Option<String> = sqlx::query_scalar("SELECT config -> 'import' ->> 'schedule' FROM assets WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .flatten();
        sqlx::query("UPDATE import_schedule SET next_run_at = now() + $2::interval WHERE dataset_id = $1")
            .bind(id)
            .bind(schedule.as_deref().and_then(sync::interval))
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Marks up to `limit` queued runs as running and returns them.
pub async fn claim_queued(state: &AppState, limit: i64) -> Result<Vec<(Uuid, Uuid)>, AppError> {
    if limit <= 0 {
        return Ok(Vec::new());
    }
    Ok(sqlx::query_as(
        "UPDATE import_runs SET status = 'running', started_at = now(), heartbeat_at = now()
          WHERE id IN (SELECT id FROM import_runs WHERE status = 'queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT $1)
          RETURNING dataset_id, id",
    )
    .bind(limit)
    .fetch_all(&state.db)
    .await?)
}

/// Failure accounting: success resets; lost access or a deleted source pause
/// at once; other errors pause after [`MAX_FAILURES`] in a row. The owner (or
/// the org's admins when there is none) is told when a schedule pauses.
pub async fn finish(state: &AppState, dataset_id: Uuid, res: &Result<RunSummary, AppError>) {
    let err = match res {
        Ok(_) => {
            sqlx::query("UPDATE import_schedule SET failures = 0 WHERE dataset_id = $1").bind(dataset_id).execute(&state.db).await.ok();
            return;
        }
        Err(e) => sync::run_message(e),
    };
    let immediate = err.contains("no longer has access") || err.contains("data source was deleted");
    let row: Option<(i32, bool)> = sqlx::query_as(
        "UPDATE import_schedule SET failures = failures + 1,
                paused = paused OR $2 OR failures + 1 >= $3
          WHERE dataset_id = $1 RETURNING failures, paused",
    )
    .bind(dataset_id)
    .bind(immediate)
    .bind(MAX_FAILURES)
    .fetch_optional(&state.db)
    .await
    .ok()
    .flatten();
    let Some((failures, paused)) = row else { return };
    if paused && (immediate || failures == MAX_FAILURES) {
        notify_paused(state, dataset_id, &err).await;
    }
}

async fn notify_paused(state: &AppState, dataset_id: Uuid, err: &str) {
    let head: Option<(String, Option<Uuid>, Uuid)> = sqlx::query_as("SELECT title, owner_id, org_id FROM assets WHERE id = $1")
        .bind(dataset_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten();
    let Some((title, owner, org)) = head else { return };
    let to: Vec<Uuid> = match owner {
        Some(o) => vec![o],
        None => sqlx::query_scalar("SELECT id FROM users WHERE org_id = $1 AND role = 'admin' AND is_active")
            .bind(org)
            .fetch_all(&state.db)
            .await
            .unwrap_or_default(),
    };
    for user in to {
        sqlx::query("INSERT INTO notifications (user_id, message, link) VALUES ($1, $2, $3)")
            .bind(user)
            .bind(format!("Scheduled import of \"{title}\" was paused: {err}"))
            .bind(format!("/catalogue/item/{dataset_id}"))
            .execute(&state.db)
            .await
            .ok();
    }
}
