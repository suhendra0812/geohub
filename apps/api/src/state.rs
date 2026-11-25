use sqlx::postgres::PgPool;

use crate::rate_limit::RateLimiter;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub jwt_secret: String,
    pub app_version: String,
    pub db_schema_version: String,
    pub login_limiter: RateLimiter,
    pub ogc_limiter: RateLimiter,
}
