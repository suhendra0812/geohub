use sqlx::postgres::PgPool;
use uuid::Uuid;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub current_user_id: Uuid,
}
