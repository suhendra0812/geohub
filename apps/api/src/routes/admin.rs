//! Organization profile, member administration, audit log, activity feed and
//! notifications.

use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Utc};
use geohub_policy::{effective_privileges, Credential, Principal, Privilege, Role};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;

// ------------------------------------------------------------------ organization

#[derive(Serialize, sqlx::FromRow)]
pub struct OrgOut {
    id: Uuid,
    slug: String,
    name: String,
    description: String,
    settings: Value,
    storage_quota_bytes: i64,
    storage_used_bytes: i64,
    member_count: i64,
    asset_count: i64,
    team_count: i64,
    created_at: DateTime<Utc>,
}

pub async fn org(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<OrgOut>> {
    let row = sqlx::query_as(
        "SELECT o.id, o.slug, o.name, o.description, o.settings, o.storage_quota_bytes, o.storage_used_bytes,
                (SELECT count(*) FROM users WHERE org_id = o.id AND is_active) AS member_count,
                (SELECT count(*) FROM assets WHERE org_id = o.id) AS asset_count,
                (SELECT count(*) FROM teams WHERE org_id = o.id) AS team_count,
                o.created_at
           FROM organizations o WHERE o.id = $1",
    )
    .bind(p.org_id)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(row))
}

#[derive(Deserialize)]
pub struct OrgIn {
    name: Option<String>,
    description: Option<String>,
    settings: Option<Value>,
}

pub async fn update_org(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<OrgIn>) -> Result<Json<OrgOut>> {
    auth::require(&p, Privilege::OrgAdmin)?;
    if b.name.as_ref().is_some_and(|n| n.trim().is_empty() || n.len() > 150) || b.settings.as_ref().is_some_and(|s| !s.is_object()) {
        return Err(AppError::bad("invalid organization fields"));
    }
    sqlx::query("UPDATE organizations SET name = COALESCE($2, name), description = COALESCE($3, description), settings = COALESCE($4, settings) WHERE id = $1")
        .bind(p.org_id)
        .bind(b.name.as_deref().map(str::trim))
        .bind(&b.description)
        .bind(&b.settings)
        .execute(&state.db)
        .await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("org.updated").target("org", p.org_id, None)).await;
    org(State(state), Auth(p)).await
}

// ------------------------------------------------------------------ members

#[derive(Serialize, sqlx::FromRow)]
pub struct MemberOut {
    id: Uuid,
    username: String,
    display_name: String,
    email: String,
    role: String,
    privileges_granted: Vec<String>,
    privileges_revoked: Vec<String>,
    is_active: bool,
    locked: bool,
    mfa_enabled: bool,
    last_login_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    asset_count: i64,
}

const MEMBER_COLUMNS: &str = "u.id, u.username, u.display_name, u.email, u.role, u.privileges_granted, u.privileges_revoked, u.is_active,
    (u.totp_enabled_at IS NOT NULL) AS mfa_enabled,
    COALESCE(u.locked_until > now(), FALSE) AS locked, u.last_login_at, u.created_at,
    (SELECT count(*) FROM assets a WHERE a.owner_id = u.id) AS asset_count";

/// Directory of org members. Everyone may list (needed for sharing pickers);
/// emails and privilege details are only shown to user admins.
pub async fn members(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Vec<Value>>> {
    let rows: Vec<MemberOut> =
        sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {MEMBER_COLUMNS} FROM users u WHERE u.org_id = $1 ORDER BY u.display_name")))
            .bind(p.org_id)
            .fetch_all(&state.db)
            .await?;
    let admin = p.has(Privilege::UsersAdmin);
    Ok(Json(
        rows.into_iter()
            .filter(|m| admin || m.is_active)
            .map(|m| {
                if admin {
                    serde_json::to_value(m).unwrap_or_default()
                } else {
                    json!({ "id": m.id, "username": m.username, "display_name": m.display_name, "role": m.role, "is_active": m.is_active, "asset_count": m.asset_count })
                }
            })
            .collect(),
    ))
}

#[derive(Deserialize)]
pub struct MemberCreate {
    username: String,
    email: String,
    display_name: String,
    password: String,
    #[serde(default = "default_role")]
    role: String,
}
fn default_role() -> String {
    "member".into()
}

pub async fn create_member(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Json(b): Json<MemberCreate>,
) -> Result<Json<Value>> {
    auth::require(&p, Privilege::UsersAdmin)?;
    let role: Role = b.role.parse().map_err(|_| AppError::bad("invalid role"))?;
    auth::validate_new_password(&b.password)?;
    if !b.email.contains('@') || b.display_name.trim().is_empty() {
        return Err(AppError::bad("email and display_name are required"));
    }
    let hash = auth::hash_password(&b.password)?;
    let (id,): (Uuid,) = sqlx::query_as(
        "INSERT INTO users (org_id, username, email, display_name, password_hash, role) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
    )
    .bind(p.org_id)
    .bind(b.username.trim())
    .bind(b.email.trim().to_lowercase())
    .bind(b.display_name.trim())
    .bind(hash)
    .bind(role.as_str())
    .fetch_one(&state.db)
    .await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("user.created").target("user", id, Some(b.username.trim())).details(json!({ "role": role })),
    )
    .await;
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize)]
pub struct MemberUpdate {
    role: Option<String>,
    is_active: Option<bool>,
    privileges_granted: Option<Vec<String>>,
    privileges_revoked: Option<Vec<String>>,
    unlock: Option<bool>,
    password: Option<String>,
    /// For a user who lost the device and the recovery codes: removes two-step verification and signs them out.
    reset_mfa: Option<bool>,
}

