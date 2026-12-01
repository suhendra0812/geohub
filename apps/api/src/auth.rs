//! Credentials and request authentication.
//!
//! * Passwords: Argon2id (legacy bcrypt hashes are verified once and upgraded).
//! * Access tokens: short-lived HS256 JWT (default 15 min) carrying only `sub`
//!   and a session id. The user, role, teams and privileges are re-read on
//!   every request, so revocations and role changes apply immediately.
//! * Refresh tokens: 256-bit opaque, rotated on use, SHA-256 stored per
//!   session/device, delivered as an `HttpOnly; Secure; SameSite=Strict` cookie.
//! * API keys: `ghk_` + 256-bit opaque, SHA-256 stored, optionally read-only.

use std::net::SocketAddr;

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{ConnectInfo, FromRequestParts, OptionalFromRequestParts},
    http::{header, request::Parts, HeaderMap},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Utc;
use geohub_policy::{effective_privileges, Credential, Principal, Role, ViewerCtx};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::{AppError, Result};
use crate::state::AppState;

const ISSUER: &str = "geohub";
pub const API_KEY_PREFIX: &str = "ghk_";
pub const REFRESH_COOKIE: &str = "geohub_refresh";

// ------------------------------------------------------------------ passwords

pub fn hash_password(password: &str) -> Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default().hash_password(password.as_bytes(), &salt).map(|h| h.to_string()).map_err(AppError::internal)
}

/// Returns `(valid, needs_rehash)`.
pub fn verify_password(password: &str, stored: &str) -> (bool, bool) {
    if stored.starts_with("$2") {
        return (bcrypt::verify(password, stored).unwrap_or(false), true);
    }
    match PasswordHash::new(stored) {
        Ok(h) => (Argon2::default().verify_password(password.as_bytes(), &h).is_ok(), false),
        Err(_) => (false, false),
    }
}

pub fn validate_new_password(password: &str) -> Result<()> {
    if password.chars().count() < 10 {
        return Err(AppError::bad("password must be at least 10 characters"));
    }
    if password.len() > 256 {
        return Err(AppError::bad("password too long"));
    }
    Ok(())
}

/// A constant-cost dummy verification so unknown usernames take as long as
/// wrong passwords (prevents user enumeration by timing).
pub fn dummy_verify(password: &str) {
    static DUMMY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let h = DUMMY.get_or_init(|| hash_password("geohub-timing-equaliser").unwrap_or_default());
    let _ = verify_password(password, h);
}

// ------------------------------------------------------------------ opaque tokens

pub fn random_token() -> String {
    let mut buf = [0u8; 32];
    getrandom::fill(&mut buf).expect("OS RNG unavailable");
    URL_SAFE_NO_PAD.encode(buf)
}

pub fn sha256(s: &str) -> Vec<u8> {
    Sha256::digest(s.as_bytes()).to_vec()
}

// ------------------------------------------------------------------ JWT

#[derive(Debug, Serialize, Deserialize)]
struct Claims {
    sub: Uuid,
    sid: Uuid,
    iat: i64,
    exp: i64,
    iss: String,
}

pub fn issue_access_token(secret: &str, user_id: Uuid, session_id: Uuid, ttl_secs: i64) -> Result<String> {
    let now = Utc::now().timestamp();
    let claims = Claims { sub: user_id, sid: session_id, iat: now, exp: now + ttl_secs, iss: ISSUER.into() };
    encode(&Header::default(), &claims, &EncodingKey::from_secret(secret.as_bytes())).map_err(AppError::internal)
}

fn decode_access_token(secret: &str, token: &str) -> Option<Claims> {
    let mut v = Validation::new(jsonwebtoken::Algorithm::HS256);
    v.set_issuer(&[ISSUER]);
    v.validate_aud = false;
    v.leeway = 5;
    decode::<Claims>(token, &DecodingKey::from_secret(secret.as_bytes()), &v).ok().map(|d| d.claims)
}

