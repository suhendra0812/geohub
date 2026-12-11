//! Dataset schema management (ArcGIS "Data → Fields" style).
//!
//! The schema lives in `assets.config.schema` (what forms, tables and the field
//! app read). Changing it here keeps the stored features and the row/field
//! policies consistent in one transaction:
//!
//! * **add**    — schema only; existing features simply have no value yet.
//! * **rename** — the property key is renamed on every feature and in policies.
//! * **drop**   — the property is removed from every feature and from policy
//!   field lists. Refused while a policy *row filter* uses the field, because
//!   dropping it would silently widen access.
//! * **retype** — values are converted in place; refused (with a count) when
//!   some values cannot be converted.
//! * **required** — refused while features still lack a value.
//!
//! Every touched feature gets a new version/seq, so offline clients pull the change.

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::{
    extract::{Path, State},
    Json,
};
use geohub_policy::{Permission, PolicyRule, MAX_FIELD_LEN};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::acl;
use crate::audit::{self, Event};
use crate::auth::{Auth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;

pub const DATA_TYPES: &[&str] = &["text", "integer", "decimal", "boolean", "date"];
pub(crate) const MAX_FIELDS: usize = 300;
const MAX_CODES: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Domain {
    /// Pick-list of allowed values.
    Coded { values: Vec<CodedValue> },
    /// Numeric range (inclusive).
    Range { min: Option<f64>, max: Option<f64> },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CodedValue {
    pub code: Value,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FieldDef {
    pub name: String,
    #[serde(default)]
    pub alias: String,
    #[serde(rename = "dataType", default = "default_type")]
    pub data_type: String,
    #[serde(default = "yes")]
    pub nullable: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(rename = "defaultValue", default, skip_serializing_if = "Option::is_none")]
    pub default_value: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<Domain>,
    /// Set on the key field of a relation (see `routes::relations`); locked
    /// against rename, retype and drop while the relation exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relation: Option<Uuid>,
}

fn default_type() -> String {
    "text".into()
}
fn yes() -> bool {
    true
}

#[derive(Serialize, Default)]
pub struct FieldStats {
    non_null: i64,
    distinct: i64,
    /// JSON types seen: number / string / boolean / object / array
    types: BTreeMap<String, i64>,
    /// Up to 50 distinct values (enough to seed a pick-list).
    sample: Vec<Value>,
}

#[derive(Serialize)]
pub struct SchemaOut {
    fields: Vec<FieldDef>,
    feature_count: i64,
    stats: BTreeMap<String, FieldStats>,
    /// Properties present in the data but not described in the schema.
    unregistered: Vec<String>,
    /// field → names of policies whose row filter uses it (cannot be dropped)
    filtered_by: BTreeMap<String, Vec<String>>,
    geometry_type: Option<String>,
}

/// Older schemas used other type names; map them onto the five supported types.
fn normalize_type(t: &str) -> String {
    match t.to_ascii_lowercase().as_str() {
        "string" | "str" | "varchar" | "" => "text",
        "int" | "integer" | "bigint" | "smallint" | "long" => "integer",
        "number" | "numeric" | "float" | "double" | "real" | "decimal" => "decimal",
        "bool" | "boolean" => "boolean",
        "datetime" | "timestamp" | "date" => "date",
        _ => "text",
    }
    .to_string()
}

pub(crate) fn read_schema(config: &Value) -> Vec<FieldDef> {
    config
        .get("schema")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|f| serde_json::from_value::<FieldDef>(f.clone()).ok())
                .map(|mut f| {
                    f.data_type = normalize_type(&f.data_type);
                    f
                })
                .collect()
        })
        .unwrap_or_default()
}

async fn require_dataset(state: &AppState, p: &geohub_policy::Principal, id: Uuid) -> Result<Value> {
    let (head, _) = acl::require_permission(state, Some(p), id, Permission::Manage).await?;
    if head.asset_type != "dataset" && head.asset_type != "form" {
        return Err(AppError::bad("schemas apply to datasets and forms only"));
    }
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
    Ok(config)
}

async fn load_policies(db: impl sqlx::PgExecutor<'_>, id: Uuid) -> Result<Vec<(Uuid, String, PolicyRule)>> {
    let rows: Vec<(Uuid, String, Value)> =
        sqlx::query_as("SELECT id, name, rule FROM asset_policies WHERE asset_id = $1").bind(id).fetch_all(db).await?;
    Ok(rows.into_iter().filter_map(|(i, n, r)| serde_json::from_value(r).ok().map(|r| (i, n, r))).collect())
}

