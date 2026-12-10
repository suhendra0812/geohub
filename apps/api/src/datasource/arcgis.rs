//! ArcGIS REST connector (ArcGIS Server / ArcGIS Online feature services).
//!
//! Resource ids are paths relative to `base_url`: a folder (`Utilitas`), a
//! service (`Utilitas/Hidran/FeatureServer`) or a layer/table
//! (`Utilitas/Hidran/FeatureServer/0`). Queries ask for `f=geojson` in
//! EPSG:4326 and fall back to Esri JSON. Polyline/polygon layers import as
//! MultiLineString/MultiPolygon so one dataset has one geometry type.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use reqwest::header::{HeaderMap, HeaderValue, REFERER};
use serde_json::{json, Map, Value};
use tokio::sync::Mutex;
use url::Url;

use super::postgres::settings_str;
use super::{geom, http, ConnectorCtx, ConnectorError, FetchOpts, FieldInfo, GeomInfo, Page, Resource, ResourceInfo, Row};

const GEOMETRY: &str = "geometry";

pub struct ArcGis {
    base: Url,
    auth: String,
    secrets: Map<String, Value>,
    referer: Option<String>,
    client_id: Option<String>,
    token_minutes: u64,
    decode_domains: bool,
    ctx: ConnectorCtx,
    token: Mutex<Option<(String, Instant)>>,
    meta: Mutex<HashMap<String, Value>>,
}

fn esri_geometry_type(t: &str) -> Option<&'static str> {
    match t {
        "esriGeometryPoint" => Some("Point"),
        "esriGeometryMultipoint" => Some("MultiPoint"),
        "esriGeometryPolyline" => Some("MultiLineString"),
        "esriGeometryPolygon" => Some("MultiPolygon"),
        _ => None,
    }
}

fn esri_data_type(t: &str) -> &'static str {
    match t {
        "esriFieldTypeOID" | "esriFieldTypeInteger" | "esriFieldTypeSmallInteger" | "esriFieldTypeBigInteger" => "integer",
        "esriFieldTypeDouble" | "esriFieldTypeSingle" => "decimal",
        "esriFieldTypeDate" | "esriFieldTypeDateOnly" | "esriFieldTypeTimestampOffset" => "date",
        _ => "text",
    }
}

fn coded_values(field: &Value) -> Option<HashMap<String, Value>> {
    let d = field.get("domain")?;
    if d.get("type").and_then(Value::as_str) != Some("codedValue") {
        return None;
    }
    Some(
        d.get("codedValues")?
            .as_array()?
            .iter()
            .filter_map(|cv| Some((geom::canonical_key(cv.get("code")?)?, cv.get("name")?.clone())))
            .collect(),
    )
}

fn pt(v: &Value) -> Option<Value> {
    let a = v.as_array()?;
    let x = a.first()?.as_f64()?;
    let y = a.get(1)?.as_f64()?;
    Some(json!([x, y]))
}

fn ring_area(ring: &[Value]) -> f64 {
    let p: Vec<(f64, f64)> = ring.iter().filter_map(|c| Some((c.get(0)?.as_f64()?, c.get(1)?.as_f64()?))).collect();
    p.windows(2).map(|w| w[0].0 * w[1].1 - w[1].0 * w[0].1).sum::<f64>() / 2.0
}

/// Esri JSON geometry → GeoJSON. Outer rings are clockwise (negative area),
/// holes counter-clockwise and belong to the preceding outer ring.
pub fn esri_to_geojson(g: &Value) -> Option<Value> {
    if let (Some(x), Some(y)) = (g.get("x").and_then(Value::as_f64), g.get("y").and_then(Value::as_f64)) {
        return Some(json!({ "type": "Point", "coordinates": [x, y] }));
    }
    if let Some(pts) = g.get("points").and_then(Value::as_array) {
        return Some(json!({ "type": "MultiPoint", "coordinates": pts.iter().map(pt).collect::<Option<Vec<_>>>()? }));
    }
    if let Some(paths) = g.get("paths").and_then(Value::as_array) {
        let lines: Vec<Vec<Value>> =
            paths.iter().map(|p| p.as_array()?.iter().map(pt).collect::<Option<Vec<_>>>()).collect::<Option<_>>()?;
        return Some(if lines.len() == 1 {
            json!({ "type": "LineString", "coordinates": lines[0] })
        } else {
            json!({ "type": "MultiLineString", "coordinates": lines })
        });
    }
    if let Some(rings) = g.get("rings").and_then(Value::as_array) {
        let mut polys: Vec<Vec<Vec<Value>>> = Vec::new();
        for r in rings {
            let ring: Vec<Value> = r.as_array()?.iter().map(pt).collect::<Option<_>>()?;
            if ring_area(&ring) <= 0.0 || polys.is_empty() {
                polys.push(vec![ring]);
            } else {
                polys.last_mut()?.push(ring);
            }
        }
        return Some(if polys.len() == 1 {
            json!({ "type": "Polygon", "coordinates": polys[0] })
        } else {
            json!({ "type": "MultiPolygon", "coordinates": polys })
        });
    }
    None
}

