//! Bridges the pure policy model (`geohub-policy`) with the database.

use chrono::{DateTime, Utc};
use geohub_policy::{
    asset_permission, data_access, AssetFacts, Bind, DataAccess, Permission, PolicyRule, Principal, RowScope, Share, SharePrincipal,
    SqlCtx, Visibility,
};
use sqlx::{postgres::PgArguments, Postgres};
use uuid::Uuid;

use crate::auth::viewer_ctx;
use crate::error::{AppError, Result};
use crate::state::AppState;

#[derive(Debug, Clone, sqlx::FromRow)]
#[allow(dead_code)]
pub struct AssetHead {
    pub id: Uuid,
    pub org_id: Uuid,
    pub owner_id: Option<Uuid>,
    pub asset_type: String,
    pub title: String,
    pub access: String,
    pub storage_key: Option<String>,
    pub size_bytes: i64,
    pub content_type: Option<String>,
    /// A dataset imported from a data source (`config.import`): read-only.
    pub imported: bool,
}

pub async fn load_shares(state: &AppState, asset_id: Uuid) -> Result<Vec<Share>> {
    let rows: Vec<(String, Uuid, String, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT principal_type, principal_id, permission, expires_at FROM asset_shares WHERE asset_id = $1")
            .bind(asset_id)
            .fetch_all(&state.db)
            .await?;
    let now = Utc::now();
    Ok(rows
        .into_iter()
        .filter_map(|(t, id, perm, exp)| {
            let principal = match t.as_str() {
                "user" => SharePrincipal::User(id),
                "team" => SharePrincipal::Team(id),
                _ => return None,
            };
            Some(Share { principal, permission: perm.parse().ok()?, expired: exp.is_some_and(|e| e <= now) })
        })
        .collect())
}

/// Load an asset and the caller's permission. Assets the caller cannot see are
/// reported as 404 so their existence is not disclosed.
pub async fn asset_with_permission(state: &AppState, p: Option<&Principal>, asset_id: Uuid) -> Result<(AssetHead, Permission)> {
    let head: AssetHead = sqlx::query_as(
        "SELECT id, org_id, owner_id, asset_type, title, access, storage_key, size_bytes, content_type, (config ? 'import') AS imported
           FROM assets WHERE id = $1",
    )
    .bind(asset_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    let facts = AssetFacts {
        owner_id: head.owner_id,
        org_id: head.org_id,
        visibility: head.access.parse().unwrap_or(Visibility::Private),
        shares: load_shares(state, asset_id).await?,
    };
    let perm = asset_permission(p, &facts);
    if perm == Permission::None {
        return Err(AppError::NotFound);
    }
    Ok((head, perm))
}

pub async fn require_permission(
    state: &AppState,
    p: Option<&Principal>,
    asset_id: Uuid,
    min: Permission,
) -> Result<(AssetHead, Permission)> {
    let (head, perm) = asset_with_permission(state, p, asset_id).await?;
    if perm < min {
        return Err(AppError::Forbidden(match min {
            Permission::Manage => "manage permission required",
            Permission::Edit => "edit permission required",
            _ => "access denied",
        }));
    }
    Ok((head, perm))
}

pub async fn load_rules(state: &AppState, asset_id: Uuid) -> Result<Vec<PolicyRule>> {
    let rows: Vec<(serde_json::Value,)> = sqlx::query_as("SELECT rule FROM asset_policies WHERE asset_id = $1 ORDER BY created_at")
        .bind(asset_id)
        .fetch_all(&state.db)
        .await?;
    // A stored rule that no longer parses is skipped, which only narrows access.
    Ok(rows.into_iter().filter_map(|(v,)| serde_json::from_value(v).ok()).collect())
}

pub async fn dataset_access(state: &AppState, p: Option<&Principal>, asset_id: Uuid) -> Result<(AssetHead, DataAccess)> {
    let (head, perm) = asset_with_permission(state, p, asset_id).await?;
    if head.asset_type != "dataset" && head.asset_type != "form" {
        return Err(AppError::bad("asset is not a dataset"));
    }
    let rules = if perm == Permission::Manage { Vec::new() } else { load_rules(state, asset_id).await? };
    let mut access = data_access(p, perm, &rules);
    if head.imported {
        access.write_rows = geohub_policy::RowScope::None;
    }
    Ok((head, access))
}

pub const READ_ONLY_IMPORT: &str = "this dataset is imported from a data source and is read-only";

/// Refuses writes to datasets imported from a data source (they mirror it).
pub fn ensure_writable(head: &AssetHead) -> Result<()> {
    if head.imported {
        return Err(AppError::Conflict(READ_ONLY_IMPORT.into()));
    }
    Ok(())
}

/// SQL predicate that mirrors [`geohub_policy::asset_permission`] `>= View`
/// for listings. Uses binds `$1` user id, `$2` org id, `$3` is content admin,
/// `$4` team ids. Table alias must be `a`.
pub const VISIBLE_SQL: &str = "(a.access = 'public' OR ($1::uuid IS NOT NULL AND (
        (a.access = 'org' AND a.org_id = $2)
     OR a.owner_id = $1
     OR ($3 AND a.org_id = $2)
     OR EXISTS (SELECT 1 FROM asset_shares s WHERE s.asset_id = a.id
                  AND (s.expires_at IS NULL OR s.expires_at > now())
                  AND ((s.principal_type = 'user' AND s.principal_id = $1)
                    OR (s.principal_type = 'team' AND s.principal_id = ANY($4)))))))";

pub fn visible_binds(p: Option<&Principal>) -> (Option<Uuid>, Option<Uuid>, bool, Vec<Uuid>) {
    match p {
        None => (None, None, false, vec![]),
        Some(p) => (Some(p.user_id), Some(p.org_id), p.is_content_admin_of(p.org_id), p.teams.clone()),
    }
}

/// A compiled row predicate plus its binds, numbered from `first_param`.
pub struct RowPredicate {
    pub sql: String,
    pub binds: Vec<Bind>,
}

pub fn row_predicate(scope: &RowScope, p: Option<&Principal>, props: &str, geom: &str, first_param: usize) -> RowPredicate {
    match scope {
        RowScope::All => RowPredicate { sql: "TRUE".into(), binds: vec![] },
        RowScope::None => RowPredicate { sql: "FALSE".into(), binds: vec![] },
        RowScope::Filter(f) => {
            let viewer = viewer_ctx(p);
            let mut ctx = SqlCtx::new(props, geom, &viewer, first_param);
            let sql = f.to_sql(&mut ctx);
            RowPredicate { sql: format!("COALESCE({sql}, FALSE)"), binds: ctx.binds }
        }
    }
}

pub fn bind_all_as<'q, O>(
    mut q: sqlx::query::QueryAs<'q, Postgres, O, PgArguments>,
    binds: &'q [Bind],
) -> sqlx::query::QueryAs<'q, Postgres, O, PgArguments> {
    for b in binds {
        q = match b {
            Bind::Text(t) => q.bind(t.as_deref()),
            Bind::TextArray(a) => q.bind(a.as_slice()),
            Bind::Float(f) => q.bind(*f),
        };
    }
    q
}
