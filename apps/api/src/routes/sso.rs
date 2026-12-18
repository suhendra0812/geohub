//! Single sign-on settings, for organization admins: which OpenID Connect provider people sign in
//! with. Saved in the database (client secret sealed), they win over the `GEOHUB_OIDC_*`
//! environment; removing them falls back to it. The sign-in flow itself is in [`super::oidc`].

use axum::{extract::State, Json};
use chrono::{DateTime, Utc};
use geohub_policy::Privilege;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::{oidc, state::AppState};

const DEFAULT_SCOPES: &str = "openid email profile";
const DEFAULT_LABEL: &str = "Single sign-on";

#[derive(sqlx::FromRow)]
struct Row {
    enabled: bool,
    issuer: String,
    client_id: String,
    scopes: String,
    label: String,
    provision_org: Option<String>,
    link_by_email: bool,
    updated_at: DateTime<Utc>,
}

/// What is in force and where it comes from. The client secret is never returned.
pub async fn get(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Value>> {
    auth::require(&p, Privilege::OrgAdmin)?;
    let row: Option<Row> =
        sqlx::query_as("SELECT enabled, issuer, client_id, scopes, label, provision_org, link_by_email, updated_at FROM sso_settings")
            .fetch_optional(&state.db)
            .await?;
    let env = state.config.oidc.as_ref();
    let mut v = match (&row, env) {
        (Some(r), _) => json!({
            "source": "database", "enabled": r.enabled, "issuer": r.issuer, "client_id": r.client_id, "has_secret": true,
            "scopes": r.scopes, "label": r.label, "provision_org": r.provision_org, "link_by_email": r.link_by_email,
            "updated_at": r.updated_at,
        }),
        (None, Some(c)) => json!({
            "source": "environment", "enabled": true, "issuer": c.issuer, "client_id": c.client_id, "has_secret": true,
            "scopes": c.scopes, "label": c.label, "provision_org": c.provision_org, "link_by_email": c.link_by_email,
        }),
        (None, None) => json!({
            "source": "none", "enabled": false, "issuer": "", "client_id": "", "has_secret": false,
            "scopes": DEFAULT_SCOPES, "label": DEFAULT_LABEL, "provision_org": null, "link_by_email": true,
        }),
    };
    v["redirect_uri"] = json!(state.config.public_url.as_deref().map(|u| format!("{u}/api/auth/oidc/callback")));
    v["environment"] = json!(if state.config.production { "production" } else { "development" });
    v["secrets_available"] = json!(state.secrets.is_some());
    Ok(Json(v))
}

/// An issuer URL as stored: https (http only outside production), a host, no credentials, query or fragment.
fn clean_issuer(state: &AppState, raw: &str) -> Result<String> {
    let issuer = raw.trim().trim_end_matches('/').to_string();
    let url = url::Url::parse(&issuer).map_err(|_| AppError::bad("issuer must be a URL"))?;
    let plain_ok = url.scheme() == "http" && !state.config.production;
    if url.scheme() != "https" && !plain_ok {
        return Err(AppError::bad(if state.config.production {
            "issuer must be an https:// URL in production"
        } else {
            "issuer must be an http(s):// URL"
        }));
    }
    if url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(AppError::bad("issuer must be a plain URL: a host and a path, no credentials, query or fragment"));
    }
    if issuer.len() > 300 {
        return Err(AppError::bad("issuer is too long"));
    }
    Ok(issuer)
}

#[derive(Deserialize)]
pub struct SsoIn {
    enabled: bool,
    issuer: String,
    client_id: String,
    /// Omit (or send empty) to keep the stored secret.
    client_secret: Option<String>,
    scopes: Option<String>,
    label: Option<String>,
    provision_org: Option<String>,
    link_by_email: bool,
}

