use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use geohub_policy::{Principal, Privilege};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::audit::{self, Event};
use crate::auth::{self, Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;

#[derive(Serialize, sqlx::FromRow)]
pub struct TeamOut {
    id: Uuid,
    name: String,
    description: String,
    access: String,
    open: bool,
    tags: Vec<String>,
    owner_id: Option<Uuid>,
    owner: Option<String>,
    member_count: i64,
    asset_count: i64,
    joined: bool,
    my_role: Option<String>,
    created: DateTime<Utc>,
}

const TEAM_COLUMNS: &str = "t.id, t.name, t.description, t.access, t.open, t.tags, t.owner_id,
    (SELECT display_name FROM users WHERE id = t.owner_id) AS owner,
    (SELECT count(*) FROM team_members m WHERE m.team_id = t.id) AS member_count,
    (SELECT count(*) FROM asset_shares s WHERE s.principal_type = 'team' AND s.principal_id = t.id) AS asset_count,
    EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = t.id AND m.user_id = $1) AS joined,
    (SELECT role FROM team_members m WHERE m.team_id = t.id AND m.user_id = $1) AS my_role,
    t.created_at AS created";

pub async fn list(State(state): State<AppState>, Auth(p): Auth) -> Result<Json<Vec<TeamOut>>> {
    let sql = format!(
        "SELECT {TEAM_COLUMNS} FROM teams t
          WHERE t.org_id = $2 AND (t.access <> 'private' OR $3 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = t.id AND m.user_id = $1))
          ORDER BY t.name"
    );
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(p.user_id)
        .bind(p.org_id)
        .bind(p.has(Privilege::OrgAdmin))
        .fetch_all(&state.db)
        .await?;
    Ok(Json(rows))
}

async fn load(state: &AppState, p: &Principal, id: Uuid) -> Result<TeamOut> {
    let sql = format!(
        "SELECT {TEAM_COLUMNS} FROM teams t WHERE t.id = $2 AND t.org_id = $3
           AND (t.access <> 'private' OR $4 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = t.id AND m.user_id = $1))"
    );
    sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(p.user_id)
        .bind(id)
        .bind(p.org_id)
        .bind(p.has(Privilege::OrgAdmin))
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)
}

fn can_manage(p: &Principal, t: &TeamOut) -> bool {
    !p.is_read_only() && (t.my_role.as_deref() == Some("manager") || t.owner_id == Some(p.user_id) || p.has(Privilege::OrgAdmin))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct MemberOut {
    user_id: Uuid,
    username: String,
    display_name: String,
    role: String,
    joined_at: DateTime<Utc>,
}

pub async fn get(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let team = load(&state, &p, id).await?;
    let members: Vec<MemberOut> = sqlx::query_as(
        "SELECT u.id AS user_id, u.username, u.display_name, m.role, m.joined_at
           FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1 ORDER BY m.role DESC, u.display_name",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let manage = can_manage(&p, &team);
    Ok(Json(json!({ "team": team, "members": members, "can_manage": manage })))
}

#[derive(Deserialize)]
pub struct TeamIn {
    name: Option<String>,
    description: Option<String>,
    access: Option<String>,
    open: Option<bool>,
    tags: Option<Vec<String>>,
}

fn validate(b: &TeamIn, creating: bool) -> Result<()> {
    match &b.name {
        Some(n) if n.trim().is_empty() || n.chars().count() > 150 => return Err(AppError::bad("name must be 1-150 characters")),
        None if creating => return Err(AppError::bad("name is required")),
        _ => {}
    }
    if b.access.as_deref().is_some_and(|a| !["private", "org", "public"].contains(&a)) {
        return Err(AppError::bad("access must be private, org or public"));
    }
    if b.description.as_ref().is_some_and(|d| d.len() > 5000) || b.tags.as_ref().is_some_and(|t| t.len() > 20) {
        return Err(AppError::bad("description or tags too long"));
    }
    Ok(())
}

pub async fn create(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<TeamIn>) -> Result<Json<TeamOut>> {
    auth::require(&p, Privilege::TeamCreate)?;
    validate(&b, true)?;
    let mut tx = state.db.begin().await?;
    let (id,): (Uuid,) = sqlx::query_as(
        "INSERT INTO teams (org_id, name, description, access, open, owner_id, tags) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
    )
    .bind(p.org_id)
    .bind(b.name.as_deref().unwrap_or_default().trim())
    .bind(b.description.as_deref().unwrap_or_default())
    .bind(b.access.as_deref().unwrap_or("org"))
    .bind(b.open.unwrap_or(false))
    .bind(p.user_id)
    .bind(b.tags.clone().unwrap_or_default())
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1,$2,'manager')")
        .bind(id)
        .bind(p.user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let team = load(&state, &p, id).await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("team.created").target("team", id, Some(&team.name))).await;
    Ok(Json(team))
}

pub async fn update(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<TeamIn>,
) -> Result<Json<TeamOut>> {
    validate(&b, false)?;
    let team = load(&state, &p, id).await?;
    if !can_manage(&p, &team) {
        return Err(AppError::Forbidden("team manager required"));
    }
    sqlx::query(
        "UPDATE teams SET name = COALESCE($2, name), description = COALESCE($3, description), access = COALESCE($4, access),
                open = COALESCE($5, open), tags = COALESCE($6, tags) WHERE id = $1",
    )
    .bind(id)
    .bind(b.name.as_deref().map(str::trim))
    .bind(&b.description)
    .bind(&b.access)
    .bind(b.open)
    .bind(&b.tags)
    .execute(&state.db)
    .await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("team.updated").target("team", id, Some(&team.name))).await;
    Ok(Json(load(&state, &p, id).await?))
}

