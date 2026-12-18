//! Single sign-on routes: the redirect to the provider and the callback.
//!
//! Failures never show provider details to the browser: the callback redirects to
//! `/login?sso_error=<code>` and the cause goes to the log.

use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue},
    response::{IntoResponse, Redirect, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::auth::{start_session, with_cookie};
use crate::audit::{self, Event};
use crate::auth::{self, ReqMeta};
use crate::config::OidcConfig;
use crate::error::{AppError, Result};
use crate::oidc::{self, FlowState, IdClaims, STATE_COOKIE};
use crate::state::AppState;

/// What the sign-in page offers besides the password form.
pub async fn providers(State(state): State<AppState>) -> Json<Value> {
    // A broken stored setting hides the button rather than failing the sign-in page.
    let provider = oidc::effective(&state).await.ok().flatten();
    Json(json!({ "oidc": provider.map(|c| json!({ "label": c.label })) }))
}

async fn cfg(state: &AppState) -> Result<OidcConfig> {
    oidc::effective(state).await?.ok_or(AppError::NotFound)
}

fn public(state: &AppState) -> &str {
    state.config.public_url.as_deref().unwrap_or_default()
}

fn redirect_uri(state: &AppState) -> String {
    format!("{}/api/auth/oidc/callback", public(state))
}

fn flow_cookie(value: &str, max_age: i64, secure: bool) -> String {
    // Lax, not Strict: the provider sends the browser back with a cross-site navigation.
    format!(
        "{STATE_COOKIE}={value}; Path=/api/auth/oidc; HttpOnly; SameSite=Lax; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    )
}

fn with_flow_cookie(mut res: Response, cookie: &str) -> Response {
    if let Ok(v) = HeaderValue::from_str(cookie) {
        res.headers_mut().append(header::SET_COOKIE, v);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// Only a path on this site; anything else becomes the home page.
fn safe_next(next: Option<&str>) -> String {
    match next {
        Some(n) if n.starts_with('/') && !n.starts_with("//") && !n.contains('\\') && n.len() < 512 => n.to_string(),
        _ => "/".into(),
    }
}

#[derive(Deserialize)]
pub struct StartQuery {
    next: Option<String>,
}

pub async fn start(State(state): State<AppState>, meta: ReqMeta, Query(q): Query<StartQuery>) -> Result<Response> {
    let cfg = cfg(&state).await?;
    if !state.login_limiter.check(&format!("ip:{}", meta.ip)) {
        return Err(AppError::RateLimited);
    }
    let provider = oidc::meta(&state, &cfg, false).await?;
    let flow = FlowState::new(&safe_next(q.next.as_deref()));
    let url = oidc::authorize_url(&provider, &cfg, &redirect_uri(&state), &flow)?;
    let cookie = flow_cookie(&flow.seal(&state.config.jwt_secret)?, 600, state.config.production);
    Ok(with_flow_cookie(Redirect::to(&url).into_response(), &cookie))
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

pub async fn callback(State(state): State<AppState>, meta: ReqMeta, headers: HeaderMap, Query(q): Query<CallbackQuery>) -> Response {
    let clear = flow_cookie("", 0, state.config.production);
    let res = match run(&state, &meta, &headers, q).await {
        Ok(res) => res,
        Err(code) => Redirect::to(&format!("{}/login?sso_error={code}", public(&state))).into_response(),
    };
    with_flow_cookie(res, &clear)
}

/// `Err` is the short code the sign-in page turns into a message.
async fn run(state: &AppState, meta: &ReqMeta, headers: &HeaderMap, q: CallbackQuery) -> std::result::Result<Response, &'static str> {
    let cfg = &oidc::effective(state).await.map_err(|_| "unavailable")?.ok_or("unavailable")?;
    if !state.login_limiter.check(&format!("ip:{}", meta.ip)) {
        return Err("rate_limited");
    }
    if let Some(e) = &q.error {
        tracing::info!(error = %e, "identity provider returned an error");
        return Err("denied");
    }
    let flow = auth::read_cookie(headers, STATE_COOKIE).and_then(|t| FlowState::open(&state.config.jwt_secret, &t)).ok_or("state")?;
    let (Some(code), Some(got_state)) = (q.code, q.state) else { return Err("state") };
    if !bool::from(subtle::ConstantTimeEq::ct_eq(got_state.as_bytes(), flow.state.as_bytes())) {
        return Err("state");
    }

    let logged = |what: &'static str| {
        move |e: AppError| {
            tracing::warn!(error = %e, "single sign-on: {what}");
            "unavailable"
        }
    };
    let mut provider = oidc::meta(state, cfg, false).await.map_err(logged("discovery"))?;
    let id_token =
        oidc::exchange(state, &provider, cfg, &redirect_uri(state), &code, &flow.verifier).await.map_err(logged("code exchange"))?;
    let claims = match oidc::verify_id_token(&id_token, &provider, cfg, &flow.nonce) {
        Ok(c) => c,
        // The provider may have rotated its keys; look once more.
        Err(true) => {
            provider = oidc::meta(state, cfg, true).await.map_err(logged("key refresh"))?;
            oidc::verify_id_token(&id_token, &provider, cfg, &flow.nonce).map_err(|_| "token")?
        }
        Err(false) => return Err("token"),
    };

    let user_id = resolve_user(state, meta, cfg, &provider.issuer, &claims).await?;
    let (active,): (bool,) = sqlx::query_as("SELECT is_active FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .map_err(|e| logged("user lookup")(e.into()))?;
    if !active {
        return Err("inactive");
    }
    let (_, refresh) = start_session(state, user_id, meta).await.map_err(logged("session"))?;
    sqlx::query("UPDATE users SET last_login_at = now() WHERE id = $1")
        .bind(user_id)
        .execute(&state.db)
        .await
        .map_err(|e| logged("login time")(e.into()))?;
    let name: String =
        sqlx::query_scalar("SELECT username FROM users WHERE id = $1").bind(user_id).fetch_one(&state.db).await.unwrap_or_default();
    audit::record(state, None, Some(meta), Event::new("auth.sso_login").target("user", user_id, Some(&name))).await;
    // The page restores the session from the refresh cookie, as after a reload.
    let res = Redirect::to(&format!("{}{}", public(state), flow.next)).into_response();
    Ok(with_cookie(state, res, Some(&refresh)))
}

/// The account this sign-in belongs to: a known link, else an account with the same email, else a new viewer.
async fn resolve_user(
    state: &AppState,
    meta: &ReqMeta,
    cfg: &OidcConfig,
    issuer: &str,
    c: &IdClaims,
) -> std::result::Result<Uuid, &'static str> {
    let db = |what: &'static str| {
        move |e: sqlx::Error| {
            tracing::warn!(error = %e, "single sign-on: {what}");
            "unavailable"
        }
    };
    if let Some((id,)) = sqlx::query_as::<_, (Uuid,)>("SELECT user_id FROM user_identities WHERE issuer = $1 AND subject = $2")
        .bind(issuer)
        .bind(&c.sub)
        .fetch_optional(&state.db)
        .await
        .map_err(db("identity lookup"))?
    {
        return Ok(id);
    }
    let email = c.email.as_deref().map(|e| e.trim().to_lowercase()).filter(|e| e.contains('@') && e.len() <= 254).ok_or("no_email")?;
    if c.email_unverified() {
        return Err("email_unverified");
    }
    let existing: Option<(Uuid, String)> = if cfg.link_by_email {
        sqlx::query_as("SELECT id, username FROM users WHERE lower(email) = $1")
            .bind(&email)
            .fetch_optional(&state.db)
            .await
            .map_err(db("email lookup"))?
    } else {
        None
    };
    let (user_id, username, event) = match existing {
        Some((id, name)) => (id, name, "auth.sso_linked"),
        None => {
            let slug = cfg.provision_org.as_deref().ok_or("no_account")?;
            let (id, name) = provision(state, slug, &email, c).await?;
            (id, name, "user.provisioned")
        }
    };
    sqlx::query("INSERT INTO user_identities (issuer, subject, user_id, email) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING")
        .bind(issuer)
        .bind(&c.sub)
        .bind(user_id)
        .bind(&email)
        .execute(&state.db)
        .await
        .map_err(db("link"))?;
    audit::record(state, None, Some(meta), Event::new(event).target("user", user_id, Some(&username)).details(json!({ "via": "oidc" })))
        .await;
    Ok(user_id)
}

/// A new `viewer` in the configured organization. Its password is unusable: nobody knows it.
async fn provision(state: &AppState, org_slug: &str, email: &str, c: &IdClaims) -> std::result::Result<(Uuid, String), &'static str> {
    let org: Option<(Uuid,)> = sqlx::query_as("SELECT id FROM organizations WHERE slug = $1")
        .bind(org_slug)
        .fetch_optional(&state.db)
        .await
        .map_err(|_| "unavailable")?;
    let (org_id,) = org.ok_or("no_account")?;
    let base: String = c
        .preferred_username
        .as_deref()
        .unwrap_or_else(|| email.split('@').next().unwrap_or("user"))
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
        .take(56)
        .collect();
    let base = if base.len() < 3 { format!("user{base}") } else { base };
    let display = c.name.as_deref().map(str::trim).filter(|n| !n.is_empty()).unwrap_or(&base).chars().take(150).collect::<String>();
    let hash = auth::hash_password(&auth::random_token()).map_err(|_| "unavailable")?;
    for attempt in 0..3 {
        let username = if attempt == 0 {
            base.clone()
        } else {
            format!("{base}-{}", auth::random_token()[..4].to_lowercase().replace(['_', '-'], "x"))
        };
        let r: std::result::Result<(Uuid,), sqlx::Error> = sqlx::query_as(
            "INSERT INTO users (org_id, username, email, display_name, password_hash, role) VALUES ($1,$2,$3,$4,$5,'viewer') RETURNING id",
        )
        .bind(org_id)
        .bind(&username)
        .bind(email)
        .bind(&display)
        .bind(&hash)
        .fetch_one(&state.db)
        .await;
        match r {
            Ok((id,)) => return Ok((id, username)),
            // A taken name: try another. A taken email means link-by-email is off and the person already has an account.
            Err(sqlx::Error::Database(e)) if e.is_unique_violation() && e.constraint().is_some_and(|c| c.contains("email")) => {
                return Err("no_account")
            }
            Err(sqlx::Error::Database(e)) if e.is_unique_violation() => continue,
            Err(e) => {
                tracing::warn!(error = %e, "single sign-on: provisioning");
                return Err("unavailable");
            }
        }
    }
    Err("unavailable")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_stays_on_this_site() {
        assert_eq!(safe_next(Some("/workspace?x=1")), "/workspace?x=1");
        for bad in ["//evil.example", "https://evil.example", "/\\evil", "workspace"] {
            assert_eq!(safe_next(Some(bad)), "/", "{bad}");
        }
        assert_eq!(safe_next(None), "/");
    }
}
