use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Duration, Utc};
use geohub_policy::Privilege;
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta, API_KEY_PREFIX, REFRESH_COOKIE};
use crate::error::{AppError, Result};
use crate::state::AppState;

const MAX_FAILED_LOGINS: i32 = 10;
const LOCKOUT_MINUTES: i64 = 15;

#[derive(Deserialize)]
pub struct LoginReq {
    username: String,
    password: String,
}

#[derive(Serialize)]
pub struct TokenRes {
    access_token: String,
    token_type: &'static str,
    expires_in: u64,
    user: Me,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Me {
    id: Uuid,
    username: String,
    display_name: String,
    email: String,
    role: String,
    #[sqlx(skip)]
    privileges: Vec<&'static str>,
    org_id: Uuid,
    org_slug: String,
    org_name: String,
    teams: serde_json::Value,
    created_at: DateTime<Utc>,
    last_login_at: Option<DateTime<Utc>>,
    mfa_enabled: bool,
}

pub async fn load_me(state: &AppState, user_id: Uuid) -> Result<Me> {
    let mut me: Me = sqlx::query_as(
        "SELECT u.id, u.username, u.display_name, u.email, u.role, u.org_id, o.slug AS org_slug, o.name AS org_name,
                COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'role', tm.role) ORDER BY t.name)
                            FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.user_id = u.id), '[]'::jsonb) AS teams,
                u.created_at, u.last_login_at, (u.totp_enabled_at IS NOT NULL) AS mfa_enabled
           FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    let (granted, revoked): (Vec<String>, Vec<String>) =
        sqlx::query_as("SELECT privileges_granted, privileges_revoked FROM users WHERE id = $1").bind(user_id).fetch_one(&state.db).await?;
    let role = me.role.parse().unwrap_or(geohub_policy::Role::Viewer);
    me.privileges = geohub_policy::effective_privileges(role, &granted, &revoked).into_iter().map(Privilege::as_str).collect();
    Ok(me)
}

pub(crate) async fn start_session(state: &AppState, user_id: Uuid, meta: &ReqMeta) -> Result<(String, String)> {
    let refresh = auth::random_token();
    let expires = Utc::now() + Duration::seconds(state.config.refresh_ttl.as_secs() as i64);
    let (sid,): (Uuid,) =
        sqlx::query_as("INSERT INTO sessions (user_id, token_hash, user_agent, ip, expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING id")
            .bind(user_id)
            .bind(auth::sha256(&refresh))
            .bind(&meta.user_agent)
            .bind(&meta.ip)
            .bind(expires)
            .fetch_one(&state.db)
            .await?;
    let access = auth::issue_access_token(&state.config.jwt_secret, user_id, sid, state.config.access_ttl.as_secs() as i64)?;
    Ok((access, refresh))
}

