use axum::http::StatusCode;

pub const DB_ERR: (StatusCode, &'static str) =
    (StatusCode::INTERNAL_SERVER_ERROR, "database error");

pub fn db_err() -> (StatusCode, String) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        "database error".to_string(),
    )
}
