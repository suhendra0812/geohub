//! Relations between datasets (1:N): a spatial parent such as hydrants and a
//! child *table* (a dataset with `config.geometry_type = "none"`) such as
//! inspections. Each child record stores the parent feature id in the field
//! named `child_key`; that field carries `"relation": "<id>"` in the child
//! schema so the schema editor keeps it locked.
//!
//! Related records are always read and written with the **child's** own
//! permission and policies. A user whose column policy hides the key does not
//! see the relation at all.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use geohub_policy::{Permission, Principal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{Auth, MaybeAuth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;

/// Geometry types a dataset may declare; `"none"` marks a table.
pub const GEOMETRY_TYPES: &[&str] = &["none", "Point", "LineString", "Polygon", "MultiPoint", "MultiLineString", "MultiPolygon"];

/// A table is a dataset without geometry.
pub(crate) fn is_table(config: &Value) -> bool {
    config.get("geometry_type").and_then(Value::as_str) == Some("none")
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub(crate) struct Relation {
    pub id: Uuid,
    pub parent_id: Uuid,
    pub child_id: Uuid,
    pub name: String,
    pub child_key: String,
}

const REL_COLUMNS: &str = "id, parent_id, child_id, name, child_key";

pub(crate) async fn child_relations(db: impl sqlx::PgExecutor<'_>, child_id: Uuid) -> Result<Vec<Relation>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {REL_COLUMNS} FROM asset_relations WHERE child_id = $1 ORDER BY created_at")))
        .bind(child_id)
        .fetch_all(db)
        .await?)
}

pub(crate) async fn parent_relations(db: impl sqlx::PgExecutor<'_>, parent_id: Uuid) -> Result<Vec<Relation>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {REL_COLUMNS} FROM asset_relations WHERE parent_id = $1 ORDER BY created_at")))
        .bind(parent_id)
        .fetch_all(db)
        .await?)
}

/// Whether the caller can see relation `r` at all: view on both assets, and
/// the child key not hidden by the caller's column policy on the child.
pub(crate) async fn relation_visible(state: &AppState, p: Option<&Principal>, r: &Relation) -> bool {
    if acl::asset_with_permission(state, p, r.parent_id).await.is_err() {
        return false;
    }
    match acl::dataset_access(state, p, r.child_id).await {
        Ok((_, access)) => access.can_read() && access.fields.allows(&r.child_key),
        Err(_) => false,
    }
}

/// Re-applies relation markers to a child's schema after its config was
/// replaced (clients do not send the marker). Fails when the key field is gone.
pub(crate) async fn remark(tx: &mut Transaction<'_, Postgres>, child_id: Uuid) -> Result<()> {
    for r in child_relations(&mut **tx, child_id).await? {
        let n = sqlx::query(
            "UPDATE assets SET config = jsonb_set(config, '{schema}', (
                    SELECT jsonb_agg(CASE WHEN f->>'name' = $2 THEN f || jsonb_build_object('relation', $3::text) ELSE f END ORDER BY i)
                      FROM jsonb_array_elements(config->'schema') WITH ORDINALITY AS e(f, i)))
              WHERE id = $1 AND jsonb_typeof(config->'schema') = 'array'
                AND EXISTS (SELECT 1 FROM jsonb_array_elements(config->'schema') f WHERE f->>'name' = $2)",
        )
        .bind(child_id)
        .bind(&r.child_key)
        .bind(r.id)
        .execute(&mut **tx)
        .await?
        .rows_affected();
        if n == 0 {
            return Err(AppError::bad(format!("{:?} is the key of relation {:?}; remove the relation first", r.child_key, r.name)));
        }
    }
    Ok(())
}

/// Message for any key that may not be written. It is the same whether the
/// parent feature does not exist, is deleted, or is outside the writer's
/// scope, so the check cannot be used to probe parent features.
pub(crate) fn key_message(key: &str, parent_title: &str) -> String {
    format!("{key} does not point to a {parent_title} feature you can see")
}

/// A row whose relation key may not be written.
pub(crate) struct KeyFailure {
    /// 0-based index into the rows passed to [`check_keys`].
    pub row: usize,
    pub message: String,
}