pub async fn get(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<SchemaOut>> {
    let config = require_dataset(&state, &p, id).await?;
    let fields = read_schema(&config);

    #[derive(sqlx::FromRow)]
    struct Row {
        key: String,
        non_null: i64,
        distinct: i64,
        types: Value,
        sample: Value,
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT e.key,
                count(*) FILTER (WHERE jsonb_typeof(e.value) <> 'null') AS non_null,
                count(DISTINCT e.value) FILTER (WHERE jsonb_typeof(e.value) <> 'null') AS distinct,
                COALESCE((SELECT jsonb_object_agg(t, n) FROM (
                    SELECT jsonb_typeof(e2.value) AS t, count(*) AS n
                      FROM features f2, jsonb_each(f2.props) e2
                     WHERE f2.asset_id = $1 AND NOT f2.deleted AND e2.key = e.key AND jsonb_typeof(e2.value) <> 'null'
                     GROUP BY 1) tt), '{}'::jsonb) AS types,
                COALESCE((SELECT jsonb_agg(v) FROM (
                    SELECT DISTINCT e3.value AS v
                      FROM features f3, jsonb_each(f3.props) e3
                     WHERE f3.asset_id = $1 AND NOT f3.deleted AND e3.key = e.key AND jsonb_typeof(e3.value) <> 'null'
                     LIMIT 50) ss), '[]'::jsonb) AS sample
           FROM features f, jsonb_each(f.props) e
          WHERE f.asset_id = $1 AND NOT f.deleted
          GROUP BY e.key
          ORDER BY e.key",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let (feature_count,): (i64,) =
        sqlx::query_as("SELECT count(*) FROM features WHERE asset_id = $1 AND NOT deleted").bind(id).fetch_one(&state.db).await?;

    let known: HashSet<&str> = fields.iter().map(|f| f.name.as_str()).collect();
    let unregistered = rows.iter().map(|r| r.key.clone()).filter(|k| !known.contains(k.as_str()) && !k.starts_with("__")).collect();
    let stats = rows
        .into_iter()
        .map(|r| {
            let types =
                r.types.as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap_or(0))).collect()).unwrap_or_default();
            let sample = r.sample.as_array().cloned().unwrap_or_default();
            (r.key, FieldStats { non_null: r.non_null, distinct: r.distinct, types, sample })
        })
        .collect();
    let mut filtered_by: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (_, name, rule) in load_policies(&state.db, id).await? {
        for f in &fields {
            if rule.filters_on(&f.name) {
                filtered_by.entry(f.name.clone()).or_default().push(name.clone());
            }
        }
    }
    let geometry_type = config.get("geometry_type").and_then(Value::as_str).map(String::from);
    Ok(Json(SchemaOut { fields, feature_count, stats, unregistered, filtered_by, geometry_type }))
}

#[derive(Deserialize)]
pub struct Rename {
    from: String,
    to: String,
}

#[derive(Deserialize)]
pub struct SchemaIn {
    /// The complete new schema (after renames), in display order.
    fields: Vec<FieldDef>,
    #[serde(default)]
    renames: Vec<Rename>,
    #[serde(default)]
    drops: Vec<String>,
}

/// Names of new/renamed fields: letters, digits and underscore, not starting with a digit.
pub(crate) fn valid_new_name(n: &str) -> bool {
    let mut c = n.chars();
    matches!(c.next(), Some(ch) if ch.is_ascii_alphabetic() || ch == '_')
        && c.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
        && n.len() <= MAX_FIELD_LEN
        && !n.starts_with("__")
}

pub(crate) fn valid_existing_name(n: &str) -> bool {
    !n.trim().is_empty() && n.len() <= MAX_FIELD_LEN && !n.chars().any(|c| c.is_control())
}

/// SQL predicate (on text `v` = props->>key, `j` = props->key) that a value can become `ty`.
fn convertible_sql(ty: &str) -> &'static str {
    match ty {
        "integer" => "(jsonb_typeof(j) = 'number' AND (j::text)::numeric = trunc((j::text)::numeric)) OR v ~ '^\\s*-?[0-9]+\\s*$'",
        "decimal" => "jsonb_typeof(j) = 'number' OR v ~ '^\\s*-?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][-+]?[0-9]+)?\\s*$'",
        "boolean" => "jsonb_typeof(j) = 'boolean' OR lower(trim(v)) IN ('true','false','1','0','yes','no','ya','tidak','y','n','t','f')",
        "date" => "v ~ '^\\d{4}-\\d{2}-\\d{2}'",
        _ => "TRUE",
    }
}