/// Promotes LineString/Polygon to their Multi form for multi-typed layers.
fn promote(g: Value, layer_type: Option<&str>) -> Value {
    let t = g.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
    match (t.as_str(), layer_type) {
        ("LineString", Some("MultiLineString")) | ("Polygon", Some("MultiPolygon")) | ("Point", Some("MultiPoint")) => {
            json!({ "type": format!("Multi{t}"), "coordinates": [g["coordinates"].clone()] })
        }
        _ => g,
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.split('/').all(|s| !s.is_empty() && s != "." && s != ".." && !s.contains(['?', '#', '\\', '%']))
}

impl ArcGis {
    pub fn new(settings: &Value, secrets: &Map<String, Value>, ctx: &ConnectorCtx) -> Result<Self, ConnectorError> {
        let base = settings_str(settings, "base_url").ok_or_else(|| ConnectorError::Config("base_url is required".into()))?;
        // `base_url` is the portal/server address; a full services URL (older sources) is kept.
        let mut base = base.trim_end_matches('/').to_string();
        if !base.contains("/rest/services") {
            base = format!("{}/rest/services", base.strip_suffix("/rest").unwrap_or(&base));
        }
        let mut base = Url::parse(&base).map_err(|_| ConnectorError::Config("invalid base_url".into()))?;
        base.set_query(None);
        let auth = settings_str(settings, "auth_type").unwrap_or_else(|| "none".into());
        if !["none", "generate_token", "oauth2_client_credentials", "api_key"].contains(&auth.as_str()) {
            return Err(ConnectorError::Config(format!("unknown auth_type {auth:?}")));
        }
        Ok(Self {
            base,
            auth,
            secrets: secrets.clone(),
            referer: settings_str(settings, "referer"),
            client_id: settings_str(settings, "client_id"),
            token_minutes: settings.get("token_expiration_min").and_then(Value::as_u64).unwrap_or(60).clamp(1, 1440),
            decode_domains: settings.get("decode_domains").and_then(Value::as_bool).unwrap_or(true),
            ctx: ctx.clone(),
            token: Mutex::new(None),
            meta: Mutex::new(HashMap::new()),
        })
    }

    fn secret(&self, k: &str) -> String {
        self.secrets.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
    }

    fn headers(&self) -> HeaderMap {
        let mut h = HeaderMap::new();
        if let Some(r) = self.referer.as_deref().and_then(|r| HeaderValue::from_str(r).ok()) {
            h.insert(REFERER, r);
        }
        h
    }

    fn url(&self, id: &str) -> Result<Url, ConnectorError> {
        if id.is_empty() {
            return Ok(self.base.clone());
        }
        if !valid_id(id) {
            return Err(ConnectorError::Config("invalid resource".into()));
        }
        Url::parse(&format!("{}/{}", self.base.as_str().trim_end_matches('/'), id))
            .map_err(|_| ConnectorError::Config("invalid resource".into()))
    }

    /// Token endpoint, as the server's own `/rest/info` reports it.
    async fn token_service(&self) -> Result<Url, ConnectorError> {
        let s = self.base.as_str();
        let root = &s[..s.find("/rest/services").unwrap_or(s.len())];
        let info_url = Url::parse(&format!("{root}/rest/info")).map_err(|_| ConnectorError::Config("invalid base_url".into()))?;
        let info = http::get_json(&self.ctx, &info_url, &self.headers(), &[("f".into(), "json".into())]).await?;
        let t = if self.auth == "generate_token" {
            info.pointer("/authInfo/tokenServicesUrl").and_then(Value::as_str).map(String::from)
        } else {
            // OAuth2 lives on the portal that owns the server (ArcGIS Online or Enterprise).
            let portal = info.get("owningSystemUrl").and_then(Value::as_str);
            portal.map(|p| format!("{}/sharing/rest/oauth2/token", p.trim_end_matches('/')))
        };
        let t = t.ok_or_else(|| ConnectorError::Config("the server does not report a token URL for this authentication".into()))?;
        Url::parse(&t).map_err(|_| ConnectorError::Source("invalid token URL".into()))
    }

    async fn token(&self, force: bool) -> Result<Option<String>, ConnectorError> {
        match self.auth.as_str() {
            "none" => return Ok(None),
            "api_key" => return Ok(Some(self.secret("api_key"))),
            _ => {}
        }
        let mut cached = self.token.lock().await;
        if !force {
            if let Some((t, exp)) = cached.as_ref() {
                if Instant::now() < *exp {
                    return Ok(Some(t.clone()));
                }
            }
        }
        let minutes = self.token_minutes.to_string();
        let (tok, secs) = if self.auth == "generate_token" {
            let url = self.token_service().await?;
            let mut form = vec![
                ("username".to_string(), self.secret("username")),
                ("password".to_string(), self.secret("password")),
                ("expiration".to_string(), minutes),
                ("f".to_string(), "json".to_string()),
            ];
            match &self.referer {
                Some(r) => form.extend([("client".into(), "referer".into()), ("referer".into(), r.clone())]),
                None => form.push(("client".into(), "requestip".into())),
            }
            let r = http::post_form(&self.ctx, &url, &self.headers(), &form).await?;
            (r.get("token").and_then(Value::as_str).map(String::from), self.token_minutes * 60)
        } else {
            let url = self.token_service().await?;
            let form = vec![
                ("client_id".to_string(), self.client_id.clone().unwrap_or_default()),
                ("client_secret".to_string(), self.secret("client_secret")),
                ("grant_type".to_string(), "client_credentials".to_string()),
                ("expiration".to_string(), minutes),
                ("f".to_string(), "json".to_string()),
            ];
            let r = http::post_form(&self.ctx, &url, &self.headers(), &form).await?;
            let secs = r.get("expires_in").and_then(Value::as_u64).unwrap_or(self.token_minutes * 60);
            (r.get("access_token").and_then(Value::as_str).map(String::from), secs)
        };
        let tok = tok.ok_or(ConnectorError::Auth)?;
        // Renew a minute early.
        *cached = Some((tok.clone(), Instant::now() + Duration::from_secs(secs.saturating_sub(60).max(30))));
        Ok(Some(tok))
    }

    /// GET with `f` and the token; a 498/499 (or 401/403) refreshes the token once.
    async fn call(&self, url: &Url, params: &[(String, String)]) -> Result<Value, ConnectorError> {
        let mut retried = false;
        loop {
            let token = self.token(retried).await?;
            let mut q = params.to_vec();
            if !q.iter().any(|(k, _)| k == "f") {
                q.push(("f".into(), "json".into()));
            }
            if let Some(t) = &token {
                q.push(("token".into(), t.clone()));
            }
            let res = http::get_json(&self.ctx, url, &self.headers(), &q).await;
            let code = match &res {
                Ok(v) => v.pointer("/error/code").and_then(Value::as_i64),
                Err(ConnectorError::Auth) => Some(401),
                Err(_) => None,
            };
            match code {
                Some(498 | 499 | 401 | 403) if token.is_some() && !retried => retried = true,
                // With a token, fall through so the server's own reason is shown.
                Some(498 | 499 | 401 | 403) if token.is_none() => return Err(ConnectorError::Auth),
                Some(_) => {
                    // ArcGIS often leaves `message` empty and explains in `details`.
                    let err = res?["error"].take();
                    let details = err["details"].as_array().into_iter().flatten().filter_map(Value::as_str);
                    let text: Vec<&str> = err["message"].as_str().into_iter().chain(details).filter(|s| !s.is_empty()).collect();
                    return Err(ConnectorError::Source(format!("code {}: {}", err["code"], text.join("; "))));
                }
                None => return res,
            }
        }
    }

    async fn layer_meta(&self, id: &str) -> Result<Value, ConnectorError> {
        if let Some(m) = self.meta.lock().await.get(id) {
            return Ok(m.clone());
        }
        let m = self.call(&self.url(id)?, &[]).await?;
        if m.get("fields").is_none() {
            return Err(ConnectorError::Config("not a layer or table".into()));
        }
        self.meta.lock().await.insert(id.to_string(), m.clone());
        Ok(m)
    }

    fn layers_of(&self, parent: &str, svc: &Value) -> Vec<Resource> {
        let mut out = Vec::new();
        for (list, kind) in [("layers", "layer"), ("tables", "table")] {
            for l in svc.get(list).and_then(Value::as_array).into_iter().flatten() {
                let Some(id) = l.get("id").and_then(Value::as_i64) else { continue };
                // Group layers have sub-layers instead of data.
                if l.get("subLayerIds").is_some_and(|s| !s.is_null()) {
                    continue;
                }
                out.push(Resource {
                    id: if parent.is_empty() { id.to_string() } else { format!("{parent}/{id}") },
                    name: l.get("name").and_then(Value::as_str).unwrap_or_default().to_string(),
                    kind: kind.into(),
                    selectable: true,
                    has_children: false,
                    geometry_type: l.get("geometryType").and_then(Value::as_str).and_then(esri_geometry_type).map(String::from),
                });
            }
        }
        out
    }
}

#[async_trait]
impl super::Connector for ArcGis {
    async fn test(&self) -> Result<String, ConnectorError> {
        let v = self.call(&self.base, &[]).await?;
        let version = v.get("currentVersion").map(|c| format!(" {c}")).unwrap_or_default();
        Ok(format!("ArcGIS REST{version}"))
    }

    async fn list_resources(&self, parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError> {
        let parent = parent.unwrap_or_default();
        let v = self.call(&self.url(parent)?, &[]).await?;
        if v.get("layers").is_some() || v.get("tables").is_some() {
            return Ok(self.layers_of(parent, &v));
        }
        let mut out = Vec::new();
        for f in v.get("folders").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            let id = if parent.is_empty() { f.to_string() } else { format!("{parent}/{f}") };
            out.push(Resource {
                id,
                name: f.to_string(),
                kind: "folder".into(),
                selectable: false,
                has_children: true,
                geometry_type: None,
            });
        }
        for s in v.get("services").and_then(Value::as_array).into_iter().flatten() {
            let (Some(name), Some(t)) = (s.get("name").and_then(Value::as_str), s.get("type").and_then(Value::as_str)) else { continue };
            if t != "FeatureServer" && t != "MapServer" {
                continue;
            }
            out.push(Resource {
                id: format!("{name}/{t}"),
                name: format!("{} ({t})", name.rsplit('/').next().unwrap_or(name)),
                kind: "service".into(),
                selectable: false,
                has_children: true,
                geometry_type: None,
            });
        }
        Ok(out)
    }

    async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError> {
        let m = self.layer_meta(resource).await?;
        let fields_meta = m.get("fields").and_then(Value::as_array).cloned().unwrap_or_default();
        let fields: Vec<FieldInfo> = fields_meta
            .iter()
            .filter_map(|f| {
                let t = f.get("type").and_then(Value::as_str).unwrap_or_default();
                if t == "esriFieldTypeGeometry" || t == "esriFieldTypeBlob" || t == "esriFieldTypeRaster" {
                    return None;
                }
                let decoded = self.decode_domains && coded_values(f).is_some();
                Some(FieldInfo {
                    name: f.get("name")?.as_str()?.to_string(),
                    source_type: t.to_string(),
                    data_type: if decoded { "text".into() } else { esri_data_type(t).into() },
                    nullable: f.get("nullable").and_then(Value::as_bool).unwrap_or(true),
                })
            })
            .collect();
        let oid = m
            .get("objectIdField")
            .and_then(Value::as_str)
            .map(String::from)
            .or_else(|| fields.iter().find(|f| f.source_type == "esriFieldTypeOID").map(|f| f.name.clone()));
        let mut keys: Vec<String> = oid.into_iter().collect();
        keys.extend(fields.iter().filter(|f| f.source_type == "esriFieldTypeGlobalID").map(|f| f.name.clone()));
        let geometry = m.get("geometryType").and_then(Value::as_str).and_then(esri_geometry_type).map(|t| GeomInfo {
            field: GEOMETRY.into(),
            geometry_type: t.into(),
            srid: 4326,
        });
        Ok(ResourceInfo { fields, geometry, key_candidates: keys })
    }

    async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError> {
        let m = self.layer_meta(resource).await?;
        let offset: u64 = match cursor {
            None => 0,
            Some(c) => c.parse().map_err(|_| ConnectorError::Config("invalid cursor".into()))?,
        };
        let max = m.get("maxRecordCount").and_then(Value::as_u64).unwrap_or(1000).max(1) as usize;
        let count = opts.page_size.min(max).max(1);
        let order = m.get("objectIdField").and_then(Value::as_str).unwrap_or(&opts.key_field).to_string();
        let layer_type = m.get("geometryType").and_then(Value::as_str).and_then(esri_geometry_type);
        let out_fields = match &opts.fields {
            Some(f) => {
                let mut f = f.clone();
                if !f.contains(&opts.key_field) {
                    f.push(opts.key_field.clone());
                }
                f.join(",")
            }
            None => "*".into(),
        };
        let mut params: Vec<(String, String)> = vec![
            ("where".into(), "1=1".into()),
            ("outFields".into(), out_fields),
            ("outSR".into(), "4326".into()),
            ("returnGeometry".into(), (opts.geometry_field.is_some() && layer_type.is_some()).to_string()),
            ("orderByFields".into(), order),
            ("resultOffset".into(), offset.to_string()),
            ("resultRecordCount".into(), count.to_string()),
        ];
        let url = self.url(format!("{resource}/query").trim_start_matches('/'))?;
        params.push(("f".into(), "geojson".into()));
        let (feats, exceeded, esri) = match self.call(&url, &params).await {
            Ok(v) if v.get("features").is_some() => {
                let ex = v
                    .pointer("/properties/exceededTransferLimit")
                    .or_else(|| v.get("exceededTransferLimit"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                (v["features"].as_array().cloned().unwrap_or_default(), ex, false)
            }
            Ok(_) | Err(ConnectorError::Source(_)) => {
                params.retain(|(k, _)| k != "f");
                params.push(("f".into(), "json".into()));
                let v = self.call(&url, &params).await?;
                let ex = v.get("exceededTransferLimit").and_then(Value::as_bool).unwrap_or(false);
                (v.get("features").and_then(Value::as_array).cloned().unwrap_or_default(), ex, true)
            }
            Err(e) => return Err(e),
        };
        let fields_meta = m.get("fields").and_then(Value::as_array).cloned().unwrap_or_default();
        let domains: HashMap<String, HashMap<String, Value>> = if self.decode_domains {
            fields_meta.iter().filter_map(|f| Some((f.get("name")?.as_str()?.to_string(), coded_values(f)?))).collect()
        } else {
            HashMap::new()
        };
        let dates: Vec<String> = fields_meta
            .iter()
            .filter(|f| f.get("type").and_then(Value::as_str) == Some("esriFieldTypeDate"))
            .filter_map(|f| f.get("name")?.as_str().map(String::from))
            .collect();
        let mut rows = Vec::with_capacity(feats.len());
        for f in &feats {
            let (props, g) = if esri {
                (f.get("attributes"), f.get("geometry").and_then(esri_to_geojson))
            } else {
                (f.get("properties"), f.get("geometry").filter(|g| g.is_object()).cloned())
            };
            let mut props = props.and_then(Value::as_object).cloned().unwrap_or_default();
            let key = props
                .get(&opts.key_field)
                .and_then(geom::canonical_key)
                .ok_or_else(|| ConnectorError::Source(format!("a feature has an empty {}", opts.key_field)))?;
            for (name, map) in &domains {
                if let Some(v) = props.get_mut(name) {
                    if let Some(label) = geom::canonical_key(v).and_then(|k| map.get(&k)) {
                        *v = label.clone();
                    }
                }
            }
            for d in &dates {
                if let Some(v) = props.get_mut(d) {
                    if let Some(ms) = v.as_i64() {
                        if let Some(t) = chrono::DateTime::from_timestamp_millis(ms) {
                            *v = Value::String(t.format("%Y-%m-%dT%H:%M:%SZ").to_string());
                        }
                    }
                }
            }
            if let Some(fs) = &opts.fields {
                props.retain(|k, _| fs.contains(k));
            }
            let geometry = if opts.geometry_field.is_some() { g.map(|g| promote(g, layer_type)) } else { None };
            rows.push(Row { key, geometry, properties: props });
        }
        let next = (!rows.is_empty() && (exceeded || rows.len() >= count)).then(|| (offset + rows.len() as u64).to_string());
        Ok(Page { rows, next, srid: None })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::datasource::rest::tests::ctx;
    use crate::datasource::{Connector, FetchOpts};
    use axum::{
        extract::{Form, Query, State},
        http::Uri,
        response::IntoResponse,
        routing::{get, post},
        Json, Router,
    };
    use serde_json::json;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[derive(Clone)]
    struct St {
        base: String,
        tokens: Arc<AtomicUsize>,
    }

    fn layer_meta() -> Value {
        json!({
            "id": 0, "name": "Hidran", "type": "Feature Layer", "geometryType": "esriGeometryPoint",
            "objectIdField": "OBJECTID", "maxRecordCount": 2,
            "fields": [
                { "name": "OBJECTID", "type": "esriFieldTypeOID", "nullable": false },
                { "name": "NAMA", "type": "esriFieldTypeString", "nullable": true },
                { "name": "STATUS", "type": "esriFieldTypeSmallInteger", "nullable": true,
                  "domain": { "type": "codedValue", "codedValues": [{ "name": "Aktif", "code": 1 }, { "name": "Rusak", "code": 2 }] } },
                { "name": "TGL", "type": "esriFieldTypeDate", "nullable": true },
                { "name": "TEKANAN", "type": "esriFieldTypeDouble", "nullable": true },
                { "name": "GlobalID", "type": "esriFieldTypeGlobalID", "nullable": false },
                { "name": "Shape", "type": "esriFieldTypeGeometry", "nullable": true }
            ]
        })
    }

    fn feature(oid: i64) -> Value {
        json!({ "type": "Feature", "id": oid, "geometry": { "type": "Point", "coordinates": [107.0 + oid as f64 / 10.0, -6.3] },
                "properties": { "OBJECTID": oid, "NAMA": format!("H-{oid}"), "STATUS": 1 + oid % 2, "TGL": 1735689600000i64, "TEKANAN": 2.5,
                                "GlobalID": format!("{{0000000{oid}-0000-0000-0000-000000000000}}") } })
    }

    async fn handler(State(st): State<St>, uri: Uri, Query(q): Query<HashMap<String, String>>) -> axum::response::Response {
        let path = uri.path().trim_end_matches('/');
        let token_ok = |want: &str| q.get("token").map(String::as_str) == Some(want);
        let body = match path {
            "/arcgis/rest/info" => {
                json!({ "owningSystemUrl": format!("{}/arcgis", st.base),
                        "authInfo": { "isTokenBasedSecurity": true, "tokenServicesUrl": format!("{}/arcgis/tokens/generateToken", st.base) } })
            }
            "/secure/rest/info" => json!({ "authInfo": { "tokenServicesUrl": format!("{}/secure/tokens/generateToken", st.base) } }),
            "/arcgis/rest/services" => {
                json!({ "folders": ["Utilitas"], "services": [{ "name": "Batas", "type": "MapServer" }, { "name": "Citra", "type": "ImageServer" }] })
            }
            "/arcgis/rest/services/Utilitas" => {
                json!({ "folders": [], "services": [{ "name": "Utilitas/Hidran", "type": "FeatureServer" }] })
            }
            "/arcgis/rest/services/Utilitas/Hidran/FeatureServer" => json!({
                "layers": [{ "id": 0, "name": "Hidran", "geometryType": "esriGeometryPoint" }],
                "tables": [{ "id": 1, "name": "Inspeksi" }]
            }),
            "/arcgis/rest/services/Utilitas/Hidran/FeatureServer/0" => layer_meta(),
            "/arcgis/rest/services/Utilitas/Hidran/FeatureServer/0/query" => {
                assert_eq!(q.get("f").map(String::as_str), Some("geojson"));
                assert_eq!(q.get("outSR").map(String::as_str), Some("4326"));
                assert_eq!(q.get("orderByFields").map(String::as_str), Some("OBJECTID"));
                let off: i64 = q.get("resultOffset").and_then(|o| o.parse().ok()).unwrap_or(0);
                let feats: Vec<Value> = (1..=3).filter(|i| *i > off).take(2).map(feature).collect();
                let more = off + (feats.len() as i64) < 3;
                json!({ "type": "FeatureCollection", "features": feats, "properties": { "exceededTransferLimit": more } })
            }
            "/secure/rest/services/S/FeatureServer/0" if token_ok("t2") => layer_meta(),
            "/secure/rest/services/S/FeatureServer/0" => json!({ "error": { "code": 498, "message": "Invalid token." } }),
            "/old/rest/services/P/MapServer/0" => json!({
                "id": 0, "name": "Persil", "geometryType": "esriGeometryPolygon", "objectIdField": "FID", "maxRecordCount": 1000,
                "fields": [{ "name": "FID", "type": "esriFieldTypeOID" }, { "name": "LUAS", "type": "esriFieldTypeDouble" }]
            }),
            "/old/rest/services/P/MapServer/0/query" if q.get("f").map(String::as_str) == Some("geojson") => {
                json!({ "error": { "code": 400, "message": "Invalid or missing input parameters." } })
            }
            "/old/rest/services/P/MapServer/0/query" => json!({
                "geometryType": "esriGeometryPolygon",
                "features": [{ "attributes": { "FID": 7, "LUAS": 12.5 },
                               "geometry": { "rings": [[[0.0, 0.0], [0.0, 4.0], [4.0, 4.0], [4.0, 0.0], [0.0, 0.0]]] } }]
            }),
            "/arcgis/rest/services/Locked/MapServer" if token_ok("oauth-1") => {
                json!({ "error": { "code": 403, "message": "", "details": ["no access to this item"] } })
            }
            _ => return (axum::http::StatusCode::NOT_FOUND, "no").into_response(),
        };
        Json(body).into_response()
    }

    async fn token(State(st): State<St>, Form(f): Form<HashMap<String, String>>) -> Json<Value> {
        assert_eq!(f.get("username").map(String::as_str), Some("u"));
        assert_eq!(f.get("password").map(String::as_str), Some("p"));
        let n = st.tokens.fetch_add(1, Ordering::SeqCst) + 1;
        Json(json!({ "token": format!("t{n}"), "expires": 4102444800000i64 }))
    }

    async fn oauth_token(Form(f): Form<HashMap<String, String>>) -> Json<Value> {
        assert_eq!(f.get("client_id").map(String::as_str), Some("id"));
        assert_eq!(f.get("client_secret").map(String::as_str), Some("s"));
        Json(json!({ "access_token": "oauth-1", "expires_in": 3600 }))
    }

    async fn stub() -> (String, Arc<AtomicUsize>) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        let tokens = Arc::new(AtomicUsize::new(0));
        let app = Router::new()
            .route("/arcgis/tokens/generateToken", post(token))
            .route("/secure/tokens/generateToken", post(token))
            .route("/arcgis/sharing/rest/oauth2/token", post(oauth_token))
            .fallback(get(handler))
            .with_state(St { base: base.clone(), tokens: tokens.clone() });
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        (base, tokens)
    }

    fn conn(settings: Value, secrets: Value) -> ArcGis {
        ArcGis::new(&settings, secrets.as_object().unwrap(), &ctx("127.0.0.0/8")).unwrap()
    }

    #[tokio::test]
    async fn arcgis_browse_folders_services_layers() {
        let (base, _) = stub().await;
        let c = conn(json!({ "base_url": format!("{base}/arcgis/rest/services") }), json!({}));
        let root = c.list_resources(None).await.unwrap();
        let names: Vec<(&str, &str)> = root.iter().map(|r| (r.id.as_str(), r.kind.as_str())).collect();
        assert_eq!(names, [("Utilitas", "folder"), ("Batas/MapServer", "service")], "image services are skipped");
        let svcs = c.list_resources(Some("Utilitas")).await.unwrap();
        assert_eq!(svcs[0].id, "Utilitas/Hidran/FeatureServer");
        let layers = c.list_resources(Some("Utilitas/Hidran/FeatureServer")).await.unwrap();
        assert_eq!(layers.len(), 2);
        assert_eq!((layers[0].id.as_str(), layers[0].kind.as_str()), ("Utilitas/Hidran/FeatureServer/0", "layer"));
        assert_eq!(layers[0].geometry_type.as_deref(), Some("Point"));
        assert!(layers[0].selectable);
        assert_eq!((layers[1].kind.as_str(), layers[1].geometry_type.as_deref()), ("table", None));
        assert!(c.list_resources(Some("../etc")).await.is_err());
    }

    #[tokio::test]
    async fn arcgis_portal_url_derives_services_and_oauth_token_urls() {
        let (base, _) = stub().await;
        for url in ["/arcgis", "/arcgis/", "/arcgis/rest", "/arcgis/rest/services"] {
            let c = conn(
                json!({ "base_url": format!("{base}{url}"), "auth_type": "oauth2_client_credentials", "client_id": "id" }),
                json!({ "client_secret": "s" }),
            );
            assert_eq!(c.list_resources(None).await.unwrap().len(), 2, "{url}");
            let err = c.list_resources(Some("Locked/MapServer")).await.unwrap_err().to_string();
            assert!(err.contains("403") && err.contains("no access to this item"), "{err}");
        }
    }

    #[tokio::test]
    async fn arcgis_describe_oid_key() {
        let (base, _) = stub().await;
        let c = conn(json!({ "base_url": format!("{base}/arcgis/rest/services") }), json!({}));
        let info = c.describe("Utilitas/Hidran/FeatureServer/0").await.unwrap();
        assert_eq!(info.key_candidates, ["OBJECTID", "GlobalID"]);
        assert_eq!(info.geometry.as_ref().unwrap().geometry_type, "Point");
        let t: Vec<(&str, &str)> = info.fields.iter().map(|f| (f.name.as_str(), f.data_type.as_str())).collect();
        assert_eq!(
            t,
            [("OBJECTID", "integer"), ("NAMA", "text"), ("STATUS", "text"), ("TGL", "date"), ("TEKANAN", "decimal"), ("GlobalID", "text")]
        );
    }

    #[tokio::test]
    async fn arcgis_paging_two_pages() {
        let (base, _) = stub().await;
        let c = conn(json!({ "base_url": format!("{base}/arcgis/rest/services") }), json!({}));
        let o = FetchOpts {
            key_field: "OBJECTID".into(),
            geometry_field: Some("geometry".into()),
            fields: None,
            page_size: 1000,
            check_keys: false,
        };
        let r = "Utilitas/Hidran/FeatureServer/0";
        let p1 = c.fetch_page(r, &o, None).await.unwrap();
        assert_eq!(p1.rows.iter().map(|r| r.key.as_str()).collect::<Vec<_>>(), ["1", "2"]);
        assert_eq!(p1.rows[0].geometry.as_ref().unwrap()["type"], "Point");
        let p2 = c.fetch_page(r, &o, p1.next.as_deref()).await.unwrap();
        assert_eq!(p2.rows.iter().map(|r| r.key.as_str()).collect::<Vec<_>>(), ["3"]);
        assert!(p2.next.is_none());
    }

    #[tokio::test]
    async fn arcgis_domain_decode() {
        let (base, _) = stub().await;
        let r = "Utilitas/Hidran/FeatureServer/0";
        let o = FetchOpts { key_field: "OBJECTID".into(), geometry_field: None, fields: None, page_size: 1000, check_keys: false };
        let c = conn(json!({ "base_url": format!("{base}/arcgis/rest/services") }), json!({}));
        let p = c.fetch_page(r, &o, None).await.unwrap();
        assert_eq!(p.rows[0].properties["STATUS"], "Rusak");
        assert_eq!(p.rows[1].properties["STATUS"], "Aktif");
        assert_eq!(p.rows[0].properties["TGL"], "2025-01-01T00:00:00Z");
        assert!(p.rows[0].geometry.is_none());
        let raw = conn(json!({ "base_url": format!("{base}/arcgis/rest/services"), "decode_domains": false }), json!({}));
        assert_eq!(raw.fetch_page(r, &o, None).await.unwrap().rows[0].properties["STATUS"], 2);
    }

    #[tokio::test]
    async fn arcgis_generate_token_then_retry_on_498() {
        let (base, tokens) = stub().await;
        let c = conn(
            json!({ "base_url": format!("{base}/secure/rest/services"), "auth_type": "generate_token" }),
            json!({ "username": "u", "password": "p" }),
        );
        let info = c.describe("S/FeatureServer/0").await.unwrap();
        assert_eq!(info.key_candidates[0], "OBJECTID");
        assert_eq!(tokens.load(Ordering::SeqCst), 2, "first token rejected with 498, refreshed once");
    }

    #[tokio::test]
    async fn arcgis_token_url_detected_from_info() {
        let (base, tokens) = stub().await;
        let c = conn(
            json!({ "base_url": format!("{base}/arcgis/rest/services"), "auth_type": "generate_token" }),
            json!({ "username": "u", "password": "p" }),
        );
        assert!(c.test().await.is_ok());
        assert_eq!(tokens.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn arcgis_esri_json_fallback() {
        let (base, _) = stub().await;
        let c = conn(json!({ "base_url": format!("{base}/old/rest/services") }), json!({}));
        let o = FetchOpts {
            key_field: "FID".into(),
            geometry_field: Some("geometry".into()),
            fields: None,
            page_size: 1000,
            check_keys: false,
        };
        let p = c.fetch_page("P/MapServer/0", &o, None).await.unwrap();
        assert_eq!(p.rows[0].key, "7");
        assert_eq!(p.rows[0].properties["LUAS"], 12.5);
        assert_eq!(p.rows[0].geometry.as_ref().unwrap()["type"], "MultiPolygon", "polygon layers import as MultiPolygon");
        let info = c.describe("P/MapServer/0").await.unwrap();
        assert_eq!(info.geometry.unwrap().geometry_type, "MultiPolygon");
    }

    #[test]
    fn esri_polygon_rings_to_geojson() {
        // Esri: outer rings clockwise, holes counter-clockwise.
        let g = json!({ "rings": [
            [[0.0, 0.0], [0.0, 4.0], [4.0, 4.0], [4.0, 0.0], [0.0, 0.0]],
            [[1.0, 1.0], [2.0, 1.0], [2.0, 2.0], [1.0, 2.0], [1.0, 1.0]]
        ] });
        let out = esri_to_geojson(&g).unwrap();
        assert_eq!(out["type"], "Polygon");
        assert_eq!(out["coordinates"].as_array().unwrap().len(), 2);
        let two = json!({ "rings": [
            [[0.0, 0.0], [0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]],
            [[5.0, 5.0], [5.0, 6.0], [6.0, 6.0], [6.0, 5.0], [5.0, 5.0]]
        ] });
        assert_eq!(esri_to_geojson(&two).unwrap()["type"], "MultiPolygon");
        assert_eq!(esri_to_geojson(&json!({ "x": 1.0, "y": 2.0 })).unwrap(), json!({ "type": "Point", "coordinates": [1.0, 2.0] }));
        assert_eq!(esri_to_geojson(&json!({ "paths": [[[0.0, 0.0], [1.0, 1.0]]] })).unwrap()["type"], "LineString");
        assert!(esri_to_geojson(&json!({ "x": "NaN" })).is_none());
    }
}
