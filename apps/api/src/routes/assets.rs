use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use geohub_policy::{may_set_visibility, may_share_to, Permission, PolicyRule, Principal, Privilege, SharePrincipal, Visibility};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::acl::{self, VISIBLE_SQL};
use crate::audit::{self, Event};
use crate::auth::{self, Auth, MaybeAuth, ReqMeta};
use crate::datasource;
use crate::error::{AppError, Result};
use crate::routes::{features, relations};
use crate::state::AppState;

pub const ASSET_TYPES: &[&str] = &["map", "dataset", "service", "tile", "file", "app", "form", "datasource", "raster", "field"];
const MAX_CONFIG_BYTES: usize = 1024 * 1024;
const FIELD_NOT_PUBLIC: &str = "a field deployment cannot be public: GeoHub Field needs a sign-in";
const IMPORT_ONLY_VIA_ROUTE: &str = "config.import is set by importing from a data source, not through this API";

#[derive(Serialize, sqlx::FromRow)]
pub struct AssetOut {
    pub id: Uuid,
    #[serde(rename = "type")]
    pub asset_type: String,
    pub title: String,
    pub description: String,
    pub tags: Vec<String>,
    pub access: String,
    pub owner_id: Option<Uuid>,
    /// Owner's folder (only returned to the owner; null = root folder).
    pub folder_id: Option<Uuid>,
    pub owner: String,
    pub owner_username: Option<String>,
    pub created: DateTime<Utc>,
    pub modified: DateTime<Utc>,
    pub view_count: i64,
    pub favorited: bool,
    pub shared: bool,
    pub size_bytes: i64,
    pub has_file: bool,
    pub extent: Option<Value>,
    pub config: Value,
    /// Total rows; omitted when row policies restrict the caller (would leak hidden row counts).
    pub feature_count: Option<i64>,
    /// For a table: the parent datasets (of its relations) the caller can view.
    #[sqlx(skip)]
    pub related_parents: Vec<Uuid>,
    /// For a data source, to Manage holders: names of the stored secrets (never values).
    #[sqlx(skip)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secrets_set: Option<Vec<String>>,
}

/// Columns for `AssetOut`. Binds: `$1` = viewer user id (nullable).
const ASSET_COLUMNS: &str = "a.id, a.asset_type, a.title, a.description, a.tags, a.access, a.owner_id,
    CASE WHEN a.owner_id = $1 THEN a.folder_id END AS folder_id,
    COALESCE(u.display_name, 'unknown') AS owner, u.username AS owner_username,
    a.created_at AS created, a.updated_at AS modified, a.view_count,
    EXISTS (SELECT 1 FROM favorites f WHERE f.asset_id = a.id AND f.user_id = $1) AS favorited,
    EXISTS (SELECT 1 FROM asset_shares s WHERE s.asset_id = a.id) AS shared,
    a.size_bytes, (a.storage_key IS NOT NULL) AS has_file,
    CASE WHEN a.extent IS NULL THEN NULL ELSE jsonb_build_array(ST_XMin(a.extent), ST_YMin(a.extent), ST_XMax(a.extent), ST_YMax(a.extent)) END AS extent,
    a.config,
    CASE WHEN a.asset_type IN ('dataset', 'form')
          AND (a.owner_id = $1 OR NOT EXISTS (SELECT 1 FROM asset_policies ap WHERE ap.asset_id = a.id))
         THEN (SELECT count(*) FROM features f WHERE f.asset_id = a.id AND NOT f.deleted) END AS feature_count";

#[derive(Deserialize, Default)]
pub struct ListQuery {
    q: Option<String>,
    #[serde(rename = "type", alias = "asset_type")]
    asset_type: Option<String>,
    /// The type as the web app shows it: like `type`, but an ArcGIS or REST data source is a `service`.
    facet: Option<String>,
    /// `me` → only my content
    owner: Option<String>,
    favorites: Option<bool>,
    shared_with_me: Option<bool>,
    team: Option<Uuid>,
    /// My content in one folder: a folder id, or `root` for items not in a folder.
    folder: Option<String>,
    tag: Option<String>,
    /// minx,miny,maxx,maxy
    bbox: Option<String>,
    sort: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
}

fn parse_bbox(s: &str) -> Result<[f64; 4]> {
    let v: Vec<f64> = s
        .split(',')
        .map(|x| x.trim().parse::<f64>())
        .collect::<Result<_, _>>()
        .map_err(|_| AppError::bad("bbox must be minx,miny,maxx,maxy"))?;
    match v.as_slice() {
        [a, b, c, d] if a.is_finite() && b.is_finite() && c.is_finite() && d.is_finite() && a <= c && b <= d => Ok([*a, *b, *c, *d]),
        _ => Err(AppError::bad("bbox must be minx,miny,maxx,maxy")),
    }
}

