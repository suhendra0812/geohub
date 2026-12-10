//! Read-only OGC API - Features (Part 1) under `/ogc`: landing page,
//! conformance, OpenAPI description (`/ogc/api`), collections, items and
//! single features as GeoJSON. Collections are the non-table datasets the
//! caller can read; items honour the caller's row scope and field masks.

use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use geohub_policy::{DataAccess, Principal, RowScope};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::acl::{self, AssetHead};
use crate::auth::{MaybeAuth, ReqMeta};
use crate::error::{AppError, Result};
use crate::routes::features::masked_props;
use crate::state::AppState;

const CRS84: &str = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";
const JSON: &str = "application/json";
const GEOJSON: &str = "application/geo+json";
const OPENAPI: &str = "application/vnd.oai.openapi+json;version=3.0";

/// Public base URL without a trailing slash: `GEOHUB_PUBLIC_URL`, else the
/// scheme and host the request came in on.
pub fn base_url(state: &AppState, headers: &HeaderMap) -> String {
    if let Some(u) = &state.config.public_url {
        return u.clone();
    }
    let header = |n: &str| headers.get(n).and_then(|v| v.to_str().ok()).map(|v| v.split(',').next().unwrap_or("").trim().to_string());
    let proto = header("x-forwarded-proto").filter(|p| p == "http" || p == "https").unwrap_or_else(|| "http".into());
    let host = header("host").unwrap_or_else(|| "localhost".into());
    format!("{proto}://{host}")
}

/// Per-user (or per-IP when anonymous) rate limit for the OGC API.
pub fn check_rate(state: &AppState, p: Option<&Principal>, meta: &ReqMeta) -> Result<()> {
    let key = p.map(|p| p.user_id.to_string()).unwrap_or_else(|| meta.ip.clone());
    if state.ogc_api_limiter.check(&key) {
        Ok(())
    } else {
        Err(AppError::RateLimited)
    }
}

/// A non-table dataset the caller can read, with their effective data access.
/// Anything else (missing, hidden, table, other asset type) is a 404.
pub async fn readable_collection(state: &AppState, p: Option<&Principal>, id: Uuid) -> Result<(AssetHead, DataAccess)> {
    let (kind, ty): (String, String) = sqlx::query_as("SELECT COALESCE(config->>'kind', ''), asset_type FROM assets WHERE id = $1")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)?;
    if ty != "dataset" || kind == "table" {
        return Err(AppError::NotFound);
    }
    let (head, access) = acl::dataset_access(state, p, id).await?;
    if !access.can_read() {
        return Err(AppError::NotFound);
    }
    Ok((head, access))
}

type Extent = (Option<f64>, Option<f64>, Option<f64>, Option<f64>);

fn to_bbox(e: Extent) -> Option<[f64; 4]> {
    match e {
        (Some(a), Some(b), Some(c), Some(d)) => Some([a, b, c, d]),
        _ => None,
    }
}

/// Extent of the rows the caller may read. A row-restricted caller must never
/// get the stored full extent, so it is recomputed over their visible rows.
async fn visible_extent(state: &AppState, p: Option<&Principal>, id: Uuid, access: &DataAccess) -> Result<Option<[f64; 4]>> {
    let ext = match &access.read_rows {
        RowScope::All => {
            sqlx::query_as::<_, Extent>(
                "SELECT ST_XMin(extent), ST_YMin(extent), ST_XMax(extent), ST_YMax(extent) FROM assets WHERE id = $1",
            )
            .bind(id)
            .fetch_one(&state.db)
            .await?
        }
        scope => {
            let pred = acl::row_predicate(scope, p, "f.props", "f.geom", 2);
            let sql = format!(
                "SELECT ST_XMin(b), ST_YMin(b), ST_XMax(b), ST_YMax(b)
                   FROM (SELECT ST_Extent(f.geom) AS b FROM features f WHERE f.asset_id = $1 AND NOT f.deleted AND {}) x",
                pred.sql
            );
            acl::bind_all_as(sqlx::query_as::<_, Extent>(sqlx::AssertSqlSafe(sql)).bind(id), &pred.binds).fetch_one(&state.db).await?
        }
    };
    Ok(to_bbox(ext))
}

pub fn collection_json(base: &str, head: &AssetHead, bbox: Option<[f64; 4]>) -> Value {
    let id = head.id;
    let mut c = json!({
        "id": id,
        "title": head.title,
        "itemType": "feature",
        "crs": [CRS84],
        "links": [
            { "rel": "self", "type": JSON, "title": head.title, "href": format!("{base}/ogc/collections/{id}") },
            { "rel": "items", "type": GEOJSON, "title": head.title, "href": format!("{base}/ogc/collections/{id}/items") },
        ],
    });
    if let Some(b) = bbox {
        c["extent"] = json!({ "spatial": { "bbox": [b], "crs": CRS84 } });
    }
    c
}

/// Marks a response as per-caller: it must be revalidated, never shared.
fn no_cache(body: Json<Value>) -> Response {
    let mut res = body.into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    res
}