pub async fn put(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<SsoIn>) -> Result<Json<Value>> {
    auth::require(&p, Privilege::OrgAdmin)?;
    if state.config.public_url.is_none() {
        return Err(AppError::bad("GEOHUB_PUBLIC_URL must be set: it builds the redirect URI registered at the provider"));
    }
    let secrets = state.secrets.as_ref().ok_or_else(|| AppError::bad("saving single sign-on settings needs GEOHUB_SECRETS_KEY"))?;
    let issuer = clean_issuer(&state, &b.issuer)?;
    let client_id = b.client_id.trim().to_string();
    if client_id.is_empty() || client_id.len() > 256 {
        return Err(AppError::bad("client_id is required (at most 256 characters)"));
    }
    let scopes = b.scopes.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(DEFAULT_SCOPES).to_string();
    if scopes.len() > 200 || !scopes.split_whitespace().any(|s| s == "openid") || scopes.chars().any(|c| c.is_control()) {
        return Err(AppError::bad("scopes must include openid (at most 200 characters)"));
    }
    let label = b.label.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(DEFAULT_LABEL).to_string();
    if label.chars().count() > 60 {
        return Err(AppError::bad("label is at most 60 characters"));
    }
    let provision_org = b.provision_org.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    if let Some(slug) = &provision_org {
        let exists: Option<i32> =
            sqlx::query_scalar("SELECT 1 FROM organizations WHERE slug = $1").bind(slug).fetch_optional(&state.db).await?;
        if exists.is_none() {
            return Err(AppError::bad("provision_org is not an organization slug"));
        }
    }

    let secret = b.client_secret.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let changed_secret = secret.is_some();
    if let Some(s) = secret {
        let (nonce, ct) = secrets.seal(&json!({ "client_secret": s }))?;
        sqlx::query(
            "INSERT INTO sso_settings (id, enabled, issuer, client_id, client_secret, client_secret_nonce, scopes, label, provision_org, link_by_email, updated_by, updated_at)
             VALUES (TRUE, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
             ON CONFLICT (id) DO UPDATE SET enabled = $1, issuer = $2, client_id = $3, client_secret = $4, client_secret_nonce = $5,
                 scopes = $6, label = $7, provision_org = $8, link_by_email = $9, updated_by = $10, updated_at = now()",
        )
        .bind(b.enabled)
        .bind(&issuer)
        .bind(&client_id)
        .bind(&ct)
        .bind(&nonce)
        .bind(&scopes)
        .bind(&label)
        .bind(&provision_org)
        .bind(b.link_by_email)
        .bind(p.user_id)
        .execute(&state.db)
        .await?;
    } else {
        let done = sqlx::query(
            "UPDATE sso_settings SET enabled = $1, issuer = $2, client_id = $3, scopes = $4, label = $5, provision_org = $6,
                    link_by_email = $7, updated_by = $8, updated_at = now()",
        )
        .bind(b.enabled)
        .bind(&issuer)
        .bind(&client_id)
        .bind(&scopes)
        .bind(&label)
        .bind(&provision_org)
        .bind(b.link_by_email)
        .bind(p.user_id)
        .execute(&state.db)
        .await?;
        if done.rows_affected() == 0 {
            return Err(AppError::bad("client_secret is required the first time"));
        }
    }
    oidc::clear_cache(&state).await;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("sso.updated")
            .details(json!({ "issuer": issuer, "client_id": client_id, "enabled": b.enabled, "secret_changed": changed_secret })),
    )
    .await;
    get(State(state), Auth(p)).await
}

/// Back to the `GEOHUB_OIDC_*` environment (or no single sign-on when it is empty).
pub async fn remove(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta) -> Result<Json<Value>> {
    auth::require(&p, Privilege::OrgAdmin)?;
    sqlx::query("DELETE FROM sso_settings").execute(&state.db).await?;
    oidc::clear_cache(&state).await;
    audit::record(&state, Some(&p), Some(&meta), Event::new("sso.removed")).await;
    get(State(state), Auth(p)).await
}

#[derive(Deserialize)]
pub struct TestIn {
    issuer: String,
}

/// Reads the provider's discovery document and keys, so a wrong issuer shows before anyone signs in.
pub async fn test(State(state): State<AppState>, Auth(p): Auth, Json(b): Json<TestIn>) -> Result<Json<Value>> {
    auth::require(&p, Privilege::OrgAdmin)?;
    let issuer = clean_issuer(&state, &b.issuer)?;
    let m = oidc::discover(&state, &issuer).await?;
    Ok(Json(json!({
        "ok": true,
        "issuer": m.issuer,
        "authorization_endpoint": m.authorization_endpoint,
        "token_endpoint": m.token_endpoint,
        "keys": m.jwks.keys.len(),
    })))
}
