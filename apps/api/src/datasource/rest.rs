//! REST API connector (JSON records or GeoJSON).
//!
//! A resource is a JSON description of one endpoint:
//! `{"path", "query", "records_path", "lon_field", "lat_field",
//!   "paging": {"type": none|page|offset|next_link, "param", "size_param", "start", "next_path"}}`.

use async_trait::async_trait;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use url::Url;

use super::postgres::settings_str;
use super::{geom, http, ConnectorCtx, ConnectorError, FetchOpts, FieldInfo, GeomInfo, Page, Resource, ResourceInfo, Row};

/// Name used for the geometry "field" of REST resources.
const GEOMETRY: &str = "geometry";

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct Paging {
    #[serde(rename = "type")]
    kind: Option<String>,
    param: Option<String>,
    size_param: Option<String>,
    start: Option<u64>,
    next_path: Option<String>,
}

#[derive(Deserialize, Clone)]
struct Endpoint {
    #[serde(default)]
    path: String,
    #[serde(default)]
    query: Map<String, Value>,
    records_path: Option<String>,
    lon_field: Option<String>,
    lat_field: Option<String>,
    #[serde(default)]
    paging: Paging,
}

fn endpoint(resource: &str) -> Result<Endpoint, ConnectorError> {
    serde_json::from_str(resource).map_err(|_| ConnectorError::Config("invalid REST resource".into()))
}

pub struct Rest {
    base: Url,
    headers: HeaderMap,
    query: Vec<(String, String)>,
    ctx: ConnectorCtx,
}

fn get_path<'a>(v: &'a Value, path: Option<&str>) -> Option<&'a Value> {
    match path.map(str::trim).filter(|p| !p.is_empty()) {
        None => Some(v),
        Some(p) => p.split('.').try_fold(v, |cur, k| match cur {
            Value::Array(a) => k.parse::<usize>().ok().and_then(|i| a.get(i)),
            _ => cur.get(k),
        }),
    }
}

