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

/// Opens the connector of a data source the caller manages (rate-limited).
async fn open(state: &AppState, p: &Principal, id: Uuid) -> Result<(String, Box<dyn Connector>)> {
    let (head, _) = acl::require_permission(state, Some(p), id, Permission::Manage).await?;
    if head.asset_type != "datasource" {
        return Err(AppError::bad("asset is not a data source"));
    }
    if !state.datasource_limiter.check(&p.user_id.to_string()) {
        return Err(AppError::RateLimited);
    }
    let (kind, settings, secrets) = datasource::load(state, id).await?;
    let ctx = datasource::ConnectorCtx::from_state(state)?;
    Ok((head.title, datasource::build(&kind, &settings, &secrets, &ctx)?))
}

pub async fn test(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let (title, c) = open(&state, &p, id).await?;
    let res = c.test().await;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("datasource.test").target("asset", id, Some(&title)).details(json!({ "ok": res.is_ok() })),
    )
    .await;
    Ok(Json(json!({ "ok": true, "message": res? })))
}

#[derive(Deserialize)]
pub struct ResourcesQuery {
    parent: Option<String>,
}

pub async fn resources(
    State(state): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<Uuid>,
    Query(q): Query<ResourcesQuery>,
) -> Result<Json<Value>> {
    let (_, c) = open(&state, &p, id).await?;
    Ok(Json(json!(c.list_resources(q.parent.as_deref().filter(|s| !s.is_empty())).await?)))
}

#[derive(Deserialize)]
pub struct ResourceQuery {
    resource: String,
    limit: Option<usize>,
}

pub async fn describe(
    State(state): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<Uuid>,
    Query(q): Query<ResourceQuery>,
) -> Result<Json<Value>> {
    let (_, c) = open(&state, &p, id).await?;
    Ok(Json(json!(c.describe(&q.resource).await?)))
}

pub async fn preview(
    State(state): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<Uuid>,
    Query(q): Query<ResourceQuery>,
) -> Result<Json<Value>> {
    let (_, c) = open(&state, &p, id).await?;
    let info = c.describe(&q.resource).await?;
    let key_field = info.key_candidates.first().cloned().ok_or_else(|| AppError::bad("the resource has no usable key field"))?;
    let opts = FetchOpts {
        key_field,
        geometry_field: info.geometry.as_ref().map(|g| g.field.clone()),
        fields: None,
        page_size: q.limit.unwrap_or(50).clamp(1, 100),
        check_keys: false,
    };
    let page = c.fetch_page(&q.resource, &opts, None).await?;
    Ok(Json(json!({ "fields": info.fields, "geometry": info.geometry, "rows": page.rows })))
}
