use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use super::util::db_err;
use crate::auth::{self, AuthUser};
use crate::models::Me;
use crate::state::AppState;

const TOKEN_TTL_SECS: i64 = 60 * 60 * 24; // 24h

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    username: String,
    password: String,
}

#[derive(Serialize)]
pub struct LoginResponse {
    token: String,
    user: Me,
}

pub async fn login_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<LoginRequest>,
) -> Result<Json<LoginResponse>, (StatusCode, String)> {
    // Rate limit: 5 login attempts per minute per IP (X-Forwarded-For from traefik)
    let ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_string())
        .or_else(|| headers.get("x-real-ip").and_then(|v| v.to_str().ok()).map(|s| s.to_string()))
        .unwrap_or_else(|| "unknown".to_string());
    if !state.login_limiter.check(&ip) {
        return Err((
            StatusCode::TOO_MANY_REQUESTS,
            "too many login attempts, try again later".to_string(),
        ));
    }
    let row = sqlx::query(
        "SELECT id, password_hash, is_active FROM users WHERE username = $1",
    )
    .bind(&body.username)
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| db_err())?;

    let Some(row) = row else {
        return Err((
            StatusCode::UNAUTHORIZED,
            "invalid username or password".to_string(),
        ));
    };

    let is_active: bool = row.get(2);
    if !is_active {
        return Err((
            StatusCode::UNAUTHORIZED,
            "account is disabled".to_string(),
        ));
    }

    let password_hash: String = row.get(1);
    let valid = bcrypt::verify(&body.password, &password_hash).unwrap_or(false);
    if !valid {
        return Err((
            StatusCode::UNAUTHORIZED,
            "invalid username or password".to_string(),
        ));
    }

    let user_id: Uuid = row.get(0);
    let token =
        auth::encode_token(&state.jwt_secret, user_id, TOKEN_TTL_SECS).map_err(|e| {
            (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
        })?;

    // Record last login
    let _ = sqlx::query("UPDATE users SET last_login_at = NOW() WHERE id = $1")
        .bind(user_id)
        .execute(&state.pool)
        .await;

    Ok(Json(LoginResponse {
        token,
        user: me_from_id(&state, user_id).await?,
    }))
}

pub async fn me_handler(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
) -> Result<Json<Me>, (StatusCode, String)> {
    Ok(Json(me_from_id(&state, user_id).await?))
}

pub(crate) async fn me_from_id(
    state: &AppState,
    user_id: Uuid,
) -> Result<Me, (StatusCode, String)> {
    // Deterministic single organization: use the oldest org if multiple exist.
    let row = sqlx::query(
        "SELECT u.id, u.display_name, u.username, u.email, u.access_level,
                COALESCE(o.name, 'GeoHub') AS organization, u.created_at, COALESCE(u.last_login_at, u.updated_at)
         FROM users u
         LEFT JOIN LATERAL (SELECT name FROM organizations ORDER BY created_at ASC LIMIT 1) o ON TRUE
         WHERE u.id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| db_err())?;

    Ok(Me {
        id: row.get::<Uuid, _>(0).to_string(),
        name: row.get(1),
        username: row.get(2),
        email: row.get(3),
        access_level: row.get(4),
        organization: row.get(5),
        joined_at: row.get::<DateTime<Utc>, _>(6).to_rfc3339(),
        last_login: row.get::<DateTime<Utc>, _>(7).to_rfc3339(),
    })
}
