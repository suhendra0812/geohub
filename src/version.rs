use sqlx::PgPool;

/// Application version resolved at compile time from Cargo.toml.
/// Overridden at runtime by the `APP_VERSION` env var when present.
pub fn app_version() -> &'static str {
    match option_env!("APP_VERSION") {
        Some(v) if !v.is_empty() => v,
        _ => env!("CARGO_PKG_VERSION"),
    }
}

/// Database schema version. Bump this constant whenever schema.sql changes,
/// and insert a corresponding row into the `schema_versions` table.
pub const DB_SCHEMA_VERSION: &str = "0.2.0";

/// Returns the currently applied DB schema version from the database, or `None`
/// if the `schema_versions` table does not exist yet (i.e. first boot before
/// schema.sql runs).
pub async fn applied_db_version(pool: &PgPool) -> Option<String> {
    sqlx::query_scalar::<_, String>(
        "SELECT version FROM schema_versions ORDER BY applied_at DESC LIMIT 1",
    )
    .fetch_optional(pool)
    .await
    .unwrap_or(None)
}

/// Upserts the current schema version into the `schema_versions` table.
pub async fn apply_db_version(pool: &PgPool) {
    let _ = sqlx::query(
        "INSERT INTO schema_versions (version, description)
         VALUES ($1, 'Applied by backend startup')
         ON CONFLICT (version) DO NOTHING",
    )
    .bind(DB_SCHEMA_VERSION)
    .execute(pool)
    .await;
}
