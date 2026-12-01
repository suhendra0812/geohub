//! Imported datasets: create from a data source, refresh, run history,
//! settings and detach.

use axum::{
    extract::{Path, Query, State},
    Json,
};
use geohub_policy::{Permission, Principal, Privilege};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta};
use crate::datasource::{self, sync, ConnectorCtx, FetchOpts};
use crate::error::{AppError, Result};
use crate::routes::relations::GEOMETRY_TYPES;
use crate::state::AppState;

#[derive(Deserialize)]
pub struct ImportIn {
    title: String,
    resource: String,
    key_field: String,
    geometry_field: Option<String>,
    fields: Option<Vec<String>>,
    #[serde(default = "manual")]
    schedule: String,
    folder: Option<Uuid>,
}

fn manual() -> String {
    "manual".into()
}

fn check_schedule(s: &str) -> Result<()> {
    if !sync::SCHEDULES.contains(&s) {
        return Err(AppError::bad(format!("schedule must be one of {}", sync::SCHEDULES.join(", "))));
    }
    Ok(())
}

/// Sets `next_run_at` from the schedule (NULL for manual).
async fn reschedule(state: &AppState, dataset_id: Uuid, schedule: &str, unpause: bool) -> Result<()> {
    sqlx::query(
        "INSERT INTO import_schedule (dataset_id, next_run_at) VALUES ($1, now() + $2::interval)
         ON CONFLICT (dataset_id) DO UPDATE SET next_run_at = now() + $2::interval,
             paused = CASE WHEN $3 THEN FALSE ELSE import_schedule.paused END,
             failures = CASE WHEN $3 THEN 0 ELSE import_schedule.failures END",
    )
    .bind(dataset_id)
    .bind(sync::interval(schedule))
    .bind(unpause)
    .execute(&state.db)
    .await?;
    Ok(())
}

/// `POST /api/assets/{source}/datasource/import`
pub async fn create(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(source): Path<Uuid>,
    Json(b): Json<ImportIn>,
) -> Result<Json<Value>> {
    auth::require(&p, Privilege::ContentCreate)?;
    let (head, _) = acl::require_permission(&state, Some(&p), source, Permission::Manage).await?;
    if head.asset_type != "datasource" {
        return Err(AppError::bad("asset is not a data source"));
    }
    let title = b.title.trim();
    if title.is_empty() || title.chars().count() > 200 {
        return Err(AppError::bad("title must be 1-200 characters"));
    }
    check_schedule(&b.schedule)?;
    if let Some(f) = b.folder {
        crate::routes::folders::owned_folder(&state, p.user_id, f).await?;
    }
    if !state.datasource_limiter.check(&p.user_id.to_string()) {
        return Err(AppError::RateLimited);
    }
    let (kind, settings, secrets) = datasource::load(&state, source).await?;
    let conn = datasource::build(&kind, &settings, &secrets, &ConnectorCtx::from_state(&state)?)?;
    let info = conn.describe(&b.resource).await?;
    if !info.fields.iter().any(|f| f.name == b.key_field) {
        return Err(AppError::bad(format!("{:?} is not a field of the resource", b.key_field)));
    }
    if let Some(fs) = &b.fields {
        if let Some(bad) = fs.iter().find(|f| !info.fields.iter().any(|x| &x.name == *f)) {
            return Err(AppError::bad(format!("{bad:?} is not a field of the resource")));
        }
    }
    // Geometry: the chosen field; its type, or the first geometry's when the source only says "Geometry".
    let geometry_field = b.geometry_field.clone().filter(|g| info.geometry.as_ref().is_some_and(|i| &i.field == g));
    if b.geometry_field.is_some() && geometry_field.is_none() {
        return Err(AppError::bad("geometry_field is not the resource's geometry"));
    }
    let geometry_type = match (&geometry_field, &info.geometry) {
        (Some(_), Some(g)) if GEOMETRY_TYPES.contains(&g.geometry_type.as_str()) => g.geometry_type.clone(),
        (Some(_), Some(_)) => {
            let opts = FetchOpts {
                key_field: b.key_field.clone(),
                geometry_field: geometry_field.clone(),
                fields: None,
                page_size: 50,
                check_keys: false,
            };
            let page = conn.fetch_page(&b.resource, &opts, None).await?;
            page.rows
                .iter()
                .find_map(|r| r.geometry.as_ref()?.get("type")?.as_str().map(|t| sync::dataset_type_for(t).to_string()))
                .filter(|t| GEOMETRY_TYPES.contains(&t.as_str()))
                .ok_or_else(|| AppError::bad("cannot tell the geometry type of this resource (no rows with a supported geometry)"))?
        }
        _ => "none".into(),
    };
    let cfg = sync::ImportConfig {
        source_id: source,
        resource: b.resource.clone(),
        key_field: b.key_field.clone(),
        geometry_field,
        fields: b.fields.clone(),
        schedule: b.schedule.clone(),
        configured_by: p.user_id,
    };
    let config = json!({
        "kind": if geometry_type == "none" { "table" } else { "vector" },
        "geometry_type": geometry_type,
        "schema": sync::schema_fields(&info, b.fields.as_deref()),
        "import": cfg,
    });
    let (id,): (Uuid,) = sqlx::query_as(
        "INSERT INTO assets (org_id, owner_id, asset_type, title, description, tags, access, config, folder_id)
         VALUES ($1, $2, 'dataset', $3, '', '{}', 'private', $4, $5) RETURNING id",
    )
    .bind(p.org_id)
    .bind(p.user_id)
    .bind(title)
    .bind(&config)
    .bind(b.folder)
    .fetch_one(&state.db)
    .await?;
    reschedule(&state, id, &b.schedule, true).await?;
    let run_id = sync::queue(&state, id, Some(p.user_id)).await?.ok_or_else(|| AppError::internal("run not queued"))?;
    sync::wake(&state);
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("datasource.import").target("asset", id, Some(title)).details(json!({ "source": source, "kind": kind })),
    )
    .await;
    Ok(Json(json!({ "dataset_id": id, "run_id": run_id })))
}