pub async fn list(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, Query(q): Query<ListQuery>) -> Result<Response> {
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let offset = q.offset.unwrap_or(0).clamp(0, 100_000);
    let (uid, org, admin, teams) = acl::visible_binds(p.as_ref());
    let search = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(200).collect::<String>());
    let asset_type = q.asset_type.filter(|t| ASSET_TYPES.contains(&t.as_str()));
    let facet = q.facet.filter(|t| ASSET_TYPES.contains(&t.as_str()));
    let only_mine = q.owner.as_deref() == Some("me");
    let bbox = q.bbox.as_deref().map(parse_bbox).transpose()?;
    // folder filter implies "my content"; (filter on?, folder id or root)
    let (by_folder, folder_id) = match q.folder.as_deref() {
        None | Some("") => (false, None),
        Some("root") => (true, None),
        Some(f) => (true, Some(f.parse::<Uuid>().map_err(|_| AppError::bad("folder must be a folder id or 'root'"))?)),
    };
    let order = match q.sort.as_deref() {
        Some("title") => "a.title ASC",
        Some("created") => "a.created_at DESC",
        Some("views") => "a.view_count DESC",
        _ if search.is_some() => "ts_rank(a.search, websearch_to_tsquery('simple', $5)) DESC, a.updated_at DESC",
        _ => "a.updated_at DESC",
    };
    let sql = format!(
        "SELECT {ASSET_COLUMNS}, count(*) OVER () AS total
           FROM assets a LEFT JOIN users u ON u.id = a.owner_id
          WHERE {VISIBLE_SQL}
            AND ($5::text IS NULL OR a.search @@ websearch_to_tsquery('simple', $5) OR a.title ILIKE '%' || $5 || '%')
            AND ($6::text IS NULL OR a.asset_type = $6)
            AND (NOT $7 OR a.owner_id = $1)
            AND (NOT $8 OR EXISTS (SELECT 1 FROM favorites f WHERE f.asset_id = a.id AND f.user_id = $1))
            AND (NOT $9 OR (a.owner_id IS DISTINCT FROM $1 AND EXISTS (SELECT 1 FROM asset_shares s WHERE s.asset_id = a.id
                     AND ((s.principal_type = 'user' AND s.principal_id = $1) OR (s.principal_type = 'team' AND s.principal_id = ANY($4))))))
            AND ($10::uuid IS NULL OR EXISTS (SELECT 1 FROM asset_shares s WHERE s.asset_id = a.id AND s.principal_type = 'team' AND s.principal_id = $10))
            AND ($11::text IS NULL OR $11 = ANY(a.tags))
            AND ($12::float8 IS NULL OR ST_Intersects(a.extent, ST_MakeEnvelope($12, $13, $14, $15, 4326)))
            AND (NOT $18 OR (a.owner_id = $1 AND a.folder_id IS NOT DISTINCT FROM $19))
            AND ($20::text IS NULL OR $20 = CASE WHEN a.asset_type = 'datasource' AND a.config->>'kind' IN ('arcgis', 'rest')
                     THEN 'service' ELSE a.asset_type END)
          ORDER BY {order}
          LIMIT $16 OFFSET $17"
    );
    #[derive(sqlx::FromRow)]
    struct Row {
        #[sqlx(flatten)]
        asset: AssetOut,
        total: i64,
    }
    let rows: Vec<Row> = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(uid)
        .bind(org)
        .bind(admin)
        .bind(&teams)
        .bind(&search)
        .bind(&asset_type)
        .bind(only_mine && uid.is_some())
        .bind(q.favorites.unwrap_or(false) && uid.is_some())
        .bind(q.shared_with_me.unwrap_or(false) && uid.is_some())
        .bind(q.team)
        .bind(&q.tag)
        .bind(bbox.map(|b| b[0]))
        .bind(bbox.map(|b| b[1]))
        .bind(bbox.map(|b| b[2]))
        .bind(bbox.map(|b| b[3]))
        .bind(limit)
        .bind(offset)
        .bind(by_folder)
        .bind(folder_id)
        .bind(&facet)
        .fetch_all(&state.db)
        .await?;
    let total = rows.first().map(|r| r.total).unwrap_or(0);
    let mut items: Vec<AssetOut> = rows.into_iter().map(|r| r.asset).collect();
    fill_related_parents(&state, p.as_ref(), &mut items).await?;
    // Listings never carry data source settings; managers read them from GET /api/assets/{id}.
    for a in items.iter_mut().filter(|a| a.asset_type == "datasource") {
        a.config = datasource::public_config(&a.config);
    }
    let mut res = Json(items).into_response();
    res.headers_mut().insert("x-total-count", HeaderValue::from(total));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    Ok(res)
}

