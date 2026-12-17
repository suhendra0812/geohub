//! Two-step sign-in with a TOTP code, and the user's own MFA settings.

use axum::{extract::State, response::Response, Json};
use chrono::{DateTime, Utc};
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use super::auth::{finish_login, record_failure};
use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::mfa;
use crate::state::AppState;

pub const MFA_TOKEN_SECS: i64 = 300;
const MFA_ISSUER: &str = "geohub-mfa";
const RECOVERY_CODES: usize = 10;
const TOTP_LABEL: &str = "GeoHub";

/// Proves the password step passed. It has its own issuer, so it can never serve as an access token.
#[derive(Serialize, Deserialize)]
struct MfaToken {
    sub: Uuid,
    iss: String,
    exp: i64,
}

pub fn issue_mfa_token(secret: &str, user_id: Uuid) -> Result<String> {
    let c = MfaToken { sub: user_id, iss: MFA_ISSUER.into(), exp: Utc::now().timestamp() + MFA_TOKEN_SECS };
    encode(&Header::default(), &c, &EncodingKey::from_secret(secret.as_bytes())).map_err(AppError::internal)
}

fn open_mfa_token(secret: &str, token: &str) -> Option<Uuid> {
    let mut v = Validation::new(Algorithm::HS256);
    v.set_issuer(&[MFA_ISSUER]);
    v.validate_aud = false;
    decode::<MfaToken>(token, &DecodingKey::from_secret(secret.as_bytes()), &v).ok().map(|d| d.claims.sub)
}

fn unavailable() -> AppError {
    AppError::Unavailable("two-step verification needs GEOHUB_SECRETS_KEY")
}

fn open_secret(state: &AppState, nonce: &[u8], sealed: &[u8]) -> Result<Vec<u8>> {
    let v = state.secrets.as_ref().ok_or_else(unavailable)?.open(nonce, sealed)?;
    hex::decode(v["s"].as_str().unwrap_or_default()).map_err(AppError::internal)
}

type SecretRow = (Option<Vec<u8>>, Option<Vec<u8>>, Option<i64>);

/// A TOTP code accepted once per 30-second step.
async fn totp_ok(state: &AppState, user_id: Uuid, row: SecretRow, code: &str) -> Result<bool> {
    let (Some(ct), Some(nonce), last) = row else { return Ok(false) };
    let secret = open_secret(state, &nonce, &ct)?;
    let Some(step) = mfa::verify(&secret, code, mfa::step_at(Utc::now().timestamp()), last) else { return Ok(false) };
    let r = sqlx::query("UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)")
        .bind(user_id)
        .bind(step)
        .execute(&state.db)
        .await?;
    Ok(r.rows_affected() == 1)
}

/// The second factor of an enrolled user: a TOTP code, else a one-time recovery code. Returns which one passed.
async fn second_factor(state: &AppState, user_id: Uuid, code: &str) -> Result<Option<&'static str>> {
    let row: Option<SecretRow> =
        sqlx::query_as("SELECT totp_secret, totp_secret_nonce, totp_last_step FROM users WHERE id = $1 AND totp_enabled_at IS NOT NULL")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?;
    let Some(row) = row else { return Ok(None) };
    let digits: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(totp_ok(state, user_id, row, &digits).await?.then_some("totp"));
    }
    let r = sqlx::query("UPDATE recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL")
        .bind(user_id)
        .bind(auth::sha256(&mfa::normalize_recovery(code)))
        .execute(&state.db)
        .await?;
    Ok((r.rows_affected() == 1).then_some("recovery"))
}

fn check_code_len(code: &str) -> Result<()> {
    if code.trim().is_empty() || code.len() > 32 {
        return Err(AppError::bad("a code is required"));
    }
    Ok(())
}

// ------------------------------------------------------------------ sign-in, second step

#[derive(Deserialize)]
pub struct VerifyReq {
    mfa_token: String,
    code: String,
}

pub async fn verify(State(state): State<AppState>, meta: ReqMeta, Json(req): Json<VerifyReq>) -> Result<Response> {
    check_code_len(&req.code)?;
    let user_id =
        open_mfa_token(&state.config.jwt_secret, &req.mfa_token).ok_or_else(|| AppError::bad("the sign-in expired; start again"))?;
    if !state.login_limiter.check(&format!("ip:{}", meta.ip)) || !state.login_limiter.check(&format!("mfa:{user_id}")) {
        return Err(AppError::RateLimited);
    }
    let (username, active, failed, locked_until): (String, bool, i32, Option<DateTime<Utc>>) =
        sqlx::query_as("SELECT username, is_active, failed_logins, locked_until FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::InvalidCredentials)?;
    if !active {
        return Err(AppError::InvalidCredentials);
    }
    if locked_until.is_some_and(|t| t > Utc::now()) {
        return Err(AppError::RateLimited);
    }
    match second_factor(&state, user_id, &req.code).await? {
        Some(via) => finish_login(&state, &meta, user_id, Some(via)).await,
        None => {
            record_failure(&state, &meta, user_id, &username, "auth.mfa_failed", failed).await?;
            Err(AppError::bad("the code is not valid"))
        }
    }
}

// ------------------------------------------------------------------ the user's own settings

pub async fn status(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Value>> {
    auth::require_session(&p)?;
    let (enabled, left): (bool, i64) = sqlx::query_as(
        "SELECT u.totp_enabled_at IS NOT NULL,
                (SELECT count(*) FROM recovery_codes r WHERE r.user_id = u.id AND r.used_at IS NULL)
           FROM users u WHERE u.id = $1",
    )
    .bind(p.user_id)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({ "available": state.secrets.is_some(), "enabled": enabled, "recovery_codes_left": left })))
}