/// Checks the relation keys of child rows about to be written. `rows` holds
/// each row's id and its **effective** properties after the write. A key equal
/// to the row's latest history snapshot (in this child dataset) is unchanged
/// and not re-checked, so inspections of a deleted hydrant stay editable.
/// Otherwise the key must be null (only when the field is nullable) or the
/// canonical (lowercase, hyphenated) id of a live parent feature the writer
/// can read. Returns the first failing row.
pub(crate) async fn check_keys(
    state: &AppState,
    tx: &mut Transaction<'_, Postgres>,
    p: Option<&Principal>,
    child_id: Uuid,
    rows: &[(Uuid, &Map<String, Value>)],
) -> Result<Option<KeyFailure>> {
    let rels = child_relations(&mut **tx, child_id).await?;
    if rels.is_empty() || rows.is_empty() {
        return Ok(None);
    }
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(child_id).fetch_one(&mut **tx).await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    for r in rels {
        // The parent's title is named only to writers who can see the parent.
        let parent_title = match acl::asset_with_permission(state, p, r.parent_id).await {
            Ok((head, _)) => head.title,
            Err(_) => "parent".to_string(),
        };
        let msg = key_message(&r.child_key, &parent_title);
        let fail = |row: usize| Ok(Some(KeyFailure { row, message: msg.clone() }));
        let nullable = config
            .get("schema")
            .and_then(Value::as_array)
            .and_then(|a| a.iter().find(|f| f["name"] == r.child_key.as_str()))
            .is_none_or(|f| f.get("nullable").and_then(Value::as_bool).unwrap_or(true));
        let stored: Vec<(Uuid, Option<String>)> = sqlx::query_as(
            "SELECT DISTINCT ON (feature_id) feature_id, props ->> $2 FROM feature_history
              WHERE feature_id = ANY($1) AND asset_id = $3 ORDER BY feature_id, version DESC",
        )
        .bind(&ids)
        .bind(&r.child_key)
        .bind(child_id)
        .fetch_all(&mut **tx)
        .await?;
        let stored: std::collections::HashMap<Uuid, Option<String>> = stored.into_iter().collect();

        let mut wanted: Vec<(usize, Uuid)> = Vec::new();
        for (i, (id, props)) in rows.iter().enumerate() {
            let new = props.get(&r.child_key).filter(|v| !v.is_null());
            let new_text = new.map(|v| v.as_str().map(String::from).unwrap_or_else(|| v.to_string()));
            if stored.get(id).is_some_and(|old| *old == new_text) {
                continue; // unchanged
            }
            match new {
                None if nullable => {}
                None => return fail(i),
                // Only the canonical form links (reads compare text), so other UUID spellings are refused.
                Some(v) => match v.as_str().and_then(|s| Uuid::parse_str(s).ok().filter(|u| u.hyphenated().to_string() == s)) {
                    Some(u) => wanted.push((i, u)),
                    None => return fail(i),
                },
            }
        }
        if wanted.is_empty() {
            continue;
        }
        let Ok((_, access)) = acl::dataset_access(state, p, r.parent_id).await else {
            return fail(wanted[0].0);
        };
        if !access.can_read() {
            return fail(wanted[0].0);
        }
        let pred = acl::row_predicate(&access.read_rows, p, "f.props", "f.geom", 3);
        let sql = format!("SELECT f.id FROM features f WHERE f.asset_id = $1 AND f.id = ANY($2) AND NOT f.deleted AND {}", pred.sql);
        let want: Vec<Uuid> = wanted.iter().map(|w| w.1).collect();
        let q = sqlx::query_as::<_, (Uuid,)>(sqlx::AssertSqlSafe(sql)).bind(r.parent_id).bind(&want);
        let found: std::collections::HashSet<Uuid> =
            acl::bind_all_as(q, &pred.binds).fetch_all(&mut **tx).await?.into_iter().map(|x| x.0).collect();
        if let Some((i, _)) = wanted.iter().find(|(_, u)| !found.contains(u)) {
            return fail(*i);
        }
    }
    Ok(None)
}

/// `GET /api/assets/{id}/relations/{rid}/counts` — `{ "<parent fid>": n }`
/// over child rows the caller can read, for parents the caller can read.
pub async fn counts(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, Path((id, rid)): Path<(Uuid, Uuid)>) -> Result<Json<Value>> {
    let r = parent_relations(&state.db, id).await?.into_iter().find(|r| r.id == rid).ok_or(AppError::NotFound)?;
    if !relation_visible(&state, p.as_ref(), &r).await {
        return Err(AppError::NotFound);
    }
    let (_, child) = acl::dataset_access(&state, p.as_ref(), r.child_id).await?;
    let (_, parent) = acl::dataset_access(&state, p.as_ref(), r.parent_id).await?;
    if !parent.can_read() {
        return Ok(Json(json!({})));
    }
    // $1 child, $2 parent, $3 key, then child policy binds, then parent policy binds.
    let cp = acl::row_predicate(&child.read_rows, p.as_ref(), "c.props", "c.geom", 4);
    let pp = acl::row_predicate(&parent.read_rows, p.as_ref(), "f.props", "f.geom", 4 + cp.binds.len());
    let sql = format!(
        "SELECT COALESCE(jsonb_object_agg(k, n), '{{}}'::jsonb) FROM (
           SELECT c.props ->> $3 AS k, count(*) AS n FROM features c
            WHERE c.asset_id = $1 AND NOT c.deleted AND {}
              AND c.props ->> $3 IN (SELECT f.id::text FROM features f WHERE f.asset_id = $2 AND NOT f.deleted AND {})
            GROUP BY 1) x",
        cp.sql, pp.sql
    );
    let q = sqlx::query_as::<_, (Value,)>(sqlx::AssertSqlSafe(sql)).bind(r.child_id).bind(r.parent_id).bind(&r.child_key);
    let q = acl::bind_all_as(q, &cp.binds);
    let (v,) = acl::bind_all_as(q, &pp.binds).fetch_one(&state.db).await?;
    Ok(Json(v))
}