async fn fill_related_parents(state: &AppState, p: Option<&Principal>, items: &mut [AssetOut]) -> Result<()> {
    let tables: Vec<Uuid> = items.iter().filter(|a| a.asset_type == "dataset" && relations::is_table(&a.config)).map(|a| a.id).collect();
    let mut parents = relations::visible_parents(state, p, &tables).await?;
    for a in items.iter_mut() {
        a.related_parents = parents.remove(&a.id).unwrap_or_default();
    }
    Ok(())
}

pub async fn fetch_out(state: &AppState, viewer: Option<Uuid>, id: Uuid) -> Result<AssetOut> {
    let sql = format!("SELECT {ASSET_COLUMNS} FROM assets a LEFT JOIN users u ON u.id = a.owner_id WHERE a.id = $2");
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(viewer).bind(id).fetch_one(&state.db).await?)
}

#[derive(Serialize)]
pub struct AssetDetail {
    #[serde(flatten)]
    asset: AssetOut,
    permission: Permission,
    /// Result of an `include_related` package action.
    #[serde(skip_serializing_if = "Option::is_none")]
    related: Option<Value>,
}

/// `?include_related=true` on package actions (share removal, delete).
#[derive(Deserialize, Default)]
pub struct IncludeRelated {
    #[serde(default)]
    include_related: bool,
}

pub async fn get(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, Path(id): Path<Uuid>) -> Result<Json<AssetDetail>> {
    let (head, perm) = acl::asset_with_permission(&state, p.as_ref(), id).await?;
    sqlx::query("UPDATE assets SET view_count = view_count + 1 WHERE id = $1").bind(id).execute(&state.db).await.ok();
    let mut asset = fetch_out(&state, p.as_ref().map(|p| p.user_id), id).await?;
    if perm == Permission::Manage && asset.feature_count.is_none() && (head.asset_type == "dataset" || head.asset_type == "form") {
        let (n,): (i64,) =
            sqlx::query_as("SELECT count(*) FROM features WHERE asset_id = $1 AND NOT deleted").bind(id).fetch_one(&state.db).await?;
        asset.feature_count = Some(n);
    }
    fill_related_parents(&state, p.as_ref(), std::slice::from_mut(&mut asset)).await?;
    if head.asset_type == "datasource" {
        if perm == Permission::Manage {
            asset.secrets_set = Some(datasource::names_of(&datasource::read_secrets(&state, id).await?));
        } else {
            asset.config = datasource::public_config(&asset.config);
        }
    }
    Ok(Json(AssetDetail { asset, permission: perm, related: None }))
}

#[derive(Deserialize)]
pub struct AssetIn {
    title: Option<String>,
    description: Option<String>,
    tags: Option<Vec<String>>,
    #[serde(rename = "type", alias = "asset_type")]
    asset_type: Option<String>,
    access: Option<String>,
    config: Option<Value>,
    /// Create inside one of the caller's folders (create only; use /api/assets/move later).
    folder: Option<Uuid>,
    /// Apply an `access` change to related tables the caller manages too.
    #[serde(default)]
    include_related: bool,
    /// Data sources only, on create: credentials, sealed apart from `config`.
    secrets: Option<serde_json::Map<String, Value>>,
}

fn validate(b: &AssetIn, creating: bool) -> Result<()> {
    if let Some(t) = &b.title {
        let t = t.trim();
        if t.is_empty() || t.chars().count() > 200 {
            return Err(AppError::bad("title must be 1-200 characters"));
        }
    } else if creating {
        return Err(AppError::bad("title is required"));
    }
    if b.description.as_ref().is_some_and(|d| d.len() > 10_000) {
        return Err(AppError::bad("description too long (max 10000)"));
    }
    if let Some(tags) = &b.tags {
        if tags.len() > 30 || tags.iter().any(|t| t.trim().is_empty() || t.chars().count() > 50) {
            return Err(AppError::bad("tags: max 30, each 1-50 characters"));
        }
    }
    if let Some(t) = &b.asset_type {
        if !ASSET_TYPES.contains(&t.as_str()) {
            return Err(AppError::bad(format!("invalid type (allowed: {})", ASSET_TYPES.join(", "))));
        }
    }
    if let Some(c) = &b.config {
        if !c.is_object() {
            return Err(AppError::bad("config must be an object"));
        }
        if let Some(g) = c.get("geometry_type").filter(|g| !g.is_null()) {
            if !g.as_str().is_some_and(|g| relations::GEOMETRY_TYPES.contains(&g)) {
                return Err(AppError::bad(format!("invalid geometry_type (allowed: {})", relations::GEOMETRY_TYPES.join(", "))));
            }
        }
    }
    Ok(())
}