pub async fn update_member(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<MemberUpdate>,
) -> Result<Json<Value>> {
    auth::require(&p, Privilege::UsersAdmin)?;
    auth::require_session(&p)?;
    let (org_id, username, current_role): (Uuid, String, String) = sqlx::query_as("SELECT org_id, username, role FROM users WHERE id = $1")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)?;
    if org_id != p.org_id {
        return Err(AppError::NotFound);
    }
    if id == p.user_id && (b.is_active == Some(false) || b.role.as_deref().is_some_and(|r| r != "admin")) {
        return Err(AppError::bad("you cannot demote or deactivate yourself"));
    }
    if let Some(r) = &b.role {
        r.parse::<Role>().map_err(|_| AppError::bad("invalid role"))?;
    }
    for list in [&b.privileges_granted, &b.privileges_revoked].into_iter().flatten() {
        if let Some(bad) = list.iter().find(|s| s.parse::<Privilege>().is_err()) {
            return Err(AppError::bad(format!("unknown privilege: {bad}")));
        }
    }
    // Never leave the organization without an active admin.
    if current_role == "admin" && (b.role.as_deref().is_some_and(|r| r != "admin") || b.is_active == Some(false)) {
        let (admins,): (i64,) =
            sqlx::query_as("SELECT count(*) FROM users WHERE org_id = $1 AND role = 'admin' AND is_active AND id <> $2")
                .bind(org_id)
                .bind(id)
                .fetch_one(&state.db)
                .await?;
        if admins == 0 {
            return Err(AppError::bad("the organization needs at least one active admin"));
        }
    }
    let hash = match &b.password {
        Some(pw) => {
            auth::validate_new_password(pw)?;
            Some(auth::hash_password(pw)?)
        }
        None => None,
    };
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE users SET role = COALESCE($2, role), is_active = COALESCE($3, is_active),
                privileges_granted = COALESCE($4, privileges_granted), privileges_revoked = COALESCE($5, privileges_revoked),
                locked_until = CASE WHEN $6 THEN NULL ELSE locked_until END,
                failed_logins = CASE WHEN $6 THEN 0 ELSE failed_logins END,
                password_hash = COALESCE($7, password_hash)
          WHERE id = $1",
    )
    .bind(id)
    .bind(&b.role)
    .bind(b.is_active)
    .bind(&b.privileges_granted)
    .bind(&b.privileges_revoked)
    .bind(b.unlock.unwrap_or(false))
    .bind(&hash)
    .execute(&mut *tx)
    .await?;
    // Deactivation or a password reset signs the user out everywhere and revokes keys.
    if b.is_active == Some(false) || hash.is_some() {
        sqlx::query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL").bind(id).execute(&mut *tx).await?;
    }
    if b.is_active == Some(false) {
        sqlx::query("UPDATE api_keys SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL").bind(id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    if b.reset_mfa == Some(true) {
        super::mfa::clear(&state, id).await?;
        sqlx::query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL").bind(id).execute(&state.db).await?;
        audit::record(&state, Some(&p), Some(&meta), Event::new("auth.mfa_reset").target("user", id, Some(&username))).await;
    }
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("user.updated").target("user", id, Some(&username)).details(json!({
            "role": b.role, "is_active": b.is_active, "granted": b.privileges_granted, "revoked": b.privileges_revoked,
            "unlock": b.unlock, "password_reset": hash.is_some(), "reset_mfa": b.reset_mfa
        })),
    )
    .await;
    Ok(Json(json!({ "ok": true })))
}