/// SQL expression converting (`v`, `j`) to the jsonb value of type `ty`.
fn convert_sql(ty: &str) -> &'static str {
    match ty {
        "integer" => "to_jsonb(round(trim(v)::numeric)::bigint)",
        "decimal" => "to_jsonb(trim(v)::numeric)",
        "boolean" => "to_jsonb(lower(trim(v)) IN ('true','1','yes','ya','y','t'))",
        "date" => "to_jsonb(v)",
        _ => "CASE WHEN jsonb_typeof(j) = 'string' THEN j ELSE to_jsonb(v) END",
    }
}

fn validate_field(f: &FieldDef) -> Result<()> {
    if !DATA_TYPES.contains(&f.data_type.as_str()) {
        return Err(AppError::bad(format!("{}: invalid dataType (allowed: {})", f.name, DATA_TYPES.join(", "))));
    }
    if f.alias.chars().count() > 120 || f.description.chars().count() > 1000 {
        return Err(AppError::bad(format!("{}: alias max 120, description max 1000 characters", f.name)));
    }
    if let Some(d) = &f.default_value {
        if d.is_object() || d.is_array() {
            return Err(AppError::bad(format!("{}: default value must be a scalar", f.name)));
        }
    }
    match &f.domain {
        Some(Domain::Coded { values }) => {
            if values.is_empty() || values.len() > MAX_CODES {
                return Err(AppError::bad(format!("{}: a pick-list needs 1-{MAX_CODES} values", f.name)));
            }
            let mut seen = HashSet::new();
            for v in values {
                if v.code.is_object()
                    || v.code.is_array()
                    || v.code.is_null()
                    || !seen.insert(v.code.to_string())
                    || v.label.chars().count() > 200
                {
                    return Err(AppError::bad(format!("{}: pick-list codes must be unique scalars", f.name)));
                }
            }
        }
        Some(Domain::Range { min, max }) => {
            if !matches!(f.data_type.as_str(), "integer" | "decimal") {
                return Err(AppError::bad(format!("{}: ranges apply to number fields", f.name)));
            }
            if let (Some(a), Some(b)) = (min, max) {
                if a > b || !a.is_finite() || !b.is_finite() {
                    return Err(AppError::bad(format!("{}: range min must be ≤ max", f.name)));
                }
            }
        }
        None => {}
    }
    Ok(())
}