/// Start enrollment: a fresh secret, not active until a code from the app proves it was scanned.
pub async fn setup(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Value>> {
    auth::require_session(&p)?;
    let sealer = state.secrets.as_ref().ok_or_else(unavailable)?;
    let (enabled,): (bool,) =
        sqlx::query_as("SELECT totp_enabled_at IS NOT NULL FROM users WHERE id = $1").bind(p.user_id).fetch_one(&state.db).await?;
    if enabled {
        return Err(AppError::Conflict("two-step verification is already on".into()));
    }
    let secret = mfa::new_secret();
    let (nonce, sealed) = sealer.seal(&json!({ "s": hex::encode(secret) }))?;
    sqlx::query("UPDATE users SET totp_secret = $2, totp_secret_nonce = $3, totp_last_step = NULL WHERE id = $1")
        .bind(p.user_id)
        .bind(sealed)
        .bind(nonce)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "secret": mfa::base32(&secret), "otpauth_url": mfa::otpauth_url(TOTP_LABEL, &p.username, &secret) })))
}

#[derive(Deserialize)]
pub struct CodeReq {
    code: String,
}

/// Finish enrollment. The recovery codes are shown once, here.
pub async fn enable(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<CodeReq>) -> Result<Json<Value>> {
    auth::require_session(&p)?;
    check_code_len(&b.code)?;
    if !state.login_limiter.check(&format!("mfa:{}", p.user_id)) {
        return Err(AppError::RateLimited);
    }
    let row: Option<SecretRow> = sqlx::query_as(
        "SELECT totp_secret, totp_secret_nonce, totp_last_step FROM users
          WHERE id = $1 AND totp_enabled_at IS NULL AND totp_secret IS NOT NULL",
    )
    .bind(p.user_id)
    .fetch_optional(&state.db)
    .await?;
    let (Some(ct), Some(nonce), _) = row.ok_or_else(|| AppError::bad("start the setup first"))? else {
        return Err(AppError::bad("start the setup first"));
    };
    let secret = open_secret(&state, &nonce, &ct)?;
    let step =
        mfa::verify(&secret, &b.code, mfa::step_at(Utc::now().timestamp()), None).ok_or_else(|| AppError::bad("the code is not valid"))?;
    let codes: Vec<String> = (0..RECOVERY_CODES).map(|_| mfa::new_recovery_code()).collect();
    let mut tx = state.db.begin().await?;
    sqlx::query("UPDATE users SET totp_enabled_at = now(), totp_last_step = $2 WHERE id = $1")
        .bind(p.user_id)
        .bind(step)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM recovery_codes WHERE user_id = $1").bind(p.user_id).execute(&mut *tx).await?;
    for c in &codes {
        sqlx::query("INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1, $2)")
            .bind(p.user_id)
            .bind(auth::sha256(&mfa::normalize_recovery(c)))
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("auth.mfa_enabled").target("user", p.user_id, Some(&p.username))).await;
    Ok(Json(json!({ "recovery_codes": codes })))
}

#[derive(Deserialize)]
pub struct DisableReq {
    password: String,
    code: String,
}

/// Turn it off again; needs the password and a code, so a stolen session cannot do it alone.
pub async fn disable(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<DisableReq>) -> Result<Json<Value>> {
    auth::require_session(&p)?;
    check_code_len(&b.code)?;
    if !state.login_limiter.check(&format!("mfa:{}", p.user_id)) {
        return Err(AppError::RateLimited);
    }
    let (hash,): (String,) = sqlx::query_as("SELECT password_hash FROM users WHERE id = $1").bind(p.user_id).fetch_one(&state.db).await?;
    if !auth::verify_password(&b.password, &hash).0 {
        return Err(AppError::bad("current password is incorrect"));
    }
    if second_factor(&state, p.user_id, &b.code).await?.is_none() {
        return Err(AppError::bad("the code is not valid"));
    }
    clear(&state, p.user_id).await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("auth.mfa_disabled").target("user", p.user_id, Some(&p.username))).await;
    Ok(Json(json!({ "ok": true })))
}

/// Remove the secret and every recovery code. Also what an admin does for a user who lost the device.
pub async fn clear(state: &AppState, user_id: Uuid) -> Result<()> {
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE users SET totp_secret = NULL, totp_secret_nonce = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM recovery_codes WHERE user_id = $1").bind(user_id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mfa_token_is_not_an_access_token_and_back() {
        let secret = "x".repeat(32);
        let u = Uuid::new_v4();
        let t = issue_mfa_token(&secret, u).unwrap();
        assert_eq!(open_mfa_token(&secret, &t), Some(u));
        assert_eq!(open_mfa_token(&"y".repeat(32), &t), None);
        // An access token carries another issuer and must not open the second step.
        let access = auth::issue_access_token(&secret, u, Uuid::new_v4(), 60).unwrap();
        assert_eq!(open_mfa_token(&secret, &access), None);
    }
}