/// Parents (visible to the caller) of each table in `ids`.
pub(crate) async fn visible_parents(
    state: &AppState,
    p: Option<&Principal>,
    ids: &[Uuid],
) -> Result<std::collections::HashMap<Uuid, Vec<Uuid>>> {
    let mut out: std::collections::HashMap<Uuid, Vec<Uuid>> = std::collections::HashMap::new();
    if ids.is_empty() {
        return Ok(out);
    }
    let (uid, org, admin, teams) = acl::visible_binds(p);
    let sql = format!(
        "SELECT r.child_id, r.parent_id FROM asset_relations r JOIN assets a ON a.id = r.parent_id
          WHERE r.child_id = ANY($5) AND {} ORDER BY r.created_at",
        acl::VISIBLE_SQL
    );
    let rows: Vec<(Uuid, Uuid)> =
        sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(uid).bind(org).bind(admin).bind(&teams).bind(ids).fetch_all(&state.db).await?;
    for (child, parent) in rows {
        out.entry(child).or_default().push(parent);
    }
    Ok(out)
}

/// Child tables of `parent` that a package action (`include_related`) may
/// touch: those the caller manages. The others are reported as skipped, with
/// their title only when the caller can see them.
pub(crate) async fn package_targets(state: &AppState, p: &Principal, parent: Uuid) -> Result<(Vec<acl::AssetHead>, Vec<Value>)> {
    let mut targets = Vec::new();
    let mut skipped = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for r in parent_relations(&state.db, parent).await? {
        if !seen.insert(r.child_id) {
            continue;
        }
        match acl::asset_with_permission(state, Some(p), r.child_id).await {
            Ok((head, Permission::Manage)) => targets.push(head),
            Ok((head, _)) => skipped.push(json!({ "id": head.id, "title": head.title })),
            Err(_) => skipped.push(json!({ "id": r.child_id, "title": null })),
        }
    }
    Ok((targets, skipped))
}

/// The `related` member of a package action's response.
pub(crate) fn package_json(targets: &[acl::AssetHead], skipped: Vec<Value>) -> Value {
    json!({ "applied": targets.iter().map(|t| t.id).collect::<Vec<_>>(), "skipped": skipped })
}

/// `<parent title slug>_id`: lowercase ASCII, other characters collapsed to `_`.
fn default_key(title: &str) -> String {
    let mut s = String::new();
    for ch in title.chars() {
        if ch.is_ascii_alphanumeric() {
            s.push(ch.to_ascii_lowercase());
        } else if !s.ends_with('_') {
            s.push('_');
        }
    }
    let s: String = s.trim_matches('_').chars().take(40).collect();
    let s = s.trim_end_matches('_');
    if s.is_empty() || s.starts_with(|c: char| c.is_ascii_digit()) {
        "parent_id".into()
    } else {
        format!("{s}_id")
    }
}

fn relation_json(r: &Relation, role: &str, other_id: Uuid, other_title: &str, other_geom: Option<String>) -> Value {
    json!({
        "id": r.id, "name": r.name, "role": role, "child_key": r.child_key,
        "other": { "id": other_id, "title": other_title, "geometry_type": other_geom },
    })
}