// ------------------------------------------------------------------ request helpers

/// Best-effort client IP. `X-Forwarded-For` is honoured only with TRUST_PROXY.
pub fn client_ip(parts_headers: &HeaderMap, connect: Option<SocketAddr>, trust_proxy: bool) -> String {
    if trust_proxy {
        if let Some(ip) = parts_headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(',').next())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return ip.to_string();
        }
    }
    connect.map(|a| a.ip().to_string()).unwrap_or_else(|| "unknown".into())
}

/// Request metadata used for audit and rate limiting.
#[derive(Clone, Debug)]
pub struct ReqMeta {
    pub ip: String,
    pub user_agent: String,
}

impl FromRequestParts<AppState> for ReqMeta {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self> {
        let connect = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0);
        Ok(ReqMeta {
            ip: client_ip(&parts.headers, connect, state.config.trust_proxy),
            user_agent: parts.headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").chars().take(200).collect(),
        })
    }
}

// ------------------------------------------------------------------ extractors

/// Authenticated caller (401 otherwise).
pub struct Auth(pub Principal);

/// Optional authentication: anonymous requests are allowed, invalid
/// credentials are still rejected (never silently downgraded).
pub struct MaybeAuth(pub Option<Principal>);

impl FromRequestParts<AppState> for Auth {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self> {
        match resolve(parts, state).await? {
            Some(p) => Ok(Auth(p)),
            None => Err(AppError::Unauthorized),
        }
    }
}

impl OptionalFromRequestParts<AppState> for Auth {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Option<Self>> {
        Ok(resolve(parts, state).await?.map(Auth))
    }
}

impl FromRequestParts<AppState> for MaybeAuth {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self> {
        Ok(MaybeAuth(resolve(parts, state).await?))
    }
}