/// Build a principal for another user (admin "view as" / access preview).
pub async fn principal_for(state: &AppState, user_id: Uuid) -> Result<Principal> {
    #[derive(sqlx::FromRow)]
    struct Row {
        username: String,
        org_id: Uuid,
        role: String,
        privileges_granted: Vec<String>,
        privileges_revoked: Vec<String>,
        teams: Vec<Uuid>,
    }
    let r: Row = sqlx::query_as(
        "SELECT username, org_id, role, privileges_granted, privileges_revoked,
                COALESCE(ARRAY(SELECT team_id FROM team_members WHERE user_id = u.id), '{}') AS teams
           FROM users u WHERE id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    let role: Role = r.role.parse().unwrap_or(Role::Viewer);
    Ok(Principal {
        user_id,
        username: r.username,
        org_id: r.org_id,
        role,
        teams: r.teams,
        privileges: effective_privileges(role, &r.privileges_granted, &r.privileges_revoked),
        credential: Credential::Session,
    })
}

pub async fn privileges_catalog() -> Json<Value> {
    Json(json!({
        "privileges": Privilege::ALL.iter().map(|p| p.as_str()).collect::<Vec<_>>(),
        "roles": Role::ALL.iter().map(|r| json!({ "role": r.as_str(), "privileges": r.default_privileges().iter().map(|p| p.as_str()).collect::<Vec<_>>() })).collect::<Vec<_>>(),
    }))
}

// ------------------------------------------------------------------ audit & activity

#[derive(Serialize, sqlx::FromRow)]
pub struct AuditOut {
    id: i64,
    actor_id: Option<Uuid>,
    actor_name: String,
    credential: String,
    action: String,
    target_type: Option<String>,
    target_id: Option<Uuid>,
    target_name: Option<String>,
    ip: Option<String>,
    details: Value,
    created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct AuditQuery {
    action: Option<String>,
    actor: Option<Uuid>,
    target: Option<Uuid>,
    before: Option<i64>,
    limit: Option<i64>,
}

pub async fn audit_log(State(state): State<AppState>, Auth(p): Auth, Query(q): Query<AuditQuery>) -> Result<Json<Vec<AuditOut>>> {
    auth::require(&p, Privilege::AuditRead)?;
    let rows = sqlx::query_as(
        "SELECT id, actor_id, actor_name, credential, action, target_type, target_id, target_name, ip, details, created_at
           FROM audit_log
          WHERE (org_id = $1 OR (org_id IS NULL AND actor_id IS NULL AND target_id IN (SELECT id FROM users WHERE org_id = $1)))
            AND ($2::text IS NULL OR action LIKE $2 || '%')
            AND ($3::uuid IS NULL OR actor_id = $3)
            AND ($4::uuid IS NULL OR target_id = $4)
            AND ($5::bigint IS NULL OR id < $5)
          ORDER BY id DESC LIMIT $6",
    )
    .bind(p.org_id)
    .bind(&q.action)
    .bind(q.actor)
    .bind(q.target)
    .bind(q.before)
    .bind(q.limit.unwrap_or(100).clamp(1, 500))
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

/// Human-friendly activity feed: content events on assets the caller can see.
pub async fn activity(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Value>> {
    let (uid, org, admin, teams) = crate::acl::visible_binds(Some(&p));
    let sql = format!(
        "SELECT l.id, l.actor_name AS user, l.action, COALESCE(l.target_name, '') AS target, COALESCE(a.asset_type, l.target_type, '') AS target_type, l.created_at AS timestamp
           FROM audit_log l JOIN assets a ON a.id = l.target_id
          WHERE l.org_id = $2 AND l.action IN ('asset.created','asset.updated','asset.shared','features.replaced','features.synced','asset.file_uploaded')
            AND {}
          ORDER BY l.id DESC LIMIT 50",
        crate::acl::VISIBLE_SQL
    );
    #[derive(Serialize, sqlx::FromRow)]
    struct Row {
        id: i64,
        user: String,
        action: String,
        target: String,
        target_type: String,
        timestamp: DateTime<Utc>,
    }
    let rows: Vec<Row> = sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(uid).bind(org).bind(admin).bind(&teams).fetch_all(&state.db).await?;
    Ok(Json(json!(rows)))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct NotificationOut {
    id: Uuid,
    message: String,
    link: Option<String>,
    read: bool,
    created_at: DateTime<Utc>,
}

pub async fn notifications(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Vec<NotificationOut>>> {
    let rows = sqlx::query_as(
        "SELECT id, message, link, read, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50",
    )
    .bind(p.user_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

pub async fn read_notifications(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Value>> {
    sqlx::query("UPDATE notifications SET read = TRUE WHERE user_id = $1 AND NOT read").bind(p.user_id).execute(&state.db).await?;
    Ok(Json(json!({ "ok": true })))
}