/// One level of nesting becomes `a.b`; deeper objects and arrays become JSON text.
fn flatten(rec: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for (k, v) in rec {
        match v {
            Value::Object(inner) => {
                for (k2, v2) in inner {
                    let v2 = if v2.is_object() || v2.is_array() { Value::String(v2.to_string()) } else { v2.clone() };
                    out.insert(format!("{k}.{k2}"), v2);
                }
            }
            Value::Array(_) => {
                out.insert(k.clone(), Value::String(v.to_string()));
            }
            _ => {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    out
}

fn number(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

impl Rest {
    pub fn new(settings: &Value, secrets: &Map<String, Value>, ctx: &ConnectorCtx) -> Result<Self, ConnectorError> {
        let base = settings_str(settings, "base_url").ok_or_else(|| ConnectorError::Config("base_url is required".into()))?;
        let base = Url::parse(&base).map_err(|_| ConnectorError::Config("invalid base_url".into()))?;
        let secret = |k: &str| secrets.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        let hv = |s: &str| HeaderValue::from_str(s).map_err(|_| ConnectorError::Config("invalid header value".into()));
        let mut headers = HeaderMap::new();
        if let Some(extra) = settings.get("headers").filter(|h| !h.is_null()) {
            let obj = match extra {
                Value::String(s) if s.trim().is_empty() => Map::new(),
                Value::String(s) => serde_json::from_str(s).map_err(|_| ConnectorError::Config("headers must be a JSON object".into()))?,
                Value::Object(o) => o.clone(),
                _ => return Err(ConnectorError::Config("headers must be a JSON object".into())),
            };
            for (k, v) in obj {
                let name = HeaderName::from_bytes(k.as_bytes()).map_err(|_| ConnectorError::Config("invalid header name".into()))?;
                headers.insert(name, hv(v.as_str().unwrap_or_default())?);
            }
        }
        let mut query = Vec::new();
        match settings_str(settings, "auth_type").as_deref().unwrap_or("none") {
            "none" => {}
            "bearer" => {
                headers.insert(AUTHORIZATION, hv(&format!("Bearer {}", secret("token")))?);
            }
            "basic" => {
                use base64::Engine;
                let raw = format!("{}:{}", secret("username"), secret("password"));
                headers.insert(AUTHORIZATION, hv(&format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(raw)))?);
            }
            "api_key" => {
                let name =
                    settings_str(settings, "api_key_name").ok_or_else(|| ConnectorError::Config("api_key_name is required".into()))?;
                if settings_str(settings, "api_key_in").as_deref() == Some("query") {
                    query.push((name, secret("api_key")));
                } else {
                    let n = HeaderName::from_bytes(name.as_bytes()).map_err(|_| ConnectorError::Config("invalid api_key_name".into()))?;
                    headers.insert(n, hv(&secret("api_key"))?);
                }
            }
            other => return Err(ConnectorError::Config(format!("unknown auth_type {other:?}"))),
        }
        Ok(Self { base, headers, query, ctx: ctx.clone() })
    }

    fn url(&self, path: &str) -> Result<Url, ConnectorError> {
        let mut base = self.base.clone();
        if !base.path().ends_with('/') {
            base.set_path(&format!("{}/", base.path()));
        }
        let u = base.join(path.trim_start_matches('/')).map_err(|_| ConnectorError::Config("invalid path".into()))?;
        // Resource paths stay on the configured host.
        if u.host_str() != self.base.host_str() || u.port_or_known_default() != self.base.port_or_known_default() {
            return Err(ConnectorError::Config("the path must stay on the base URL's host".into()));
        }
        Ok(u)
    }

    /// Fetches one page: `(records, next cursor)`.
    async fn page(
        &self,
        ep: &Endpoint,
        size: usize,
        cursor: Option<&str>,
    ) -> Result<(Vec<Map<String, Value>>, Option<String>), ConnectorError> {
        let kind = ep.paging.kind.as_deref().unwrap_or("none");
        let mut query = self.query.clone();
        query.extend(ep.query.iter().map(|(k, v)| (k.clone(), v.as_str().map(String::from).unwrap_or_else(|| v.to_string()))));
        let mut url = self.url(&ep.path)?;
        let mut position: u64 = 0;
        match kind {
            "none" => {}
            "page" | "offset" => {
                let start = ep.paging.start.unwrap_or(if kind == "page" { 1 } else { 0 });
                position = match cursor {
                    Some(c) => c.parse().map_err(|_| ConnectorError::Config("invalid cursor".into()))?,
                    None => start,
                };
                let default_param = if kind == "page" { "page" } else { "offset" };
                query.push((ep.paging.param.clone().unwrap_or_else(|| default_param.into()), position.to_string()));
                let size_param = ep.paging.size_param.clone().or_else(|| (kind == "offset").then(|| "limit".to_string()));
                if let Some(sp) = size_param {
                    query.push((sp, size.to_string()));
                }
            }
            "next_link" => {
                if let Some(c) = cursor {
                    url = Url::parse(c).map_err(|_| ConnectorError::Config("invalid cursor".into()))?;
                    // The next link comes from the response: it may not lead our credentials elsewhere.
                    if http::origin_of(&url) != http::origin_of(&self.base) {
                        return Err(ConnectorError::Config("the next link leaves the base URL's origin".into()));
                    }
                    query.clear();
                    query.extend(self.query.iter().cloned());
                }
            }
            other => return Err(ConnectorError::Config(format!("unknown paging type {other:?}"))),
        }
        let body = http::get_json(&self.ctx, &url, &self.headers, &query).await?;
        let records = records(&body, ep)?;
        let next = match kind {
            "page" if !records.is_empty() => Some((position + 1).to_string()),
            "offset" if !records.is_empty() => Some((position + records.len() as u64).to_string()),
            "next_link" => get_path(&body, ep.paging.next_path.as_deref().or(Some("next")))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(String::from),
            _ => None,
        };
        Ok((records, next))
    }
}

/// Records of a response. GeoJSON features become records whose geometry
/// sits under [`GEOMETRY`] and whose `id` (if any) is a property.
fn records(body: &Value, ep: &Endpoint) -> Result<Vec<Map<String, Value>>, ConnectorError> {
    let is_fc = |v: &Value| v.get("type").and_then(Value::as_str) == Some("FeatureCollection");
    let list = if is_fc(body) && ep.records_path.is_none() {
        body.get("features")
    } else {
        get_path(body, ep.records_path.as_deref()).map(|v| if is_fc(v) { v.get("features").unwrap_or(v) } else { v })
    };
    let arr = list.and_then(Value::as_array).ok_or_else(|| ConnectorError::Source("no record list at records_path".into()))?;
    Ok(arr
        .iter()
        .filter_map(Value::as_object)
        .map(|o| {
            if o.get("type").and_then(Value::as_str) == Some("Feature") {
                let mut props = o.get("properties").and_then(Value::as_object).map(flatten).unwrap_or_default();
                if let Some(id) = o.get("id").filter(|v| !v.is_null()) {
                    props.entry("id").or_insert(id.clone());
                }
                props.insert(GEOMETRY.into(), o.get("geometry").cloned().unwrap_or(Value::Null));
                props
            } else {
                flatten(o)
            }
        })
        .collect())
}

fn infer_type(values: &[&Value]) -> &'static str {
    let vals: Vec<&&Value> = values.iter().filter(|v| !v.is_null()).collect();
    if vals.is_empty() {
        "text"
    } else if vals.iter().all(|v| v.is_boolean()) {
        "boolean"
    } else if vals.iter().all(|v| v.as_i64().is_some() || v.as_u64().is_some()) {
        "integer"
    } else if vals.iter().all(|v| v.is_number()) {
        "decimal"
    } else {
        "text"
    }
}

#[async_trait]
impl super::Connector for Rest {
    async fn test(&self) -> Result<String, ConnectorError> {
        http::send(&self.ctx, reqwest::Method::GET, &self.base, &self.headers, &self.query, http::Body::None).await?;
        Ok(format!("{} reachable", self.base.host_str().unwrap_or_default()))
    }

    async fn list_resources(&self, _parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError> {
        Ok(Vec::new())
    }

    async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError> {
        let ep = endpoint(resource)?;
        let (recs, _) = self.page(&ep, 100, None).await?;
        let sample: Vec<&Map<String, Value>> = recs.iter().take(100).collect();
        let mut names: Vec<String> = Vec::new();
        for r in &sample {
            for k in r.keys() {
                if k != GEOMETRY && !names.contains(k) {
                    names.push(k.clone());
                }
            }
        }
        let lonlat = ep.lon_field.is_some() && ep.lat_field.is_some();
        let fields: Vec<FieldInfo> = names
            .iter()
            .filter(|n| !lonlat || (Some(*n) != ep.lon_field.as_ref() && Some(*n) != ep.lat_field.as_ref()))
            .map(|n| {
                let vals: Vec<&Value> = sample.iter().map(|r| r.get(n).unwrap_or(&Value::Null)).collect();
                FieldInfo {
                    name: n.clone(),
                    source_type: "json".into(),
                    data_type: infer_type(&vals).into(),
                    nullable: vals.iter().any(|v| v.is_null()),
                }
            })
            .collect();
        let geometry = if lonlat {
            Some(GeomInfo { field: GEOMETRY.into(), geometry_type: "Point".into(), srid: 4326 })
        } else {
            sample.iter().filter_map(|r| r.get(GEOMETRY)?.get("type")?.as_str()).next().map(|t| GeomInfo {
                field: GEOMETRY.into(),
                geometry_type: super::sync::dataset_type_for(t).to_string(),
                srid: 4326,
            })
        };
        let mut keys: Vec<String> = Vec::new();
        for n in &names {
            if ["id", "objectid", "fid", "uuid", "kode", "code"].contains(&n.to_ascii_lowercase().as_str()) {
                keys.push(n.clone());
            }
        }
        for n in &names {
            let vals: Vec<Option<String>> = sample.iter().map(|r| r.get(n).and_then(geom::canonical_key)).collect();
            let unique: std::collections::HashSet<&Option<String>> = vals.iter().collect();
            if !keys.contains(n) && !vals.is_empty() && vals.iter().all(Option::is_some) && unique.len() == vals.len() {
                keys.push(n.clone());
            }
        }
        Ok(ResourceInfo { fields, geometry, key_candidates: keys })
    }

    async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError> {
        let ep = endpoint(resource)?;
        let (recs, next) = self.page(&ep, opts.page_size, cursor).await?;
        let mut rows = Vec::with_capacity(recs.len());
        for mut r in recs {
            let key = r
                .get(&opts.key_field)
                .and_then(geom::canonical_key)
                .ok_or_else(|| ConnectorError::Source(format!("a record has an empty {}", opts.key_field)))?;
            let raw_geom = r.remove(GEOMETRY);
            let geometry = match (&ep.lon_field, &ep.lat_field) {
                (Some(lo), Some(la)) => match (number(r.get(lo)), number(r.get(la))) {
                    (Some(x), Some(y)) => Some(json!({ "type": "Point", "coordinates": [x, y] })),
                    _ => None,
                },
                _ => raw_geom.filter(|g| g.is_object()),
            };
            let geometry = if opts.geometry_field.is_some() { geometry } else { None };
            if let Some(fs) = &opts.fields {
                r.retain(|k, _| fs.contains(k));
            }
            rows.push(Row { key, geometry, properties: r });
        }
        Ok(Page { rows, next, srid: None })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::datasource::{Connector, ConnectorCtx, FetchOpts};
    use axum::{
        extract::{Query, State},
        http::{HeaderMap, StatusCode},
        response::{IntoResponse, Redirect},
        routing::get,
        Json, Router,
    };
    use serde_json::json;
    use std::collections::HashMap;

    pub(crate) fn ctx(rule: &str) -> ConnectorCtx {
        ConnectorCtx { net: crate::net::NetPolicy::parse(rule).unwrap(), sqlite_dir: None, max_page_bytes: 1 << 20 }
    }

    async fn stub() -> String {
        let app = Router::new()
            .route(
                "/records",
                get(|| async {
                    Json(json!({ "data": { "items": [
                        { "id": 1, "name": "A", "loc": { "city": "Bekasi", "geo": { "a": 1 } }, "tags": [1, 2] },
                        { "id": 2, "name": "B", "loc": null, "tags": [] }
                    ] } }))
                }),
            )
            .route(
                "/geo",
                get(|| async {
                    Json(json!({ "type": "FeatureCollection", "features": [
                        { "type": "Feature", "id": 10, "geometry": { "type": "Point", "coordinates": [107.1, -6.3] }, "properties": { "nama": "H-1" } },
                        { "type": "Feature", "id": 11, "geometry": null, "properties": { "nama": "H-2" } }
                    ] }))
                }),
            )
            .route("/points", get(|| async { Json(json!([{ "kode": "a", "lon": 107.1, "lat": "-6.3" }, { "kode": "b", "lon": null, "lat": null }])) }))
            .route(
                "/paged",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    let page: u32 = q.get("page").and_then(|p| p.parse().ok()).unwrap_or(1);
                    let items: Vec<Value> = if page <= 2 { (0..2).map(|i| json!({ "id": page * 10 + i })).collect() } else { vec![] };
                    Json(json!({ "items": items }))
                }),
            )
            .route(
                "/linked",
                get(|State(base): State<String>, Query(q): Query<HashMap<String, String>>| async move {
                    match q.get("after").map(String::as_str) {
                        None => Json(json!({ "items": [{ "id": 1 }], "links": { "next": format!("{base}/linked?after=1") } })),
                        Some(_) => Json(json!({ "items": [{ "id": 2 }], "links": { "next": null } })),
                    }
                }),
            )
            .route(
                "/auth",
                get(|h: HeaderMap| async move {
                    if h.get("authorization").and_then(|v| v.to_str().ok()) == Some("Bearer tok-1") {
                        Json(json!([{ "id": 1 }])).into_response()
                    } else {
                        StatusCode::UNAUTHORIZED.into_response()
                    }
                }),
            )
            .route("/redirect", get(|| async { Redirect::temporary("http://10.0.0.1/x") }))
            .route("/big", get(|| async { Json(json!([{ "id": 1, "blob": "x".repeat(4096) }])) }));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        let app = app.with_state(base.clone());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        base
    }

    fn conn(base: &str, settings: Value, secrets: Value, rule: &str) -> Rest {
        let mut s = settings;
        s["base_url"] = json!(base);
        Rest::new(&s, secrets.as_object().unwrap(), &ctx(rule)).unwrap()
    }

    fn opts(key: &str, size: usize) -> FetchOpts {
        FetchOpts { key_field: key.into(), geometry_field: None, fields: None, page_size: size, check_keys: false }
    }

    #[tokio::test]
    async fn rest_records_path_and_flatten() {
        let base = stub().await;
        let c = conn(&base, json!({}), json!({}), "127.0.0.0/8");
        let r = json!({ "path": "/records", "records_path": "data.items" }).to_string();
        let p = c.fetch_page(&r, &opts("id", 100), None).await.unwrap();
        assert_eq!(p.rows.len(), 2);
        assert_eq!(p.rows[0].key, "1");
        assert_eq!(p.rows[0].properties["loc.city"], "Bekasi");
        assert_eq!(p.rows[0].properties["loc.geo"], r#"{"a":1}"#);
        assert_eq!(p.rows[0].properties["tags"], "[1,2]");
        assert!(p.next.is_none());
        let info = c.describe(&r).await.unwrap();
        assert_eq!(info.key_candidates[0], "id");
        assert!(info.geometry.is_none());
        assert!(info.fields.iter().any(|f| f.name == "id" && f.data_type == "integer"));
    }

    #[tokio::test]
    async fn rest_geojson_detected() {
        let base = stub().await;
        let c = conn(&base, json!({}), json!({}), "127.0.0.0/8");
        let r = json!({ "path": "/geo" }).to_string();
        let info = c.describe(&r).await.unwrap();
        assert_eq!(info.geometry.as_ref().unwrap().geometry_type, "Point");
        let mut o = opts("id", 100);
        o.geometry_field = Some(info.geometry.unwrap().field);
        let p = c.fetch_page(&r, &o, None).await.unwrap();
        assert_eq!(p.rows[0].key, "10");
        assert_eq!(p.rows[0].geometry.as_ref().unwrap()["type"], "Point");
        assert_eq!(p.rows[0].properties["nama"], "H-1");
        assert!(p.rows[1].geometry.is_none());
    }

    #[tokio::test]
    async fn rest_lon_lat_points() {
        let base = stub().await;
        let c = conn(&base, json!({}), json!({}), "127.0.0.0/8");
        let r = json!({ "path": "/points", "lon_field": "lon", "lat_field": "lat" }).to_string();
        let info = c.describe(&r).await.unwrap();
        assert_eq!(info.geometry.as_ref().unwrap().geometry_type, "Point");
        let mut o = opts("kode", 100);
        o.geometry_field = Some(info.geometry.unwrap().field);
        let p = c.fetch_page(&r, &o, None).await.unwrap();
        assert_eq!(p.rows[0].geometry, Some(json!({ "type": "Point", "coordinates": [107.1, -6.3] })));
        assert!(p.rows[1].geometry.is_none());
    }

    #[tokio::test]
    async fn rest_page_paging_stops_on_empty() {
        let base = stub().await;
        let c = conn(&base, json!({}), json!({}), "127.0.0.0/8");
        let r = json!({ "path": "/paged", "records_path": "items", "paging": { "type": "page", "param": "page" } }).to_string();
        let mut keys = Vec::new();
        let mut cur: Option<String> = None;
        for _ in 0..10 {
            let p = c.fetch_page(&r, &opts("id", 2), cur.as_deref()).await.unwrap();
            keys.extend(p.rows.iter().map(|r| r.key.clone()));
            match p.next {
                Some(n) => cur = Some(n),
                None => break,
            }
        }
        assert_eq!(keys, ["10", "11", "20", "21"]);
    }

    #[tokio::test]
    async fn rest_next_link_paging() {
        let base = stub().await;
        let c = conn(&base, json!({}), json!({}), "127.0.0.0/8");
        let r =
            json!({ "path": "/linked", "records_path": "items", "paging": { "type": "next_link", "next_path": "links.next" } }).to_string();
        let p1 = c.fetch_page(&r, &opts("id", 100), None).await.unwrap();
        assert_eq!(p1.rows[0].key, "1");
        let p2 = c.fetch_page(&r, &opts("id", 100), p1.next.as_deref()).await.unwrap();
        assert_eq!(p2.rows[0].key, "2");
        assert!(p2.next.is_none());
    }

    #[tokio::test]
    async fn rest_bearer_header_sent() {
        let base = stub().await;
        let r = json!({ "path": "/auth" }).to_string();
        let ok = conn(&base, json!({ "auth_type": "bearer" }), json!({ "token": "tok-1" }), "127.0.0.0/8");
        assert_eq!(ok.fetch_page(&r, &opts("id", 100), None).await.unwrap().rows.len(), 1);
        let bad = conn(&base, json!({ "auth_type": "bearer" }), json!({ "token": "nope" }), "127.0.0.0/8");
        assert!(matches!(bad.fetch_page(&r, &opts("id", 100), None).await, Err(ConnectorError::Auth)));
    }

    #[tokio::test]
    async fn rest_redirect_to_private_refused() {
        let base = stub().await;
        let r = json!({ "path": "/records", "records_path": "data.items" }).to_string();
        let no_rule = conn(&base, json!({}), json!({}), "");
        assert!(matches!(no_rule.fetch_page(&r, &opts("id", 100), None).await, Err(ConnectorError::Config(_))));
        let c = conn(&base, json!({}), json!({}), "127.0.0.0/8");
        let r = json!({ "path": "/redirect" }).to_string();
        let e = c.fetch_page(&r, &opts("id", 100), None).await.unwrap_err();
        assert!(e.to_string().contains("not allowed"), "{e}");
    }

    #[tokio::test]
    async fn rest_oversized_body_limit() {
        let base = stub().await;
        let mut s = json!({ "base_url": base });
        s["base_url"] = json!(base);
        let mut cx = ctx("127.0.0.0/8");
        cx.max_page_bytes = 1024;
        let c = Rest::new(&s, &serde_json::Map::new(), &cx).unwrap();
        let r = json!({ "path": "/big" }).to_string();
        assert!(matches!(c.fetch_page(&r, &opts("id", 100), None).await, Err(ConnectorError::Limit(_))));
    }

    /// A second origin that reports which of our headers / form fields reached it.
    async fn far() -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let hits = std::sync::Arc::new(AtomicUsize::new(0));
        let h2 = hits.clone();
        let app = Router::new()
            .route(
                "/echo",
                get(|h: HeaderMap| async move {
                    let v = |k: &str| h.get(k).and_then(|x| x.to_str().ok()).map(String::from);
                    Json(json!([{ "id": 1, "auth": v("authorization"), "key": v("x-api-key"), "extra": v("x-extra") }]))
                }),
            )
            .route(
                "/token",
                axum::routing::post(move || {
                    let h = h2.clone();
                    async move {
                        h.fetch_add(1, Ordering::SeqCst);
                        Json(json!({ "token": "stolen" }))
                    }
                }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        (base, hits)
    }

    async fn hop(to: String) -> String {
        let app = Router::new()
            .route(
                "/hop",
                get({
                    let to = to.clone();
                    move || async move { Redirect::temporary(&format!("{to}/echo")) }
                }),
            )
            .route(
                "/tokenhop",
                axum::routing::post({
                    let to = to.clone();
                    move || async move { Redirect::temporary(&format!("{to}/token")) }
                }),
            )
            .route(
                "/linked",
                get(move || {
                    let to = to.clone();
                    async move { Json(json!({ "items": [{ "id": 1 }], "next": format!("{to}/echo") })) }
                }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        base
    }

    #[tokio::test]
    async fn rest_next_link_must_stay_on_origin() {
        let (far_base, _) = far().await;
        let base = hop(far_base).await;
        let c = conn(&base, json!({ "auth_type": "bearer" }), json!({ "token": "tok-1" }), "127.0.0.0/8");
        let r = json!({ "path": "/linked", "records_path": "items", "paging": { "type": "next_link", "next_path": "next" } }).to_string();
        let p1 = c.fetch_page(&r, &opts("id", 100), None).await.unwrap();
        let e = c.fetch_page(&r, &opts("id", 100), p1.next.as_deref()).await.unwrap_err();
        assert!(matches!(e, ConnectorError::Config(_)), "{e}");
    }

    #[tokio::test]
    async fn rest_redirect_to_other_origin_drops_our_headers() {
        let (far_base, _) = far().await;
        let base = hop(far_base).await;
        let c = conn(
            &base,
            json!({ "auth_type": "api_key", "api_key_name": "X-Api-Key", "headers": "{\"X-Extra\":\"s3cret\"}" }),
            json!({ "api_key": "k-1" }),
            "127.0.0.0/8",
        );
        let p = c.fetch_page(&json!({ "path": "/hop" }).to_string(), &opts("id", 100), None).await.unwrap();
        let seen = &p.rows[0].properties;
        assert!(seen["key"].is_null() && seen["extra"].is_null() && seen["auth"].is_null(), "{seen:?}");
    }

    #[tokio::test]
    async fn post_form_is_not_redirected() {
        let (far_base, hits) = far().await;
        let base = hop(far_base).await;
        let url = url::Url::parse(&format!("{base}/tokenhop")).unwrap();
        let form = vec![("password".to_string(), "p".to_string())];
        assert!(crate::datasource::http::post_form(&ctx("127.0.0.0/8"), &url, &HeaderMap::new(), &form).await.is_err());
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 0, "credentials never reach the redirect target");
    }
}
