//! Data source routes: kinds, secrets and (from later tasks) browsing.

use axum::{
    extract::{Path, Query, State},
    Json,
};
use geohub_policy::Permission;
use geohub_policy::Principal;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{Auth, ReqMeta};
use crate::datasource::{self, Connector, FetchOpts};
use crate::error::{AppError, Result};
use crate::state::AppState;

pub async fn kinds(State(state): State<AppState>, Auth(_p): Auth) -> Result<Json<Value>> {
    Ok(Json(json!(datasource::kinds(&state.config))))
}

/// `PUT /api/assets/{id}/secrets`: merges into the stored secrets — omitted
/// names are kept, `null` clears one. Never returns values.
pub async fn put_secrets(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(body): Json<Map<String, Value>>,
) -> Result<Json<Value>> {
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    if head.asset_type != "datasource" {
        return Err(AppError::bad("asset is not a data source"));
    }
    let (kind, _, mut current) = datasource::load(&state, id).await?;
    datasource::check_secret_names(&state.config, &kind, &body)?;
    for (k, v) in &body {
        if v.is_null() || v.as_str() == Some("") {
            current.remove(k);
        } else {
            current.insert(k.clone(), v.clone());
        }
    }
    datasource::write_secrets(&state, &state.db, id, &current).await?;
    let names = datasource::names_of(&current);
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("datasource.secrets").target("asset", id, Some(&head.title)).details(json!({ "names": datasource::names_of(&body) })),
    )
    .await;
    Ok(Json(json!({ "secrets_set": names })))
}

/// An opened data source: its connector and what audit events may name.
struct Opened {
    id: Uuid,
    title: String,
    kind: String,
    host: Option<String>,
    conn: Box<dyn Connector>,
}

impl Opened {
    /// Audits a data source action with kind, host and extra details (never secrets).
    async fn audit(&self, state: &AppState, p: &Principal, meta: &ReqMeta, action: &str, mut details: Value) {
        details["kind"] = json!(self.kind);
        details["host"] = json!(self.host);
        audit::record(state, Some(p), Some(meta), Event::new(action).target("asset", self.id, Some(&self.title)).details(details)).await;
    }
}

/// Opens the connector of a data source the caller manages (rate-limited).
async fn open(state: &AppState, p: &Principal, id: Uuid) -> Result<Opened> {
    let (head, _) = acl::require_permission(state, Some(p), id, Permission::Manage).await?;
    if head.asset_type != "datasource" {
        return Err(AppError::bad("asset is not a data source"));
    }
    if !state.datasource_limiter.check(&p.user_id.to_string()) {
        return Err(AppError::RateLimited);
    }
    let (kind, settings, secrets) = datasource::load(state, id).await?;
    let ctx = datasource::ConnectorCtx::from_state(state)?;
    let conn = datasource::build(&kind, &settings, &secrets, &ctx)?;
    let host = datasource::host_of(&json!({ "settings": settings }));
    Ok(Opened { id, title: head.title, kind, host, conn })
}

pub async fn test(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let o = open(&state, &p, id).await?;
    let res = o.conn.test().await;
    o.audit(&state, &p, &meta, "datasource.test", json!({ "ok": res.is_ok() })).await;
    Ok(Json(json!({ "ok": true, "message": res? })))
}

#[derive(Deserialize)]
pub struct ResourcesQuery {
    parent: Option<String>,
}

pub async fn resources(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Query(q): Query<ResourcesQuery>,
) -> Result<Json<Value>> {
    let o = open(&state, &p, id).await?;
    let parent = q.parent.as_deref().filter(|s| !s.is_empty());
    o.audit(&state, &p, &meta, "datasource.browse", json!({ "parent": parent })).await;
    Ok(Json(json!(o.conn.list_resources(parent).await?)))
}

#[derive(Deserialize)]
pub struct ResourceQuery {
    resource: String,
    limit: Option<usize>,
}

pub async fn describe(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Query(q): Query<ResourceQuery>,
) -> Result<Json<Value>> {
    let o = open(&state, &p, id).await?;
    o.audit(&state, &p, &meta, "datasource.describe", json!({ "resource": q.resource })).await;
    Ok(Json(json!(o.conn.describe(&q.resource).await?)))
}

pub async fn preview(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Query(q): Query<ResourceQuery>,
) -> Result<Json<Value>> {
    let o = open(&state, &p, id).await?;
    o.audit(&state, &p, &meta, "datasource.preview", json!({ "resource": q.resource })).await;
    let info = o.conn.describe(&q.resource).await?;
    // A view or keyless table has no unique column, but a preview only needs a stable order: use the first column.
    let key_field = info
        .key_candidates
        .first()
        .or_else(|| info.fields.first().map(|f| &f.name))
        .cloned()
        .ok_or_else(|| AppError::bad("the resource has no columns"))?;
    let opts = FetchOpts {
        key_field,
        geometry_field: info.geometry.as_ref().map(|g| g.field.clone()),
        fields: None,
        page_size: q.limit.unwrap_or(50).clamp(1, 100),
        check_keys: false,
    };
    let page = o.conn.fetch_page(&q.resource, &opts, None).await?;
    Ok(Json(json!({ "fields": info.fields, "geometry": info.geometry, "rows": page.rows })))
}