/// Links are built from the request host unless `GEOHUB_PUBLIC_URL` is set, so
/// the response varies per caller and must not be shared by caches.
pub async fn landing(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, meta: ReqMeta, headers: HeaderMap) -> Result<Response> {
    check_rate(&state, p.as_ref(), &meta)?;
    let base = base_url(&state, &headers);
    Ok(no_cache(Json(json!({
        "title": "GeoHub",
        "links": [
            { "rel": "self", "type": JSON, "title": "This document", "href": format!("{base}/ogc") },
            { "rel": "conformance", "type": JSON, "title": "Conformance classes", "href": format!("{base}/ogc/conformance") },
            { "rel": "data", "type": JSON, "title": "Collections", "href": format!("{base}/ogc/collections") },
            { "rel": "service-desc", "type": OPENAPI, "title": "API definition", "href": format!("{base}/ogc/api") },
        ],
    }))))
}

pub async fn conformance(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, meta: ReqMeta) -> Result<Json<Value>> {
    check_rate(&state, p.as_ref(), &meta)?;
    Ok(Json(json!({
        "conformsTo": [
            "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core",
            "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson",
            "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/oas30",
        ],
    })))
}

pub async fn collections(State(state): State<AppState>, MaybeAuth(p): MaybeAuth, meta: ReqMeta, headers: HeaderMap) -> Result<Response> {
    check_rate(&state, p.as_ref(), &meta)?;
    let base = base_url(&state, &headers);
    let (uid, org, admin, teams) = acl::visible_binds(p.as_ref());
    let sql = format!(
        "SELECT a.id FROM assets a
          WHERE a.asset_type = 'dataset' AND COALESCE(a.config->>'kind', '') <> 'table' AND {}
          ORDER BY a.title, a.id",
        acl::VISIBLE_SQL
    );
    let ids: Vec<(Uuid,)> =
        sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(uid).bind(org).bind(admin).bind(teams).fetch_all(&state.db).await?;
    let mut out = Vec::with_capacity(ids.len());
    for (id,) in ids {
        let (head, access) = acl::dataset_access(&state, p.as_ref(), id).await?;
        if !access.can_read() {
            continue;
        }
        let bbox = visible_extent(&state, p.as_ref(), id, &access).await?;
        out.push(collection_json(&base, &head, bbox));
    }
    Ok(no_cache(Json(json!({
        "links": [{ "rel": "self", "type": JSON, "title": "Collections", "href": format!("{base}/ogc/collections") }],
        "collections": out,
    }))))
}

pub async fn collection(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    meta: ReqMeta,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Response> {
    check_rate(&state, p.as_ref(), &meta)?;
    let (head, access) = readable_collection(&state, p.as_ref(), id).await?;
    let bbox = visible_extent(&state, p.as_ref(), id, &access).await?;
    Ok(no_cache(Json(collection_json(&base_url(&state, &headers), &head, bbox))))
}

#[derive(Deserialize)]
pub struct ItemsQuery {
    limit: Option<i64>,
    offset: Option<i64>,
    bbox: Option<String>,
}

fn geo_response(body: Value) -> Response {
    let mut res = Json(body).into_response();
    res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(GEOJSON));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    res
}

fn parse_bbox(s: &str) -> Result<[f64; 4]> {
    let v = s
        .split(',')
        .map(|x| x.trim().parse::<f64>())
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|_| AppError::bad("invalid bbox"))?;
    <[f64; 4]>::try_from(v).map_err(|_| AppError::bad("invalid bbox"))
}

/// Feature object; the caller appends the masked properties expression.
const FEATURE_JSON: &str = "jsonb_build_object('type', 'Feature', 'id', f.id, 'geometry', ST_AsGeoJSON(f.geom, 7)::jsonb, 'properties', ";

pub async fn items(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    meta: ReqMeta,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(q): Query<ItemsQuery>,
) -> Result<Response> {
    check_rate(&state, p.as_ref(), &meta)?;
    let (_, access) = readable_collection(&state, p.as_ref(), id).await?;
    let limit = q.limit.unwrap_or(1000).clamp(1, 10_000);
    let offset = q.offset.unwrap_or(0).max(0);
    let bbox = q.bbox.as_deref().map(parse_bbox).transpose()?;

    // $1 asset, $2 fields, $3 limit, $4 offset, $5..$8 bbox, then policy binds.
    let pred = acl::row_predicate(&access.read_rows, p.as_ref(), "f.props", "f.geom", 9);
    let sql = format!(
        "SELECT {FEATURE_JSON}{props}) FROM features f
          WHERE f.asset_id = $1 AND NOT f.deleted
            AND ($5::float8 IS NULL OR f.geom && ST_MakeEnvelope($5, $6, $7, $8, 4326))
            AND {pred}
          ORDER BY f.id LIMIT $3 + 1 OFFSET $4",
        props = masked_props(2),
        pred = pred.sql
    );
    let b = bbox.as_ref();
    let query = sqlx::query_as::<_, (Value,)>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(access.fields.as_list())
        .bind(limit)
        .bind(offset)
        .bind(b.map(|v| v[0]))
        .bind(b.map(|v| v[1]))
        .bind(b.map(|v| v[2]))
        .bind(b.map(|v| v[3]));
    let mut features: Vec<Value> = acl::bind_all_as(query, &pred.binds).fetch_all(&state.db).await?.into_iter().map(|(f,)| f).collect();
    let more = features.len() as i64 > limit;
    features.truncate(limit as usize);

    let base = base_url(&state, &headers);
    let href = |off: i64| {
        let bb = q.bbox.as_deref().map(|b| format!("&bbox={b}")).unwrap_or_default();
        format!("{base}/ogc/collections/{id}/items?limit={limit}&offset={off}{bb}")
    };
    let mut links = vec![json!({ "rel": "self", "type": GEOJSON, "href": href(offset) })];
    if more {
        links.push(json!({ "rel": "next", "type": GEOJSON, "href": href(offset + limit) }));
    }
    Ok(geo_response(json!({
        "type": "FeatureCollection",
        "features": features,
        "numberReturned": features.len(),
        "timeStamp": chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        "links": links,
    })))
}

