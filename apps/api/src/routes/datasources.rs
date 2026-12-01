//! Data source routes: kinds, secrets and (from later tasks) browsing.

use axum::{
    extract::{Path, State},
    Json,
};
use geohub_policy::Permission;
use serde_json::{json, Map, Value};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{Auth, ReqMeta};
use crate::datasource;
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