fn bearer(parts: &Parts) -> Option<String> {
    if let Some(h) = parts.headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        return h.strip_prefix("Bearer ").map(|s| s.trim().to_string());
    }
    // Tiles/downloads are fetched by MapLibre/<a> tags that cannot set headers;
    // allow `?access_token=` for GET only.
    if parts.method == axum::http::Method::GET {
        if let Some(q) = parts.uri.query() {
            for pair in q.split('&') {
                if let Some(v) = pair.strip_prefix("access_token=") {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

#[derive(sqlx::FromRow)]
struct PrincipalRow {
    id: Uuid,
    username: String,
    org_id: Uuid,
    role: String,
    privileges_granted: Vec<String>,
    privileges_revoked: Vec<String>,
    teams: Vec<Uuid>,
}

const PRINCIPAL_SQL: &str = "SELECT u.id, u.username, u.org_id, u.role, u.privileges_granted, u.privileges_revoked,
        COALESCE(ARRAY(SELECT team_id FROM team_members tm WHERE tm.user_id = u.id), '{}') AS teams
   FROM users u WHERE u.id = $1 AND u.is_active";

async fn resolve(parts: &Parts, state: &AppState) -> Result<Option<Principal>> {
    let Some(token) = bearer(parts) else { return Ok(None) };

    let (user_id, credential) = if let Some(_rest) = token.strip_prefix(API_KEY_PREFIX) {
        let row: Option<(Uuid, Uuid, bool)> = sqlx::query_as(
            "UPDATE api_keys SET last_used_at = now()
              WHERE key_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
              RETURNING id, user_id, read_only",
        )
        .bind(sha256(&token))
        .fetch_optional(&state.db)
        .await?;
        let (key_id, user_id, read_only) = row.ok_or(AppError::Unauthorized)?;
        (user_id, Credential::ApiKey { id: key_id, read_only })
    } else {
        let claims = decode_access_token(&state.config.jwt_secret, &token).ok_or(AppError::Unauthorized)?;
        // Session must still be live: logout / "sign out everywhere" take effect
        // immediately instead of waiting for the JWT to expire.
        let live: Option<(i32,)> =
            sqlx::query_as("SELECT 1 FROM sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()")
                .bind(claims.sid)
                .bind(claims.sub)
                .fetch_optional(&state.db)
                .await?;
        if live.is_none() {
            return Err(AppError::Unauthorized);
        }
        (claims.sub, Credential::Session)
    };

    let row: PrincipalRow = sqlx::query_as(PRINCIPAL_SQL).bind(user_id).fetch_optional(&state.db).await?.ok_or(AppError::Unauthorized)?;
    Ok(Some(principal_from_row(row, credential)))
}

/// The principal of an active user, for work done on their behalf without a
/// request (scheduled imports). `None` when the user is gone or inactive.
pub async fn principal_for_user(state: &AppState, user_id: Uuid) -> Result<Option<Principal>> {
    let row: Option<PrincipalRow> = sqlx::query_as(PRINCIPAL_SQL).bind(user_id).fetch_optional(&state.db).await?;
    Ok(row.map(|r| principal_from_row(r, Credential::Session)))
}

fn principal_from_row(row: PrincipalRow, credential: Credential) -> Principal {
    let role: Role = row.role.parse().unwrap_or(Role::Viewer);
    Principal {
        user_id: row.id,
        username: row.username,
        org_id: row.org_id,
        role,
        teams: row.teams,
        privileges: effective_privileges(role, &row.privileges_granted, &row.privileges_revoked),
        credential,
    }
}

pub fn viewer_ctx(p: Option<&Principal>) -> ViewerCtx {
    match p {
        None => ViewerCtx::default(),
        Some(p) => ViewerCtx { id: Some(p.user_id), username: Some(p.username.clone()), org_id: Some(p.org_id), teams: p.teams.clone() },
    }
}

pub fn require(p: &Principal, privilege: geohub_policy::Privilege) -> Result<()> {
    if p.has(privilege) {
        Ok(())
    } else {
        Err(AppError::Forbidden("missing privilege"))
    }
}

/// Reject API-key callers on endpoints that manage credentials.
pub fn require_session(p: &Principal) -> Result<()> {
    if p.is_api_key() {
        Err(AppError::Forbidden("not allowed with an API key"))
    } else {
        Ok(())
    }
}

pub fn read_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v.to_string())
}

pub fn refresh_cookie(value: &str, max_age_secs: i64, secure: bool) -> String {
    format!(
        "{REFRESH_COOKIE}={value}; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age={max_age_secs}{}",
        if secure { "; Secure" } else { "" }
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2_roundtrip_and_bcrypt_upgrade() {
        let h = hash_password("correct horse battery").unwrap();
        assert_eq!(verify_password("correct horse battery", &h), (true, false));
        assert!(!verify_password("wrong", &h).0);
        let legacy = bcrypt::hash("geohub2024", 4).unwrap();
        assert_eq!(verify_password("geohub2024", &legacy), (true, true));
    }

    #[test]
    fn jwt_roundtrip() {
        let secret = "x".repeat(32);
        let (u, s) = (Uuid::new_v4(), Uuid::new_v4());
        let t = issue_access_token(&secret, u, s, 60).unwrap();
        let c = decode_access_token(&secret, &t).unwrap();
        assert_eq!((c.sub, c.sid), (u, s));
        assert!(decode_access_token(&"y".repeat(32), &t).is_none());
        let expired = issue_access_token(&secret, u, s, -120).unwrap();
        assert!(decode_access_token(&secret, &expired).is_none());
    }

    #[test]
    fn tokens_are_unique_and_long() {
        let (a, b) = (random_token(), random_token());
        assert_ne!(a, b);
        assert_eq!(a.len(), 43);
    }

    #[test]
    fn cookie_parsing() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, "a=1; geohub_refresh=abc; b=2".parse().unwrap());
        assert_eq!(read_cookie(&h, REFRESH_COOKIE).as_deref(), Some("abc"));
    }
}