/// Accepts the legacy pattern where a dataset's FeatureCollection was stored
/// inside `config.data`: features are moved into the features table.
fn split_inline_data(config: &mut Value) -> Option<Value> {
    let obj = config.as_object_mut()?;
    match obj.get("data") {
        Some(d) if d.get("type").and_then(Value::as_str) == Some("FeatureCollection") => obj.remove("data"),
        _ => None,
    }
}

fn check_config_size(config: &Value) -> Result<()> {
    if serde_json::to_vec(config).map(|v| v.len()).unwrap_or(usize::MAX) > MAX_CONFIG_BYTES {
        return Err(AppError::PayloadTooLarge("config exceeds 1 MB; store data as features or files".into()));
    }
    Ok(())
}

/// A field deployment points to a map its author can view. It grants nobody access to that map.
/// One message for every reason, so it does not reveal whether an asset exists.
async fn check_field_config(state: &AppState, p: &Principal, config: &Value) -> Result<()> {
    let bad = || AppError::bad("mapId must be a map you can view");
    let map = config.get("mapId").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok()).ok_or_else(bad)?;
    match acl::require_permission(state, Some(p), map, Permission::View).await {
        Ok((head, _)) if head.asset_type == "map" => Ok(()),
        Ok(_) | Err(AppError::NotFound | AppError::Forbidden(_)) => Err(bad()),
        Err(e) => Err(e),
    }
}

fn clean_tags(tags: Option<Vec<String>>) -> Vec<String> {
    let mut out: Vec<String> = tags.unwrap_or_default().into_iter().map(|t| t.trim().to_string()).collect();
    out.sort();
    out.dedup();
    out
}

pub async fn create(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(mut b): Json<AssetIn>) -> Result<Json<AssetDetail>> {
    auth::require(&p, Privilege::ContentCreate)?;
    validate(&b, true)?;
    let access: Visibility = b.access.as_deref().unwrap_or("private").parse().map_err(|_| AppError::bad("invalid access"))?;
    if !may_set_visibility(&p, access) {
        return Err(AppError::Forbidden("not allowed to share at this level"));
    }
    let asset_type = b.asset_type.clone().unwrap_or_else(|| "dataset".into());
    let mut config = b.config.take().unwrap_or_else(|| json!({}));
    let secrets = b.secrets.take();
    if asset_type == "datasource" {
        auth::require(&p, Privilege::ContentPublish)?;
        if access == Visibility::Public {
            return Err(AppError::bad("a data source cannot be public"));
        }
        let kind = datasource::validate_config(&state.config, &config)?;
        datasource::check_secret_names(&state.config, &kind, secrets.as_ref().unwrap_or(&serde_json::Map::new()))?;
    } else if secrets.is_some() {
        return Err(AppError::bad("secrets are only accepted for data sources"));
    }
    if config.get("import").is_some() {
        return Err(AppError::bad(IMPORT_ONLY_VIA_ROUTE));
    }
    if asset_type == "field" {
        if access == Visibility::Public {
            return Err(AppError::bad(FIELD_NOT_PUBLIC));
        }
        check_field_config(&state, &p, &config).await?;
    }
    let inline = if asset_type == "dataset" { split_inline_data(&mut config) } else { None };
    check_config_size(&config)?;
    if let Some(f) = b.folder {
        crate::routes::folders::owned_folder(&state, p.user_id, f).await?;
    }

    let mut tx = state.db.begin().await?;
    let (id,): (Uuid,) = sqlx::query_as(
        "INSERT INTO assets (org_id, owner_id, asset_type, title, description, tags, access, config, folder_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
    )
    .bind(p.org_id)
    .bind(p.user_id)
    .bind(&asset_type)
    .bind(b.title.as_deref().unwrap_or_default().trim())
    .bind(b.description.as_deref().unwrap_or_default())
    .bind(clean_tags(b.tags))
    .bind(access.as_str())
    .bind(&config)
    .bind(b.folder)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(fc) = inline {
        features::replace_all(&state, &mut tx, id, &fc, &p).await?;
    }
    if asset_type == "datasource" {
        datasource::write_secrets(&state, &mut *tx, id, &secrets.unwrap_or_default()).await?;
    }
    tx.commit().await?;

    let mut asset = fetch_out(&state, Some(p.user_id), id).await?;
    if asset_type == "datasource" {
        asset.secrets_set = Some(datasource::names_of(&datasource::read_secrets(&state, id).await?));
    }
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("asset.created")
            .target("asset", id, Some(&asset.title))
            .details(json!({ "type": asset_type, "access": access.as_str() })),
    )
    .await;
    Ok(Json(AssetDetail { asset, permission: Permission::Manage, related: None }))
}