/// Manage on an imported dataset; returns its import settings.
async fn imported(state: &AppState, p: &Principal, id: Uuid) -> Result<(acl::AssetHead, sync::ImportConfig)> {
    let (head, _) = acl::require_permission(state, Some(p), id, Permission::Manage).await?;
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
    let cfg = sync::ImportConfig::of(&config).ok_or_else(|| AppError::bad("this dataset is not imported from a data source"))?;
    Ok((head, cfg))
}

/// `POST /api/assets/{id}/refresh`
pub async fn refresh(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let (head, cfg) = imported(&state, &p, id).await?;
    // Spec: Manage on both the dataset and the data source.
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM assets WHERE id = $1 AND asset_type = 'datasource')")
        .bind(cfg.source_id)
        .fetch_one(&state.db)
        .await?;
    if !exists {
        return Err(AppError::bad("the data source was deleted; detach the dataset to edit it"));
    }
    acl::require_permission(&state, Some(&p), cfg.source_id, Permission::Manage).await?;
    let run_id =
        sync::queue(&state, id, Some(p.user_id)).await?.ok_or_else(|| AppError::Conflict("a refresh is already running".into()))?;
    sync::wake(&state);
    audit::record(&state, Some(&p), Some(&meta), Event::new("import.refresh").target("asset", id, Some(&head.title))).await;
    Ok(Json(json!({ "run_id": run_id })))
}

#[derive(Deserialize)]
pub struct RunsQuery {
    limit: Option<i64>,
}

/// `GET /api/assets/{id}/import-runs`
pub async fn runs(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>, Query(q): Query<RunsQuery>) -> Result<Json<Value>> {
    acl::asset_with_permission(&state, Some(&p), id).await?;
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
    let cfg = sync::ImportConfig::of(&config).ok_or_else(|| AppError::bad("this dataset is not imported from a data source"))?;
    let (runs,): (Value,) = sqlx::query_as(
        "SELECT COALESCE(jsonb_agg(r ORDER BY r.created_at DESC), '[]'::jsonb) FROM (
            SELECT id, status, started_at, finished_at, rows_added, rows_updated, rows_deleted, message, warnings, created_at
              FROM import_runs WHERE dataset_id = $1 ORDER BY created_at DESC LIMIT $2) r",
    )
    .bind(id)
    .bind(q.limit.unwrap_or(20).clamp(1, 100))
    .fetch_one(&state.db)
    .await?;
    let (schedule,): (Value,) = sqlx::query_as(
        "SELECT COALESCE((SELECT jsonb_build_object('next_run_at', next_run_at, 'failures', failures, 'paused', paused)
                            FROM import_schedule WHERE dataset_id = $1), '{}'::jsonb)",
    )
    .bind(id)
    .fetch_one(&state.db)
    .await?;
    let mut schedule = schedule;
    schedule["schedule"] = json!(cfg.schedule);
    // The source is named only to people who can see it.
    let source = match acl::asset_with_permission(&state, Some(&p), cfg.source_id).await {
        Ok((h, _)) if h.asset_type == "datasource" => json!({ "id": h.id, "title": h.title }),
        _ => Value::Null,
    };
    let source = if source.is_null() {
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM assets WHERE id = $1)").bind(cfg.source_id).fetch_one(&state.db).await?;
        if exists {
            json!({ "id": null, "title": null })
        } else {
            Value::Null
        }
    } else {
        source
    };
    Ok(Json(json!({ "schedule": schedule, "source": source, "runs": runs })))
}

#[derive(Deserialize)]
pub struct ImportUpdate {
    schedule: Option<String>,
    fields: Option<Vec<String>>,
    resource: Option<Value>,
    key_field: Option<Value>,
}

/// `PUT /api/assets/{id}/import`: schedule and field selection. The person
/// saving becomes the one the import runs for.
pub async fn update(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<ImportUpdate>,
) -> Result<Json<Value>> {
    if b.resource.is_some() || b.key_field.is_some() {
        return Err(AppError::bad("key field and resource cannot change; create a new import"));
    }
    let (head, mut cfg) = imported(&state, &p, id).await?;
    acl::require_permission(&state, Some(&p), cfg.source_id, Permission::Manage).await?;
    if let Some(s) = &b.schedule {
        check_schedule(s)?;
        cfg.schedule = s.clone();
    }
    if let Some(f) = b.fields {
        cfg.fields = Some(f);
    }
    cfg.configured_by = p.user_id;
    sqlx::query("UPDATE assets SET config = jsonb_set(config, '{import}', $2) WHERE id = $1")
        .bind(id)
        .bind(json!(cfg))
        .execute(&state.db)
        .await?;
    reschedule(&state, id, &cfg.schedule, true).await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("import.updated").target("asset", id, Some(&head.title)).details(json!({ "schedule": cfg.schedule })),
    )
    .await;
    Ok(Json(json!({ "import": cfg })))
}

/// `POST /api/assets/{id}/import/detach`: an ordinary editable dataset again.
pub async fn detach(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let (head, _) = imported(&state, &p, id).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE assets SET config = config - 'import' WHERE id = $1").bind(id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM import_schedule WHERE dataset_id = $1").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("import.detached").target("asset", id, Some(&head.title))).await;
    Ok(Json(json!({ "ok": true })))
}