pub async fn delete(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    let team = load(&state, &p, id).await?;
    if !(team.owner_id == Some(p.user_id) || p.has(Privilege::OrgAdmin)) || p.is_read_only() {
        return Err(AppError::Forbidden("only the team owner or an admin can delete a team"));
    }
    sqlx::query("DELETE FROM teams WHERE id = $1").bind(id).execute(&state.db).await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("team.deleted").target("team", id, Some(&team.name))).await;
    Ok(Json(json!({ "ok": true })))
}

pub async fn join(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<TeamOut>> {
    auth::require_session(&p)?;
    let team = load(&state, &p, id).await?;
    if !team.open && !p.has(Privilege::OrgAdmin) {
        return Err(AppError::Forbidden("this team is closed; ask a manager to add you"));
    }
    sqlx::query("INSERT INTO team_members (team_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
        .bind(id)
        .bind(p.user_id)
        .execute(&state.db)
        .await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("team.joined").target("team", id, Some(&team.name))).await;
    Ok(Json(load(&state, &p, id).await?))
}

pub async fn leave(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    auth::require_session(&p)?;
    let team = load(&state, &p, id).await?;
    sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2").bind(id).bind(p.user_id).execute(&state.db).await?;
    audit::record(&state, Some(&p), Some(&meta), Event::new("team.left").target("team", id, Some(&team.name))).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct MemberIn {
    user_id: Uuid,
    #[serde(default)]
    role: Option<String>,
}

pub async fn put_member(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<MemberIn>,
) -> Result<Json<Value>> {
    let team = load(&state, &p, id).await?;
    if !can_manage(&p, &team) {
        return Err(AppError::Forbidden("team manager required"));
    }
    let role = b.role.as_deref().unwrap_or("member");
    if role != "member" && role != "manager" {
        return Err(AppError::bad("role must be member or manager"));
    }
    let same_org: Option<(bool,)> =
        sqlx::query_as("SELECT org_id = $2 FROM users WHERE id = $1").bind(b.user_id).bind(p.org_id).fetch_optional(&state.db).await?;
    if !same_org.is_some_and(|r| r.0) {
        return Err(AppError::bad("user not found in this organization"));
    }
    sqlx::query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role")
        .bind(id)
        .bind(b.user_id)
        .bind(role)
        .execute(&state.db)
        .await?;
    sqlx::query("INSERT INTO notifications (user_id, message, link) VALUES ($1, $2, '/teams')")
        .bind(b.user_id)
        .bind(format!("You were added to team \"{}\" as {}", team.name, role))
        .execute(&state.db)
        .await
        .ok();
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("team.member_set").target("team", id, Some(&team.name)).details(json!({ "user_id": b.user_id, "role": role })),
    )
    .await;
    Ok(Json(json!({ "ok": true })))
}

pub async fn remove_member(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path((id, uid)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    let team = load(&state, &p, id).await?;
    if !can_manage(&p, &team) {
        return Err(AppError::Forbidden("team manager required"));
    }
    sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2").bind(id).bind(uid).execute(&state.db).await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("team.member_removed").target("team", id, Some(&team.name)).details(json!({ "user_id": uid })),
    )
    .await;
    Ok(Json(json!({ "ok": true })))
}