pub async fn update(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(mut b): Json<AssetIn>,
) -> Result<Json<AssetDetail>> {
    validate(&b, false)?;
    let (head, perm) = acl::require_permission(&state, Some(&p), id, Permission::Edit).await?;
    if b.asset_type.as_ref().is_some_and(|t| *t != head.asset_type) {
        return Err(AppError::bad("asset type cannot be changed"));
    }
    if b.secrets.is_some() {
        return Err(AppError::bad("use PUT /api/assets/{id}/secrets to change secrets"));
    }
    if head.asset_type == "datasource" {
        if b.access.as_deref() == Some("public") {
            return Err(AppError::bad("a data source cannot be public"));
        }
        if let Some(c) = &b.config {
            if perm < Permission::Manage {
                return Err(AppError::Forbidden("only managers can change a data source"));
            }
            auth::require(&p, Privilege::ContentPublish)?;
            datasource::validate_config(&state.config, c)?;
        }
    }
    if let Some(a) = &b.access {
        let v: Visibility = a.parse().map_err(|_| AppError::bad("invalid access"))?;
        // With include_related the related tables may change even when the
        // parent's access does not, so the privilege check always applies then.
        if (a != &head.access || b.include_related) && (perm < Permission::Manage || !may_set_visibility(&p, v)) {
            return Err(AppError::Forbidden("not allowed to change access level"));
        }
    }
    let mut inline = None;
    if let Some(c) = b.config.as_mut() {
        if head.asset_type == "dataset" {
            inline = split_inline_data(c);
        }
        check_config_size(c)?;
    }

    if head.asset_type == "field" && b.access.as_deref() == Some("public") {
        return Err(AppError::bad(FIELD_NOT_PUBLIC));
    }
    if let (true, Some(c)) = (head.asset_type == "field", &b.config) {
        let (cur,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
        if c.get("mapId") != cur.get("mapId") {
            check_field_config(&state, &p, c).await?;
        }
    }

    // `config.import` is owned by the import routes: carried over as stored,
    // never set, changed or dropped here; an imported dataset also keeps its
    // geometry type and field names/types (they mirror the source).
    if head.asset_type == "dataset" && b.config.is_some() {
        let (cur,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
        if let Some(c) = b.config.as_mut().and_then(Value::as_object_mut) {
            match cur.get("import") {
                None if c.contains_key("import") => return Err(AppError::bad(IMPORT_ONLY_VIA_ROUTE)),
                None => {}
                Some(stored) => {
                    if c.get("import").is_some_and(|i| i != stored) {
                        return Err(AppError::bad("import settings change through PUT /api/assets/{id}/import"));
                    }
                    c.insert("import".into(), stored.clone());
                    for k in ["geometry_type", "schema"] {
                        c.entry(k).or_insert_with(|| cur.get(k).cloned().unwrap_or(Value::Null));
                    }
                    let shape = |v: Option<&Value>| -> Vec<(String, String, bool)> {
                        let mut out: Vec<_> = v
                            .and_then(Value::as_array)
                            .into_iter()
                            .flatten()
                            .map(|f| {
                                (
                                    f.get("name").and_then(Value::as_str).unwrap_or_default().to_string(),
                                    f.get("dataType").and_then(Value::as_str).unwrap_or("text").to_string(),
                                    f.get("nullable").and_then(Value::as_bool).unwrap_or(true),
                                )
                            })
                            .collect();
                        out.sort();
                        out
                    };
                    if c.get("geometry_type") != cur.get("geometry_type") || shape(c.get("schema")) != shape(cur.get("schema")) {
                        return Err(AppError::Conflict(acl::READ_ONLY_IMPORT.into()));
                    }
                }
            }
        }
    }

    // A dataset in a relation keeps its kind (spatial parent / table child).
    let related = head.asset_type == "dataset"
        && b.config.is_some()
        && sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM asset_relations WHERE parent_id = $1 OR child_id = $1)")
            .bind(id)
            .fetch_one(&state.db)
            .await?;
    if related {
        let (cur,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
        let cur_geom = cur.get("geometry_type").cloned().unwrap_or(Value::Null);
        if let Some(c) = b.config.as_mut().and_then(Value::as_object_mut) {
            // A client that leaves geometry_type out keeps the current one.
            let new_geom = c.entry("geometry_type").or_insert_with(|| cur_geom.clone());
            if *new_geom != cur_geom {
                return Err(AppError::bad("geometry_type cannot change while the dataset is in a relation"));
            }
        }
    }

    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE assets SET title = COALESCE($2, title), description = COALESCE($3, description),
                tags = COALESCE($4, tags), access = COALESCE($5, access), config = COALESCE($6, config)
          WHERE id = $1",
    )
    .bind(id)
    .bind(b.title.as_deref().map(str::trim))
    .bind(b.description.as_deref())
    .bind(b.tags.take().map(|t| clean_tags(Some(t))))
    .bind(b.access.as_deref())
    .bind(b.config.as_ref())
    .execute(&mut *tx)
    .await?;
    if related {
        relations::remark(&mut tx, id).await?;
    }
    if head.asset_type == "datasource" {
        if let Some(c) = &b.config {
            let (old,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(id).fetch_one(&state.db).await?;
            if datasource::target_of(&old) != datasource::target_of(c) {
                datasource::write_secrets(&state, &mut *tx, id, &serde_json::Map::new()).await?;
            }
        }
    }
    let mut package: Option<(Vec<acl::AssetHead>, Vec<Value>)> = None;
    if let (true, Some(a)) = (b.include_related, b.access.as_deref()) {
        let (targets, skipped) = relations::package_targets(&state, &p, id).await?;
        for t in &targets {
            sqlx::query("UPDATE assets SET access = $2 WHERE id = $1").bind(t.id).bind(a).execute(&mut *tx).await?;
        }
        package = Some((targets, skipped));
    }
    if let Some(fc) = inline {
        if head.asset_type == "dataset" {
            // Full replacement bypasses row policies → only for unrestricted editors.
            let (_, access) = acl::dataset_access(&state, Some(&p), id).await?;
            if access.restricted || !access.can_write() {
                return Err(AppError::Forbidden("row/field policies apply; use the features API"));
            }
            features::replace_all(&state, &mut tx, id, &fc, &p).await?;
        }
    }
    tx.commit().await?;

    let asset = fetch_out(&state, Some(p.user_id), id).await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("asset.updated").target("asset", id, Some(&asset.title)).details(json!({ "access": b.access })),
    )
    .await;
    let related = match package {
        Some((targets, skipped)) => {
            for t in &targets {
                audit::record(
                    &state,
                    Some(&p),
                    Some(&meta),
                    Event::new("asset.updated").target("asset", t.id, Some(&t.title)).details(json!({ "access": b.access, "via": id })),
                )
                .await;
            }
            Some(relations::package_json(&targets, skipped))
        }
        None => None,
    };
    Ok(Json(AssetDetail { asset, permission: perm, related }))
}

pub async fn delete(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Query(inc): Query<IncludeRelated>,
) -> Result<Json<Value>> {
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let (targets, skipped) = if inc.include_related { relations::package_targets(&state, &p, id).await? } else { (Vec::new(), Vec::new()) };
    let ids: Vec<Uuid> = std::iter::once(id).chain(targets.iter().map(|t| t.id)).collect();
    let keys: Vec<(String, i64)> = sqlx::query_as(
        "SELECT storage_key, size_bytes FROM attachments WHERE asset_id = ANY($1)
         UNION ALL SELECT storage_key, size_bytes FROM assets WHERE id = ANY($1) AND storage_key IS NOT NULL",
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;
    let freed: i64 = keys.iter().map(|k| k.1).sum();
    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM assets WHERE id = ANY($1)").bind(&ids).execute(&mut *tx).await?;
    sqlx::query("UPDATE organizations SET storage_used_bytes = GREATEST(storage_used_bytes - $2, 0) WHERE id = $1")
        .bind(head.org_id)
        .bind(freed)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    if let Some(storage) = &state.storage {
        for (key, _) in &keys {
            if let Err(e) = storage.delete(&state.http, key).await {
                tracing::warn!(%key, error = %e, "orphaned object after asset delete");
            }
        }
    }
    audit::record(&state, Some(&p), Some(&meta), Event::new("asset.deleted").target("asset", id, Some(&head.title))).await;
    for t in &targets {
        audit::record(
            &state,
            Some(&p),
            Some(&meta),
            Event::new("asset.deleted").target("asset", t.id, Some(&t.title)).details(json!({ "via": id })),
        )
        .await;
    }
    let mut out = json!({ "id": id, "deleted": true });
    if inc.include_related {
        out["related"] = relations::package_json(&targets, skipped);
    }
    Ok(Json(out))
}

// ------------------------------------------------------------------ favorites

pub async fn favorite(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    acl::asset_with_permission(&state, Some(&p), id).await?;
    sqlx::query("INSERT INTO favorites (user_id, asset_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
        .bind(p.user_id)
        .bind(id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "favorited": true })))
}