pub async fn put(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(mut b): Json<SchemaIn>,
) -> Result<Json<SchemaOut>> {
    let config = require_dataset(&state, &p, id).await?;
    let old = read_schema(&config);
    let old_by_name: HashMap<&str, &FieldDef> = old.iter().map(|f| (f.name.as_str(), f)).collect();

    // Imported datasets mirror their source: names, types and nullability are
    // fixed; display metadata (alias, order, description, domain) may change.
    if config.get("import").is_some() {
        let shape = |fs: &[FieldDef]| -> Vec<(String, String, bool)> {
            let mut v: Vec<_> = fs.iter().map(|f| (f.name.clone(), f.data_type.clone(), f.nullable)).collect();
            v.sort();
            v
        };
        if !b.renames.is_empty() || !b.drops.is_empty() || shape(&b.fields) != shape(&old) {
            return Err(AppError::Conflict(acl::READ_ONLY_IMPORT.into()));
        }
    }

    // Relation keys: clients do not send the marker, so it is carried over from
    // the stored field (and a client-sent one is ignored). A marked field may
    // not be renamed, retyped, dropped or left out.
    let relations = crate::routes::relations::child_relations(&state.db, id).await?;
    for f in b.fields.iter_mut() {
        f.relation = old_by_name.get(f.name.as_str()).and_then(|o| o.relation);
    }
    for o in old.iter().filter(|o| o.relation.is_some()) {
        let Some(r) = relations.iter().find(|r| Some(r.id) == o.relation) else { continue };
        let locked = || AppError::bad(format!("{:?} is the key of relation {:?}; remove the relation first", o.name, r.name));
        let renamed = b.renames.iter().any(|x| x.from == o.name && x.to != o.name);
        let kept = b.fields.iter().find(|f| f.name == o.name);
        if renamed || b.drops.contains(&o.name) || kept.is_none_or(|f| f.data_type != o.data_type) {
            return Err(locked());
        }
    }

    // ---- validate the request as a whole
    if b.fields.len() > MAX_FIELDS {
        return Err(AppError::bad(format!("max {MAX_FIELDS} fields")));
    }
    let mut lower = HashSet::new();
    for f in &b.fields {
        if !valid_existing_name(&f.name) || !lower.insert(f.name.to_lowercase()) {
            return Err(AppError::bad(format!("invalid or duplicate field name: {:?}", f.name)));
        }
        validate_field(f)?;
    }
    let (present,): (Vec<String>,) = sqlx::query_as(
        "SELECT COALESCE(array_agg(DISTINCT k), '{}') FROM features f, jsonb_object_keys(f.props) k WHERE f.asset_id = $1 AND NOT f.deleted",
    )
    .bind(id)
    .fetch_one(&state.db)
    .await?;
    let present: HashSet<String> = present.into_iter().collect();
    let exists = |n: &str| old_by_name.contains_key(n) || present.contains(n);

    let mut renamed_to: HashMap<&str, &str> = HashMap::new();
    for r in &b.renames {
        if !exists(&r.from) {
            return Err(AppError::bad(format!("cannot rename unknown field {:?}", r.from)));
        }
        if !valid_new_name(&r.to) {
            return Err(AppError::bad(format!("invalid field name {:?}: use letters, digits and _ (not starting with a digit)", r.to)));
        }
        if r.to != r.from && exists(&r.to) && !b.renames.iter().any(|o| o.from == r.to) && !b.drops.contains(&r.to) {
            return Err(AppError::Conflict(format!("field {:?} already exists", r.to)));
        }
        if renamed_to.insert(r.from.as_str(), r.to.as_str()).is_some() {
            return Err(AppError::bad(format!("field {:?} renamed twice", r.from)));
        }
    }
    if b.renames.iter().map(|r| r.to.to_lowercase()).collect::<HashSet<_>>().len() != b.renames.len() {
        return Err(AppError::bad("two fields renamed to the same name"));
    }
    for d in &b.drops {
        if !exists(d) || renamed_to.contains_key(d.as_str()) {
            return Err(AppError::bad(format!("cannot drop {d:?}")));
        }
    }
    for f in &b.fields {
        let is_old = old_by_name.contains_key(f.name.as_str()) || present.contains(&f.name) || b.renames.iter().any(|r| r.to == f.name);
        if !is_old && !valid_new_name(&f.name) {
            return Err(AppError::bad(format!("invalid field name {:?}: use letters, digits and _ (not starting with a digit)", f.name)));
        }
        if b.drops.contains(&f.name) && !b.renames.iter().any(|r| r.to == f.name) {
            return Err(AppError::bad(format!("{:?} is both dropped and kept", f.name)));
        }
    }

    // policies: block drops used by row filters; rewrite the rest
    let mut policies = load_policies(&state.db, id).await?;
    for d in &b.drops {
        if let Some((_, name, _)) = policies.iter().find(|(_, _, r)| r.filters_on(d)) {
            return Err(AppError::Conflict(format!(
                "field {d:?} is used by the row filter of policy {name:?}; change or delete that policy first"
            )));
        }
    }

    let mut tx = state.db.begin().await?;
    let mut touched: u64 = 0;

    // Renames and drops are applied to feature history too, so old snapshots
    // follow the current schema (a dropped field's values are gone everywhere).
    // They add no history versions of their own.
    sqlx::query("SET LOCAL geohub.skip_history = 'on'").execute(&mut *tx).await?;
    const KEYED_TABLES: [&str; 2] = ["features", "feature_history"];

    for d in &b.drops {
        for table in KEYED_TABLES {
            let n = sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE {table} SET props = props - $2 WHERE asset_id = $1 AND props ? $2")))
                .bind(id)
                .bind(d)
                .execute(&mut *tx)
                .await?
                .rows_affected();
            if table == "features" {
                touched += n;
            }
        }
    }
    // Two-phase rename so swaps (a→b, b→a) work: first move to temporary keys.
    let tmp = |i: usize| format!("__rename_tmp_{i}");
    let rename_sql = |table: &str| {
        format!("UPDATE {table} SET props = (props - $2) || jsonb_build_object($3::text, props -> $2) WHERE asset_id = $1 AND props ? $2")
    };
    for (i, r) in b.renames.iter().enumerate().filter(|(_, r)| r.from != r.to) {
        for table in KEYED_TABLES {
            let n = sqlx::query(sqlx::AssertSqlSafe(rename_sql(table)))
                .bind(id)
                .bind(&r.from)
                .bind(tmp(i))
                .execute(&mut *tx)
                .await?
                .rows_affected();
            if table == "features" {
                touched += n;
            }
        }
    }
    for (i, r) in b.renames.iter().enumerate().filter(|(_, r)| r.from != r.to) {
        for table in KEYED_TABLES {
            sqlx::query(sqlx::AssertSqlSafe(rename_sql(table))).bind(id).bind(tmp(i)).bind(&r.to).execute(&mut *tx).await?;
        }
    }
    // Type conversions change stored values: they are recorded as new versions
    // (by the schema editor) so the latest snapshot always matches `features`.
    sqlx::query("SET LOCAL geohub.skip_history = 'off'").execute(&mut *tx).await?;

    // type changes (compare against the field's previous definition, following renames)
    let previous = |name: &str| -> Option<&FieldDef> {
        let src = b.renames.iter().find(|r| r.to == name).map(|r| r.from.as_str()).unwrap_or(name);
        old_by_name.get(src).copied()
    };
    let mut retyped = Vec::new();
    for f in &b.fields {
        let was = previous(&f.name).map(|o| o.data_type.as_str());
        if was == Some(f.data_type.as_str()) || f.data_type == "text" && was.is_none() {
            continue;
        }
        let ok = convertible_sql(&f.data_type);
        let check = format!(
            "SELECT count(*) FROM (SELECT props -> $2 AS j, props ->> $2 AS v FROM features
               WHERE asset_id = $1 AND NOT deleted AND props ? $2 AND jsonb_typeof(props -> $2) <> 'null') x
              WHERE NOT ({ok})"
        );
        let (bad,): (i64,) = sqlx::query_as(sqlx::AssertSqlSafe(check)).bind(id).bind(&f.name).fetch_one(&mut *tx).await?;
        if bad > 0 {
            return Err(AppError::Conflict(format!(
                "{bad} value(s) in {:?} cannot be converted to {}; fix or clear them first",
                f.name, f.data_type
            )));
        }
        let conv = convert_sql(&f.data_type);
        let upd = format!(
            "UPDATE features SET props = jsonb_set(props, ARRAY[$2::text], (SELECT {conv} FROM (SELECT props -> $2 AS j, props ->> $2 AS v) s)),
                    updated_by = $3
              WHERE asset_id = $1 AND props ? $2 AND jsonb_typeof(props -> $2) <> 'null'"
        );
        touched += sqlx::query(sqlx::AssertSqlSafe(upd)).bind(id).bind(&f.name).bind(p.user_id).execute(&mut *tx).await?.rows_affected();
        if was.is_some() {
            retyped.push(json!({ "field": f.name, "from": was, "to": f.data_type }));
        }
    }

    // required fields must already have values
    for f in b.fields.iter().filter(|f| !f.nullable && previous(&f.name).is_none_or(|o| o.nullable)) {
        let (missing,): (i64,) = sqlx::query_as(
            "SELECT count(*) FROM features WHERE asset_id = $1 AND NOT deleted
               AND (NOT props ? $2 OR jsonb_typeof(props -> $2) = 'null' OR props ->> $2 = '')",
        )
        .bind(id)
        .bind(&f.name)
        .fetch_one(&mut *tx)
        .await?;
        if missing > 0 {
            return Err(AppError::Conflict(format!("{missing} feature(s) have no value for {:?}; it cannot be required yet", f.name)));
        }
    }

    // policies follow renames and drops
    for (pid, _, rule) in policies.iter_mut() {
        let mut changed = false;
        for r in &b.renames {
            changed |= rule.rename_field(&r.from, &r.to);
        }
        for d in &b.drops {
            changed |= rule.drop_field(d);
        }
        if changed {
            sqlx::query("UPDATE asset_policies SET rule = $2 WHERE id = $1")
                .bind(*pid)
                .bind(serde_json::to_value(&*rule).map_err(AppError::internal)?)
                .execute(&mut *tx)
                .await?;
        }
    }

    let schema = serde_json::to_value(&b.fields).map_err(AppError::internal)?;
    sqlx::query("UPDATE assets SET config = jsonb_set(config, '{schema}', $2) WHERE id = $1")
        .bind(id)
        .bind(&schema)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    let added: Vec<&str> =
        b.fields.iter().filter(|f| previous(&f.name).is_none() && !present.contains(&f.name)).map(|f| f.name.as_str()).collect();
    let renames: Vec<Value> = b.renames.iter().filter(|r| r.from != r.to).map(|r| json!({ "from": r.from, "to": r.to })).collect();
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("dataset.schema_changed").target("asset", id, None).details(json!({
            "added": added, "renamed": renames, "dropped": b.drops, "retyped": retyped, "features_updated": touched
        })),
    )
    .await;
    get(State(state), Auth(p), Path(id)).await
}
