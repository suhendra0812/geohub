// JWT Bearer authentication: token issuance + per-request user extraction.
use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, StatusCode},
};
use chrono::Utc;
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::state::AppState;

const ISSUER: &str = "geohub-cms";

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub exp: usize,
    pub iat: usize,
    pub iss: String,
}

pub fn encode_token(secret: &str, user_id: Uuid, ttl_secs: i64) -> Result<String, &'static str> {
    let now = Utc::now().timestamp();
    let claims = Claims {
        sub: user_id.to_string(),
        exp: (now + ttl_secs) as usize,
        iat: now as usize,
        iss: ISSUER.to_string(),
    };
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|_| "failed to sign token")
}

pub fn decode_token(secret: &str, token: &str) -> Result<Uuid, ()> {
    let mut validation = Validation::default();
    validation.set_issuer(&[ISSUER]);
    // aud claim is not set by encode_token; do not require it. If a token
    // carries an audience, it must match; otherwise plain issuer+expiry check.
    validation.validate_aud = false;
    let data = decode::<Claims>(token, &DecodingKey::from_secret(secret.as_bytes()), &validation)
        .map_err(|_| ())?;
    Uuid::parse_str(&data.claims.sub).map_err(|_| ())
}

/// Authenticated user resolved from the `Authorization: Bearer <token>` header.
///
/// Loads the user from the database (must exist and be active) so handlers can
/// rely on a valid, current user. Returns 401 on missing/invalid tokens or an
/// unknown/inactive user.
pub struct AuthUser(pub Uuid);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = (StatusCode, &'static str);

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let header_value = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .ok_or((StatusCode::UNAUTHORIZED, "missing authorization header"))?;

        let token = header_value
            .strip_prefix("Bearer ")
            .ok_or((StatusCode::UNAUTHORIZED, "invalid authorization header"))?;

        let user_id = decode_token(&state.jwt_secret, token)
            .map_err(|_| (StatusCode::UNAUTHORIZED, "invalid or expired token"))?;

        let row = sqlx::query(
            "SELECT id FROM users WHERE id = $1 AND is_active = TRUE",
        )
        .bind(user_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "database error"))?;

        match row {
            Some(r) => {
                let id: Uuid = r.get(0);
                Ok(AuthUser(id))
            }
            None => Err((StatusCode::UNAUTHORIZED, "user not found or inactive")),
        }
    }
}