pub async fn item(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    meta: ReqMeta,
    Path((id, fid)): Path<(Uuid, Uuid)>,
) -> Result<Response> {
    check_rate(&state, p.as_ref(), &meta)?;
    let (_, access) = readable_collection(&state, p.as_ref(), id).await?;
    // $1 asset, $2 fields, $3 feature, then policy binds.
    let pred = acl::row_predicate(&access.read_rows, p.as_ref(), "f.props", "f.geom", 4);
    let sql = format!(
        "SELECT {FEATURE_JSON}{props}) FROM features f
          WHERE f.id = $3 AND f.asset_id = $1 AND NOT f.deleted AND {pred}",
        props = masked_props(2),
        pred = pred.sql
    );
    let query = sqlx::query_as::<_, (Value,)>(sqlx::AssertSqlSafe(sql)).bind(id).bind(access.fields.as_list()).bind(fid);
    let (f,) = acl::bind_all_as(query, &pred.binds).fetch_optional(&state.db).await?.ok_or(AppError::NotFound)?;
    Ok(geo_response(f))
}

/// Minimal OpenAPI 3.0 description of the read-only API, advertised as the
/// landing page's `service-desc` (QGIS refuses an OAPIF service without it).
/// Static apart from the server URL; it never lists datasets.
pub async fn api_description(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    meta: ReqMeta,
    headers: HeaderMap,
) -> Result<Response> {
    check_rate(&state, p.as_ref(), &meta)?;
    let base = base_url(&state, &headers);
    let json_ok =
        |desc: &str| json!({ "200": { "description": desc, "content": { "application/json": { "schema": { "type": "object" } } } } });
    let geo_ok =
        |desc: &str| json!({ "200": { "description": desc, "content": { "application/geo+json": { "schema": { "type": "object" } } } } });
    let collection_id = json!({ "name": "collectionId", "in": "path", "required": true, "schema": { "type": "string" } });
    let feature_id = json!({ "name": "featureId", "in": "path", "required": true, "schema": { "type": "string" } });
    let doc = json!({
        "openapi": "3.0.3",
        "info": { "title": "GeoHub OGC API Features", "version": env!("CARGO_PKG_VERSION") },
        "servers": [{ "url": format!("{base}/ogc") }],
        "paths": {
            "/": { "get": { "operationId": "getLandingPage", "summary": "Landing page", "responses": json_ok("Landing page") } },
            "/conformance": { "get": { "operationId": "getConformance", "summary": "Conformance classes", "responses": json_ok("Conformance classes") } },
            "/api": { "get": { "operationId": "getApiDescription", "summary": "API definition", "responses": { "200": { "description": "API definition", "content": { "application/vnd.oai.openapi+json;version=3.0": { "schema": { "type": "object" } } } } } } },
            "/collections": { "get": { "operationId": "getCollections", "summary": "Collections", "responses": json_ok("Collections") } },
            "/collections/{collectionId}": { "get": {
                "operationId": "getCollection", "summary": "Collection", "parameters": [collection_id.clone()], "responses": json_ok("Collection"),
            } },
            "/collections/{collectionId}/items": { "get": {
                "operationId": "getFeatures", "summary": "Features",
                "parameters": [
                    collection_id.clone(),
                    { "name": "limit", "in": "query", "schema": { "type": "integer", "minimum": 1, "maximum": 10000, "default": 1000 } },
                    { "name": "offset", "in": "query", "schema": { "type": "integer", "minimum": 0, "default": 0 } },
                    { "name": "bbox", "in": "query", "style": "form", "explode": false,
                      "schema": { "type": "array", "minItems": 4, "maxItems": 4, "items": { "type": "number" } } },
                ],
                "responses": geo_ok("Features"),
            } },
            "/collections/{collectionId}/items/{featureId}": { "get": {
                "operationId": "getFeature", "summary": "Feature", "parameters": [collection_id, feature_id], "responses": geo_ok("Feature"),
            } },
        },
    });
    let mut res = Json(doc).into_response();
    res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(OPENAPI));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    Ok(res)
}