pub(crate) fn with_cookie(state: &AppState, body: impl IntoResponse, refresh: Option<&str>) -> Response {
    let mut res = body.into_response();
    let cookie = match refresh {
        Some(v) => auth::refresh_cookie(v, state.config.refresh_ttl.as_secs() as i64, state.config.production),
        None => auth::refresh_cookie("", 0, state.config.production),
    };
    if let Ok(v) = HeaderValue::from_str(&cookie) {
        res.headers_mut().append(header::SET_COOKIE, v);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

#[allow(clippy::type_complexity)]
pub async fn login(State(state): State<AppState>, meta: ReqMeta, Json(req): Json<LoginReq>) -> Result<Response> {
    let username = req.username.trim().to_lowercase();
    if username.is_empty() || username.len() > 254 || req.password.is_empty() || req.password.len() > 256 {
        return Err(AppError::bad("username and password are required"));
    }
    if !state.login_limiter.check(&format!("ip:{}", meta.ip)) || !state.login_limiter.check(&format!("user:{username}")) {
        return Err(AppError::RateLimited);
    }

    let row: Option<(Uuid, String, bool, i32, Option<DateTime<Utc>>, bool)> = sqlx::query_as(
        "SELECT id, password_hash, is_active, failed_logins, locked_until, totp_enabled_at IS NOT NULL
           FROM users WHERE lower(username) = $1 OR lower(email) = $1",
    )
    .bind(&username)
    .fetch_optional(&state.db)
    .await?;

    let Some((user_id, hash, active, failed, locked_until, mfa)) = row else {
        auth::dummy_verify(&req.password);
        return Err(AppError::InvalidCredentials);
    };
    if locked_until.is_some_and(|t| t > Utc::now()) {
        return Err(AppError::RateLimited);
    }
    let (ok, needs_rehash) = auth::verify_password(&req.password, &hash);
    if !ok || !active {
        record_failure(&state, &meta, user_id, &username, "auth.login_failed", failed).await?;
        return Err(AppError::InvalidCredentials);
    }

    if needs_rehash {
        let new_hash = auth::hash_password(&req.password)?;
        sqlx::query("UPDATE users SET password_hash = $2 WHERE id = $1").bind(user_id).bind(new_hash).execute(&state.db).await?;
    }
    if mfa {
        // The password alone opens nothing. Failed attempts keep counting until the second factor passes.
        let token = super::mfa::issue_mfa_token(&state.config.jwt_secret, user_id)?;
        let mut res = Json(json!({ "mfa_required": true, "mfa_token": token, "expires_in": super::mfa::MFA_TOKEN_SECS })).into_response();
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        return Ok(res);
    }
    finish_login(&state, &meta, user_id, None).await
}

/// Counters reset, session started, audit written. `via` names the second factor when one was used.
pub(crate) async fn finish_login(state: &AppState, meta: &ReqMeta, user_id: Uuid, via: Option<&str>) -> Result<Response> {
    sqlx::query("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1")
        .bind(user_id)
        .execute(&state.db)
        .await?;

    let (access, refresh) = start_session(state, user_id, meta).await?;
    let user = load_me(state, user_id).await?;
    audit::record(
        state,
        None,
        Some(meta),
        Event::new("auth.login").target("user", user_id, Some(&user.username)).details(json!({ "mfa": via })),
    )
    .await;
    let body = Json(TokenRes { access_token: access, token_type: "Bearer", expires_in: state.config.access_ttl.as_secs(), user });
    Ok(with_cookie(state, body, Some(&refresh)))
}

/// A failed password or second factor: count it, and lock the account after too many.
pub(crate) async fn record_failure(state: &AppState, meta: &ReqMeta, user_id: Uuid, name: &str, action: &str, failed: i32) -> Result<()> {
    let failed = failed + 1;
    let lock = (failed >= MAX_FAILED_LOGINS).then(|| Utc::now() + Duration::minutes(LOCKOUT_MINUTES));
    sqlx::query("UPDATE users SET failed_logins = CASE WHEN $2::timestamptz IS NULL THEN $3 ELSE 0 END, locked_until = COALESCE($2, locked_until) WHERE id = $1")
        .bind(user_id)
        .bind(lock)
        .bind(failed)
        .execute(&state.db)
        .await?;
    audit::record(
        state,
        None,
        Some(meta),
        Event::new(action).target("user", user_id, Some(name)).details(json!({ "locked": lock.is_some() })),
    )
    .await;
    Ok(())
}

pub async fn refresh(State(state): State<AppState>, headers: HeaderMap) -> Result<Response> {
    let token = auth::read_cookie(&headers, REFRESH_COOKIE).filter(|t| !t.is_empty()).ok_or(AppError::Unauthorized)?;
    let new_refresh = auth::random_token();
    // Rotate atomically: the old token is invalid as soon as this commits.
    let row: Option<(Uuid, Uuid)> = sqlx::query_as(
        "UPDATE sessions s SET token_hash = $2, last_used_at = now()
           FROM users u
          WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.id = s.user_id AND u.is_active
          RETURNING s.id, s.user_id",
    )
    .bind(auth::sha256(&token))
    .bind(auth::sha256(&new_refresh))
    .fetch_optional(&state.db)
    .await?;
    let Some((sid, user_id)) = row else {
        return Ok(with_cookie(&state, AppError::Unauthorized, None));
    };
    let access = auth::issue_access_token(&state.config.jwt_secret, user_id, sid, state.config.access_ttl.as_secs() as i64)?;
    let user = load_me(&state, user_id).await?;
    let body = Json(TokenRes { access_token: access, token_type: "Bearer", expires_in: state.config.access_ttl.as_secs(), user });
    Ok(with_cookie(&state, body, Some(&new_refresh)))
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Result<Response> {
    if let Some(token) = auth::read_cookie(&headers, REFRESH_COOKIE) {
        sqlx::query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL")
            .bind(auth::sha256(&token))
            .execute(&state.db)
            .await?;
    }
    Ok(with_cookie(&state, Json(json!({ "ok": true })), None))
}

pub async fn me(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Me>> {
    Ok(Json(load_me(&state, p.user_id).await?))
}

#[derive(Deserialize)]
pub struct ProfileUpdate {
    display_name: Option<String>,
    email: Option<String>,
}

pub async fn update_me(State(state): State<AppState>, Auth(p): Auth, Json(b): Json<ProfileUpdate>) -> Result<Json<Me>> {
    auth::require_session(&p)?;
    if let Some(n) = &b.display_name {
        if n.trim().is_empty() || n.len() > 150 {
            return Err(AppError::bad("display_name must be 1-150 characters"));
        }
    }
    if let Some(e) = &b.email {
        if !e.contains('@') || e.len() > 254 {
            return Err(AppError::bad("invalid email"));
        }
    }
    sqlx::query("UPDATE users SET display_name = COALESCE($2, display_name), email = COALESCE($3, email) WHERE id = $1")
        .bind(p.user_id)
        .bind(b.display_name.map(|s| s.trim().to_string()))
        .bind(b.email.map(|s| s.trim().to_lowercase()))
        .execute(&state.db)
        .await?;
    Ok(Json(load_me(&state, p.user_id).await?))
}

#[derive(Deserialize)]
pub struct PasswordChange {
    current_password: String,
    new_password: String,
}

pub async fn change_password(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Json(b): Json<PasswordChange>,
) -> Result<Json<serde_json::Value>> {
    auth::require_session(&p)?;
    auth::validate_new_password(&b.new_password)?;
    let (hash,): (String,) = sqlx::query_as("SELECT password_hash FROM users WHERE id = $1").bind(p.user_id).fetch_one(&state.db).await?;
    if !auth::verify_password(&b.current_password, &hash).0 {
        return Err(AppError::bad("current password is incorrect"));
    }
    let new_hash = auth::hash_password(&b.new_password)?;
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1")
        .bind(p.user_id)
        .bind(new_hash)
        .execute(&mut *tx)
        .await?;
    // Sign out every device; the client logs in again.
    sqlx::query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL")
        .bind(p.user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("auth.password_changed").target("user", p.user_id, Some(&p.username))).await;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------------ sessions (devices)

#[derive(Serialize, sqlx::FromRow)]
pub struct SessionRow {
    id: Uuid,
    user_agent: String,
    ip: String,
    created_at: DateTime<Utc>,
    last_used_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
}

pub async fn list_sessions(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Vec<SessionRow>>> {
    auth::require_session(&p)?;
    let rows = sqlx::query_as(
        "SELECT id, user_agent, ip, created_at, last_used_at, expires_at FROM sessions
          WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC",
    )
    .bind(p.user_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

pub async fn revoke_session(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
) -> Result<Json<serde_json::Value>> {
    auth::require_session(&p)?;
    let r = sqlx::query("UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL")
        .bind(id)
        .bind(p.user_id)
        .execute(&state.db)
        .await?;
    if r.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    audit::record(&state, Some(&p), Some(&meta), Event::new("auth.session_revoked").target("session", id, None)).await;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------------ API keys

#[derive(Serialize, sqlx::FromRow)]
pub struct ApiKeyRow {
    id: Uuid,
    name: String,
    prefix: String,
    read_only: bool,
    expires_at: Option<DateTime<Utc>>,
    last_used_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

pub async fn list_api_keys(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Vec<ApiKeyRow>>> {
    auth::require_session(&p)?;
    let rows = sqlx::query_as(
        "SELECT id, name, prefix, read_only, expires_at, last_used_at, created_at FROM api_keys
          WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC",
    )
    .bind(p.user_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct ApiKeyCreate {
    name: String,
    #[serde(default = "yes")]
    read_only: bool,
    expires_in_days: Option<i64>,
}
fn yes() -> bool {
    true
}

pub async fn create_api_key(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Json(b): Json<ApiKeyCreate>,
) -> Result<Json<serde_json::Value>> {
    auth::require_session(&p)?;
    auth::require(&p, Privilege::ApiKeysManage)?;
    let name = b.name.trim();
    if name.is_empty() || name.len() > 100 {
        return Err(AppError::bad("name must be 1-100 characters"));
    }
    let days = b.expires_in_days.unwrap_or(90);
    if !(1..=365).contains(&days) {
        return Err(AppError::bad("expires_in_days must be 1-365"));
    }
    // Only keys that still authenticate count (same predicate as sign-in in auth.rs).
    let (count,): (i64,) = sqlx::query_as(
        "SELECT count(*) FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())",
    )
    .bind(p.user_id)
    .fetch_one(&state.db)
    .await?;
    if count >= 20 {
        return Err(AppError::bad("too many active API keys (max 20)"));
    }
    let key = format!("{API_KEY_PREFIX}{}", auth::random_token());
    let prefix: String = key.chars().take(10).collect();
    let (id,): (Uuid,) = sqlx::query_as("INSERT INTO api_keys (user_id, name, prefix, key_hash, read_only, expires_at) VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6)) RETURNING id")
        .bind(p.user_id)
        .bind(name)
        .bind(&prefix)
        .bind(auth::sha256(&key))
        .bind(b.read_only)
        .bind(days as i32)
        .fetch_one(&state.db)
        .await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("apikey.created").target("api_key", id, Some(name)).details(json!({ "read_only": b.read_only, "days": days })),
    )
    .await;
    Ok(Json(
        json!({ "id": id, "name": name, "prefix": prefix, "read_only": b.read_only, "key": key, "notice": "Store this key now; it will not be shown again." }),
    ))
}

pub async fn revoke_api_key(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
) -> Result<Json<serde_json::Value>> {
    auth::require_session(&p)?;
    let r = sqlx::query("UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL")
        .bind(id)
        .bind(p.user_id)
        .execute(&state.db)
        .await?;
    if r.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    audit::record(&state, Some(&p), Some(&meta), Event::new("apikey.revoked").target("api_key", id, None)).await;
    Ok(Json(json!({ "ok": true })))
}