pub async fn unfavorite(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<Value>> {
    sqlx::query("DELETE FROM favorites WHERE user_id = $1 AND asset_id = $2").bind(p.user_id).bind(id).execute(&state.db).await?;
    Ok(Json(json!({ "favorited": false })))
}

// ------------------------------------------------------------------ sharing

#[derive(Serialize, sqlx::FromRow)]
pub struct ShareOut {
    principal_type: String,
    principal_id: Uuid,
    principal_name: Option<String>,
    permission: String,
    expires_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

pub async fn list_shares(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<Vec<ShareOut>>> {
    acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let rows = sqlx::query_as(
        "SELECT s.principal_type, s.principal_id,
                CASE s.principal_type WHEN 'user' THEN (SELECT display_name FROM users WHERE id = s.principal_id)
                                      ELSE (SELECT name FROM teams WHERE id = s.principal_id) END AS principal_name,
                s.permission, s.expires_at, s.created_at
           FROM asset_shares s WHERE s.asset_id = $1 ORDER BY s.created_at",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct ShareIn {
    principal_type: String,
    principal_id: Uuid,
    permission: String,
    expires_at: Option<DateTime<Utc>>,
    /// Apply the same share to related tables the caller manages.
    #[serde(default)]
    include_related: bool,
}

pub async fn put_share(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<ShareIn>,
) -> Result<Json<Value>> {
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let perm: Permission = b.permission.parse().map_err(|_| AppError::bad("permission must be view, edit or manage"))?;
    let target = match b.principal_type.as_str() {
        "user" => SharePrincipal::User(b.principal_id),
        "team" => SharePrincipal::Team(b.principal_id),
        _ => return Err(AppError::bad("principal_type must be user or team")),
    };
    if !may_share_to(&p, target) {
        return Err(AppError::Forbidden("not allowed to share with this principal"));
    }
    if b.expires_at.is_some_and(|e| e <= Utc::now()) {
        return Err(AppError::bad("expires_at must be in the future"));
    }
    // Shares never cross organisations.
    let same_org: Option<(bool,)> = sqlx::query_as(match target {
        SharePrincipal::User(_) => "SELECT org_id = $2 FROM users WHERE id = $1",
        SharePrincipal::Team(_) => "SELECT org_id = $2 FROM teams WHERE id = $1",
    })
    .bind(b.principal_id)
    .bind(head.org_id)
    .fetch_optional(&state.db)
    .await?;
    if !same_org.is_some_and(|r| r.0) {
        return Err(AppError::bad("principal not found in this organization"));
    }
    let (targets, skipped) = if b.include_related { relations::package_targets(&state, &p, id).await? } else { (Vec::new(), Vec::new()) };
    let mut tx = state.db.begin().await?;
    for asset in std::iter::once(id).chain(targets.iter().map(|t| t.id)) {
        sqlx::query(
            "INSERT INTO asset_shares (asset_id, principal_type, principal_id, permission, expires_at, granted_by)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (asset_id, principal_type, principal_id) DO UPDATE SET permission = EXCLUDED.permission, expires_at = EXCLUDED.expires_at, granted_by = EXCLUDED.granted_by",
        )
        .bind(asset)
        .bind(&b.principal_type)
        .bind(b.principal_id)
        .bind(perm.as_str())
        .bind(b.expires_at)
        .bind(p.user_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    if let SharePrincipal::User(u) = target {
        sqlx::query("INSERT INTO notifications (user_id, message, link) VALUES ($1, $2, $3)")
            .bind(u)
            .bind(format!("{} shared \"{}\" with you ({})", p.username, head.title, perm.as_str()))
            .bind(format!("/catalogue?asset={id}"))
            .execute(&state.db)
            .await
            .ok();
    }
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("asset.shared").target("asset", id, Some(&head.title)).details(
            json!({ "principal_type": b.principal_type, "principal_id": b.principal_id, "permission": perm, "expires_at": b.expires_at }),
        ),
    )
    .await;
    for t in &targets {
        audit::record(
            &state,
            Some(&p),
            Some(&meta),
            Event::new("asset.shared").target("asset", t.id, Some(&t.title)).details(
                json!({ "principal_type": b.principal_type, "principal_id": b.principal_id, "permission": perm, "expires_at": b.expires_at, "via": id }),
            ),
        )
        .await;
    }
    let mut out = json!({ "ok": true });
    if b.include_related {
        out["related"] = relations::package_json(&targets, skipped);
    }
    Ok(Json(out))
}

pub async fn delete_share(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path((id, ptype, pid)): Path<(Uuid, String, Uuid)>,
    Query(inc): Query<IncludeRelated>,
) -> Result<Json<Value>> {
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let (targets, skipped) = if inc.include_related { relations::package_targets(&state, &p, id).await? } else { (Vec::new(), Vec::new()) };
    let ids: Vec<Uuid> = std::iter::once(id).chain(targets.iter().map(|t| t.id)).collect();
    sqlx::query("DELETE FROM asset_shares WHERE asset_id = ANY($1) AND principal_type = $2 AND principal_id = $3")
        .bind(&ids)
        .bind(&ptype)
        .bind(pid)
        .execute(&state.db)
        .await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("asset.unshared")
            .target("asset", id, Some(&head.title))
            .details(json!({ "principal_type": ptype, "principal_id": pid })),
    )
    .await;
    for t in &targets {
        audit::record(
            &state,
            Some(&p),
            Some(&meta),
            Event::new("asset.unshared")
                .target("asset", t.id, Some(&t.title))
                .details(json!({ "principal_type": ptype, "principal_id": pid, "via": id })),
        )
        .await;
    }
    let mut out = json!({ "ok": true });
    if inc.include_related {
        out["related"] = relations::package_json(&targets, skipped);
    }
    Ok(Json(out))
}

// ------------------------------------------------------------------ row/field policies

#[derive(Serialize, sqlx::FromRow)]
pub struct PolicyOut {
    id: Uuid,
    name: String,
    rule: Value,
    created_at: DateTime<Utc>,
}

pub async fn list_policies(State(state): State<AppState>, Auth(p): Auth, Path(id): Path<Uuid>) -> Result<Json<Vec<PolicyOut>>> {
    acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let rows = sqlx::query_as("SELECT id, name, rule, created_at FROM asset_policies WHERE asset_id = $1 ORDER BY created_at")
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct PolicyIn {
    name: String,
    rule: PolicyRule,
}

pub async fn create_policy(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(id): Path<Uuid>,
    Json(b): Json<PolicyIn>,
) -> Result<Json<PolicyOut>> {
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    if head.asset_type != "dataset" && head.asset_type != "form" {
        return Err(AppError::bad("policies apply to datasets and forms only"));
    }
    let name = b.name.trim();
    if name.is_empty() || name.len() > 100 {
        return Err(AppError::bad("name must be 1-100 characters"));
    }
    if let Some(f) = &b.rule.row_filter {
        f.validate().map_err(|e| AppError::bad(e.to_string()))?;
    }
    if b.rule.fields.as_ref().is_some_and(|f| f.len() > 500 || f.iter().any(|x| x.is_empty() || x.len() > 64)) {
        return Err(AppError::bad("invalid field list"));
    }
    let (count,): (i64,) = sqlx::query_as("SELECT count(*) FROM asset_policies WHERE asset_id = $1").bind(id).fetch_one(&state.db).await?;
    if count >= 50 {
        return Err(AppError::bad("too many policies on this asset (max 50)"));
    }
    let rule = serde_json::to_value(&b.rule).map_err(AppError::internal)?;
    let row: PolicyOut = sqlx::query_as(
        "INSERT INTO asset_policies (asset_id, name, rule, created_by) VALUES ($1,$2,$3,$4) RETURNING id, name, rule, created_at",
    )
    .bind(id)
    .bind(name)
    .bind(&rule)
    .bind(p.user_id)
    .fetch_one(&state.db)
    .await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("asset.policy_created").target("asset", id, Some(&head.title)).details(json!({ "policy": name, "rule": rule })),
    )
    .await;
    Ok(Json(row))
}

pub async fn delete_policy(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path((id, pid)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>> {
    let (head, _) = acl::require_permission(&state, Some(&p), id, Permission::Manage).await?;
    let r = sqlx::query("DELETE FROM asset_policies WHERE id = $1 AND asset_id = $2").bind(pid).bind(id).execute(&state.db).await?;
    if r.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("asset.policy_deleted").target("asset", id, Some(&head.title)).details(json!({ "policy_id": pid })),
    )
    .await;
    Ok(Json(json!({ "ok": true })))
}

/// What the caller (or, for managers, `?as_user=`) can do with this dataset.
#[derive(Deserialize)]
pub struct AccessQuery {
    as_user: Option<Uuid>,
}

pub async fn effective_access(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    Path(id): Path<Uuid>,
    Query(q): Query<AccessQuery>,
    headers: HeaderMap,
) -> Result<Json<Value>> {
    let _ = headers;
    let subject: Option<Principal> = match (q.as_user, &p) {
        (Some(uid), Some(caller)) => {
            acl::require_permission(&state, Some(caller), id, Permission::Manage).await?;
            Some(crate::routes::admin::principal_for(&state, uid).await?)
        }
        (Some(_), None) => return Err(AppError::Unauthorized),
        (None, _) => p.clone(),
    };
    let (head, perm) = match acl::asset_with_permission(&state, subject.as_ref(), id).await {
        Ok(v) => v,
        Err(AppError::NotFound) if q.as_user.is_some() => {
            return Ok(Json(json!({ "permission": "none", "can_read": false, "can_write": false })))
        }
        Err(e) => return Err(e),
    };
    let mut out = json!({ "permission": perm });
    if head.asset_type == "dataset" || head.asset_type == "form" {
        let (_, access) = acl::dataset_access(&state, subject.as_ref(), id).await?;
        out["can_read"] = json!(access.can_read());
        out["can_write"] = json!(access.can_write());
        out["restricted"] = json!(access.restricted);
        out["fields"] = json!(access.fields.as_list());
    }
    Ok(Json(out))
}