async fn title_and_geom(state: &AppState, id: Uuid) -> Result<(String, Option<String>)> {
    Ok(sqlx::query_as("SELECT title, config->>'geometry_type' FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?)
}

/// `GET /api/assets/{id}/relations`
pub async fn list(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, Path(id): Path<Uuid>) -> Result<Json<Vec<Value>>> {
    acl::asset_with_permission(&state, p.as_ref(), id).await?;
    let mut out = Vec::new();
    for (role, rels) in [("parent", parent_relations(&state.db, id).await?), ("child", child_relations(&state.db, id).await?)] {
        for r in rels {
            if !relation_visible(&state, p.as_ref(), &r).await {
                continue;
            }
            let other = if role == "parent" { r.child_id } else { r.parent_id };
            let (title, geom) = title_and_geom(&state, other).await?;
            out.push(relation_json(&r, role, other, &title, geom));
        }
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
pub struct RelationIn {
    child_id: Uuid,
    name: String,
    child_key: Option<String>,
}

/// `POST /api/assets/{id}/relations` — `{id}` is the parent.
pub async fn create(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<RelationIn>,
) -> Result<Json<Value>> {
    let (parent, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let (child, _) = acl::require_permission(&state, Some(&p), b.child_id, Permission::Manage).await?;
    if parent.asset_type != "dataset" || child.asset_type != "dataset" {
        return Err(AppError::bad("relations link two datasets"));
    }
    if parent.org_id != child.org_id {
        return Err(AppError::bad("both datasets must belong to the same organization"));
    }
    if parent.id == child.id {
        return Err(AppError::bad("a dataset cannot be related to itself"));
    }
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(AppError::bad("name must be 1-120 characters"));
    }
    let (pcfg,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
    let (ccfg,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(child.id).fetch_one(&state.db).await?;
    if is_table(&pcfg) {
        return Err(AppError::bad("the parent must be a spatial dataset, not a table"));
    }
    if !is_table(&ccfg) {
        return Err(AppError::bad("the child must be a table (a dataset without geometry)"));
    }
    if child.imported {
        return Err(AppError::bad("an imported dataset cannot be a related table (its rows come from the data source)"));
    }
    let key =
        b.child_key.as_deref().map(str::trim).filter(|k| !k.is_empty()).map(String::from).unwrap_or_else(|| default_key(&parent.title));
    if !crate::routes::schema::valid_new_name(&key) {
        return Err(AppError::bad(format!("invalid key name {key:?}: use letters, digits and _ (not starting with a digit)")));
    }
    let exists = ccfg
        .get("schema")
        .and_then(Value::as_array)
        .is_some_and(|a| a.iter().any(|f| f["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(&key))));
    if exists {
        return Err(AppError::Conflict(format!("field {key:?} already exists in {:?}", child.title)));
    }
    // Values already stored under the key would count as unchanged and never be checked.
    let (used,): (bool,) = sqlx::query_as("SELECT EXISTS (SELECT 1 FROM features WHERE asset_id = $1 AND props ? $2)")
        .bind(child.id)
        .bind(&key)
        .fetch_one(&state.db)
        .await?;
    if used {
        return Err(AppError::Conflict(format!("rows in {:?} already use the property {key:?}; choose another key name", child.title)));
    }

    let mut tx = state.db.begin().await?;
    let r: Relation = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "INSERT INTO asset_relations (org_id, parent_id, child_id, name, child_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING {REL_COLUMNS}"
    )))
    .bind(parent.org_id)
    .bind(id)
    .bind(child.id)
    .bind(name)
    .bind(&key)
    .bind(p.user_id)
    .fetch_one(&mut *tx)
    .await?;
    let field = json!({ "name": key, "alias": name, "dataType": "text", "nullable": true, "relation": r.id });
    sqlx::query(
        "UPDATE assets SET config = jsonb_set(config, '{schema}',
                CASE WHEN jsonb_typeof(config->'schema') = 'array' THEN config->'schema' ELSE '[]'::jsonb END || jsonb_build_array($2::jsonb))
          WHERE id = $1",
    )
    .bind(child.id)
    .bind(&field)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("relation.created")
            .target("asset", id, Some(&parent.title))
            .details(json!({ "parent_id": id, "child_id": child.id, "child_key": key })),
    )
    .await;
    let (title, geom) = title_and_geom(&state, child.id).await?;
    Ok(Json(relation_json(&r, "parent", child.id, &title, geom)))
}

/// `DELETE /api/assets/{id}/relations/{rid}` — records are kept; the key
/// field becomes an ordinary field (trigger `asset_relations_unmark`).
pub async fn delete(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path((id, rid)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode> {
    let (parent, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let r: Relation = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "DELETE FROM asset_relations WHERE id = $1 AND parent_id = $2 RETURNING {REL_COLUMNS}"
    )))
    .bind(rid)
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound)?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("relation.deleted")
            .target("asset", id, Some(&parent.title))
            .details(json!({ "parent_id": id, "child_id": r.child_id, "child_key": r.child_key })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_key_slugs_titles() {
        assert_eq!(default_key("Hidran 9a8b"), "hidran_9a8b_id");
        assert_eq!(default_key("  Jaringan Pipa (2024) "), "jaringan_pipa_2024_id");
        assert_eq!(default_key("Ćmentarz"), "mentarz_id");
        assert_eq!(default_key("123"), "parent_id");
        assert_eq!(default_key("!!!"), "parent_id");
    }
}
