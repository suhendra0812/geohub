//! Data sources: connections to external databases and services whose
//! resources are imported into read-only GeoHub datasets.
//!
//! A data source is an asset (`type = "datasource"`) whose `config` is
//! `{ kind, settings }`. Credentials never live in `config`; they are sealed
//! in `datasource_secrets` (see [`crate::secrets`]). Each kind is a
//! [`Connector`]; the web renders its form from [`KindInfo::config_schema`].

use std::path::PathBuf;

use async_trait::async_trait;
use serde::Serialize;
use serde_json::{json, Map, Value};
use uuid::Uuid;

pub mod arcgis;
pub mod geom;
pub mod http;
pub mod mssql;
pub mod mysql;
pub mod postgres;
pub mod rest;
pub mod scheduler;
pub mod sqlite;
pub mod sync;

use crate::config::Config;
use crate::error::AppError;
use crate::net::NetPolicy;
use crate::state::AppState;

// ------------------------------------------------------------------ types

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConfigField {
    pub name: &'static str,
    pub label_id: &'static str,
    pub label_en: &'static str,
    /// text | password | number | boolean | select | url | textarea
    pub kind: &'static str,
    pub required: bool,
    pub secret: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<(&'static str, &'static str)>,
    /// `{ "<field>": ["value", ...] }`: shown only when another field has one of the values.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_if: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub help_id: Option<&'static str>,
}

fn field(name: &'static str, label_id: &'static str, label_en: &'static str, kind: &'static str) -> ConfigField {
    ConfigField {
        name,
        label_id,
        label_en,
        kind,
        required: false,
        secret: kind == "password",
        default: None,
        options: Vec::new(),
        show_if: None,
        help_id: None,
    }
}

impl ConfigField {
    fn required(mut self) -> Self {
        self.required = true;
        self
    }
    fn secret(mut self) -> Self {
        self.secret = true;
        self
    }
    fn default(mut self, v: Value) -> Self {
        self.default = Some(v);
        self
    }
    fn options(mut self, o: &[(&'static str, &'static str)]) -> Self {
        self.options = o.to_vec();
        self
    }
    fn show_if(mut self, name: &str, values: &[&str]) -> Self {
        self.show_if = Some(json!({ name: values }));
        self
    }
    fn help(mut self, h: &'static str) -> Self {
        self.help_id = Some(h);
        self
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct KindInfo {
    pub kind: &'static str,
    pub label: &'static str,
    /// database | api | gis
    pub category: &'static str,
    pub supports_geometry: bool,
    pub config_schema: Vec<ConfigField>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Resource {
    pub id: String,
    pub name: String,
    /// schema | table | view | folder | service | layer | endpoint
    pub kind: String,
    pub selectable: bool,
    pub has_children: bool,
    pub geometry_type: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct FieldInfo {
    pub name: String,
    pub source_type: String,
    /// One of the schema data types: text | integer | decimal | boolean | date.
    pub data_type: String,
    pub nullable: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct GeomInfo {
    pub field: String,
    pub geometry_type: String,
    pub srid: i32,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ResourceInfo {
    pub fields: Vec<FieldInfo>,
    pub geometry: Option<GeomInfo>,
    pub key_candidates: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Row {
    pub key: String,
    pub geometry: Option<Value>,
    pub properties: Map<String, Value>,
}

#[derive(Clone, Debug)]
pub struct FetchOpts {
    pub key_field: String,
    pub geometry_field: Option<String>,
    pub fields: Option<Vec<String>>,
    pub page_size: usize,
    /// On the first page, verify the whole resource has no empty or repeated
    /// keys (keyset paging would otherwise skip such rows silently).
    pub check_keys: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Page {
    pub rows: Vec<Row>,
    pub next: Option<String>,
    /// `None`: geometry is already EPSG:4326; otherwise reprojected while staging.
    pub srid: Option<i32>,
}

/// Errors whose `Display` is safe to show to users (never credentials).
#[derive(Debug)]
pub enum ConnectorError {
    Config(String),
    Network(String),
    Auth,
    Source(String),
    Limit(String),
}

impl std::fmt::Display for ConnectorError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ConnectorError::Config(m) => write!(f, "{m}"),
            ConnectorError::Network(m) => write!(f, "could not reach the source: {m}"),
            ConnectorError::Auth => write!(f, "the source refused the credentials"),
            ConnectorError::Source(m) => write!(f, "the source returned an error: {m}"),
            ConnectorError::Limit(m) => write!(f, "{m}"),
        }
    }
}

impl From<ConnectorError> for AppError {
    fn from(e: ConnectorError) -> Self {
        match e {
            ConnectorError::Config(_) | ConnectorError::Limit(_) => AppError::bad(e.to_string()),
            _ => AppError::BadGateway(e.to_string()),
        }
    }
}

impl From<crate::net::NetError> for ConnectorError {
    fn from(e: crate::net::NetError) -> Self {
        match e {
            crate::net::NetError::Invalid => ConnectorError::Config("invalid host".into()),
            crate::net::NetError::NotAllowed(m) => ConnectorError::Config(format!("{m} (not allowed)")),
            crate::net::NetError::Resolve => ConnectorError::Network("could not resolve host".into()),
        }
    }
}

/// Result of the first-page key check (`FetchOpts::check_keys`).
pub fn key_check(key: &str, empty: i64, repeated: i64) -> Result<(), ConnectorError> {
    if empty > 0 {
        return Err(ConnectorError::Source(format!("{empty} rows have an empty {key}; choose another key field")));
    }
    if repeated > 0 {
        return Err(ConnectorError::Source(format!(
            "{key} has values that appear more than once ({repeated} rows); choose a unique key field"
        )));
    }
    Ok(())
}

#[async_trait]
pub trait Connector: Send + Sync {
    /// Connects and returns a short human message ("PostgreSQL 16.2").
    async fn test(&self) -> Result<String, ConnectorError>;
    async fn list_resources(&self, parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError>;
    async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError>;
    async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError>;
}

#[derive(Clone)]
pub struct ConnectorCtx {
    pub net: NetPolicy,
    pub sqlite_dir: Option<PathBuf>,
    pub max_page_bytes: usize,
}

impl ConnectorCtx {
    pub fn from_state(state: &AppState) -> Result<Self, AppError> {
        Ok(Self {
            net: NetPolicy::from_config(&state.config).map_err(AppError::internal)?,
            sqlite_dir: state.config.datasource_sqlite_dir.clone(),
            max_page_bytes: 50 * 1024 * 1024,
        })
    }
}

// ------------------------------------------------------------------ registry

/// Production keeps the reminder: there, TLS can be off only for a host on the allowlist. Development has no such limit on private hosts.
const TLS_PRODUCTION: &[(&str, &str)] = &[("verify-full", "TLS (verified)"), ("off", "Off (allowlisted private hosts only)")];
const TLS_DEVELOPMENT: &[(&str, &str)] = &[("verify-full", "TLS (verified)"), ("off", "Off")];

fn db_fields(port: i64, production: bool) -> Vec<ConfigField> {
    vec![
        field("host", "Host", "Host", "text").required(),
        field("port", "Port", "Port", "number").default(json!(port)),
        field("database", "Database", "Database", "text").required(),
        field("tls", "TLS", "TLS", "select")
            .options(if production { TLS_PRODUCTION } else { TLS_DEVELOPMENT })
            .default(json!("verify-full")),
        field("ca_pem", "Sertifikat CA (PEM, opsional)", "CA certificate (PEM, optional)", "textarea"),
        field("username", "Username", "Username", "text").required().secret(),
        field("password", "Password", "Password", "password"),
    ]
}

pub fn kinds(cfg: &Config) -> Vec<KindInfo> {
    let mut out = vec![
        KindInfo {
            kind: "postgres",
            label: "PostgreSQL / PostGIS",
            category: "database",
            supports_geometry: true,
            config_schema: db_fields(5432, cfg.production),
        },
        KindInfo {
            kind: "mysql",
            label: "MySQL / MariaDB",
            category: "database",
            supports_geometry: true,
            config_schema: db_fields(3306, cfg.production),
        },
        KindInfo {
            kind: "mssql",
            label: "SQL Server",
            category: "database",
            supports_geometry: true,
            config_schema: db_fields(1433, cfg.production),
        },
        KindInfo {
            kind: "rest",
            label: "REST API",
            category: "api",
            supports_geometry: true,
            config_schema: vec![
                field("base_url", "URL dasar", "Base URL", "url").required(),
                field("auth_type", "Otentikasi", "Authentication", "select")
                    .options(&[("none", "None"), ("bearer", "Bearer token"), ("basic", "Basic"), ("api_key", "API key")])
                    .default(json!("none")),
                field("token", "Bearer token", "Bearer token", "password").show_if("auth_type", &["bearer"]),
                field("username", "Username", "Username", "text").secret().show_if("auth_type", &["basic"]),
                field("password", "Password", "Password", "password").show_if("auth_type", &["basic"]),
                field("api_key_name", "Nama API key", "API key name", "text").show_if("auth_type", &["api_key"]),
                field("api_key_in", "Letak API key", "API key location", "select")
                    .options(&[("header", "Header"), ("query", "Query")])
                    .default(json!("header"))
                    .show_if("auth_type", &["api_key"]),
                field("api_key", "API key", "API key", "password").show_if("auth_type", &["api_key"]),
                field("headers", "Header tambahan (JSON)", "Extra headers (JSON)", "textarea"),
            ],
        },
        KindInfo {
            kind: "arcgis",
            label: "ArcGIS REST",
            category: "gis",
            supports_geometry: true,
            config_schema: vec![
                field("base_url", "URL portal ArcGIS", "ArcGIS portal URL", "url").required().help("https://gis.example.com/arcgis"),
                field("auth_type", "Otentikasi", "Authentication", "select")
                    .options(&[
                        ("none", "None"),
                        ("generate_token", "generateToken (username/password)"),
                        ("oauth2_client_credentials", "OAuth2 client credentials"),
                        ("api_key", "API key"),
                    ])
                    .default(json!("none")),
                field("username", "Username", "Username", "text").secret().show_if("auth_type", &["generate_token"]),
                field("password", "Password", "Password", "password").show_if("auth_type", &["generate_token"]),
                field("client_id", "Client ID", "Client ID", "text").show_if("auth_type", &["oauth2_client_credentials"]),
                field("client_secret", "Client secret", "Client secret", "password").show_if("auth_type", &["oauth2_client_credentials"]),
                field("api_key", "API key", "API key", "password").show_if("auth_type", &["api_key"]),
            ],
        },
    ];
    if cfg.datasource_sqlite_dir.is_some() {
        out.insert(
            2,
            KindInfo {
                kind: "sqlite",
                label: "SQLite",
                category: "database",
                supports_geometry: true,
                config_schema: vec![field("file", "Berkas", "File", "text").required().help("Relatif terhadap folder SQLite server")],
            },
        );
    }
    out
}

fn kind_info(cfg: &Config, kind: &str) -> Option<KindInfo> {
    kinds(cfg).into_iter().find(|k| k.kind == kind)
}

/// Names a kind keeps in the secrets store.
pub fn secret_names(cfg: &Config, kind: &str) -> Vec<&'static str> {
    kind_info(cfg, kind).map(|k| k.config_schema.iter().filter(|f| f.secret).map(|f| f.name).collect()).unwrap_or_default()
}

/// Validates a data source `config` (`{ kind, settings }`); returns the kind.
pub fn validate_config(cfg: &Config, config: &Value) -> Result<String, AppError> {
    let obj = config.as_object().ok_or_else(|| AppError::bad("config must be an object"))?;
    let kind = obj.get("kind").and_then(Value::as_str).ok_or_else(|| AppError::bad("config.kind is required"))?;
    let info = kind_info(cfg, kind).ok_or_else(|| AppError::bad(format!("unknown data source kind {kind:?}")))?;
    let settings = obj.get("settings").and_then(Value::as_object).ok_or_else(|| AppError::bad("config.settings must be an object"))?;
    if obj.keys().any(|k| k != "kind" && k != "settings") {
        return Err(AppError::bad("config may only contain kind and settings"));
    }
    for f in &info.config_schema {
        if f.secret && settings.contains_key(f.name) {
            return Err(AppError::bad(format!("{} is a secret; secrets go in the secrets field", f.name)));
        }
        if f.required && !f.secret && settings.get(f.name).is_none_or(|v| v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty())) {
            return Err(AppError::bad(format!("settings.{} is required", f.name)));
        }
    }
    if settings.get("tls").and_then(Value::as_str) == Some("off") {
        let host = settings.get("host").and_then(Value::as_str).unwrap_or_default();
        let policy = NetPolicy::from_config(cfg).map_err(AppError::internal)?;
        if !policy.is_listed_private(host) {
            return Err(AppError::bad("TLS can only be off for a private host (in production, one on the allowlist)"));
        }
    }
    Ok(kind.to_string())
}

/// Host shown to people who may view but not manage the source.
pub fn host_of(config: &Value) -> Option<String> {
    let s = config.get("settings")?;
    if let Some(h) = s.get("host").and_then(Value::as_str) {
        return Some(h.to_string());
    }
    let u = s.get("base_url").and_then(Value::as_str)?;
    url::Url::parse(u).ok()?.host_str().map(String::from)
}

/// Where a source's credentials go: kind, host/port/database and the origin
/// of its URLs. Secrets are dropped when this changes (they must not follow a
/// source that now points elsewhere).
pub fn target_of(config: &Value) -> Value {
    let s = config.get("settings").cloned().unwrap_or(Value::Null);
    let origin = |k: &str| s.get(k).and_then(Value::as_str).and_then(|u| url::Url::parse(u.trim()).ok()).map(|u| http::origin_of(&u));
    json!({
        "kind": config.get("kind"),
        "host": s.get("host").and_then(Value::as_str).map(|h| h.trim().to_ascii_lowercase()),
        "port": s.get("port").map(|p| p.to_string().trim_matches('"').to_string()),
        "database": s.get("database"),
        "base_url": origin("base_url"),
        "token_url": origin("token_url"),
    })
}

pub fn public_config(config: &Value) -> Value {
    json!({ "kind": config.get("kind").cloned().unwrap_or(Value::Null), "host": host_of(config) })
}

// ------------------------------------------------------------------ secrets store

fn secret_box(state: &AppState) -> Result<&crate::secrets::SecretBox, AppError> {
    state.secrets.as_ref().ok_or(AppError::Unavailable("data sources are not configured (GEOHUB_SECRETS_KEY)"))
}

pub async fn read_secrets(state: &AppState, asset_id: Uuid) -> Result<Map<String, Value>, AppError> {
    let row: Option<(Vec<u8>, Vec<u8>)> = sqlx::query_as("SELECT nonce, ciphertext FROM datasource_secrets WHERE asset_id = $1")
        .bind(asset_id)
        .fetch_optional(&state.db)
        .await?;
    match row {
        None => Ok(Map::new()),
        Some((nonce, ct)) => match secret_box(state)?.open(&nonce, &ct)? {
            Value::Object(m) => Ok(m),
            _ => Ok(Map::new()),
        },
    }
}

/// Writes the full secret map (nulls and empty strings dropped).
pub async fn write_secrets<'e>(
    state: &AppState,
    exec: impl sqlx::PgExecutor<'e>,
    asset_id: Uuid,
    secrets: &Map<String, Value>,
) -> Result<(), AppError> {
    let clean: Map<String, Value> =
        secrets.iter().filter(|(_, v)| !v.is_null() && v.as_str() != Some("")).map(|(k, v)| (k.clone(), v.clone())).collect();
    let (nonce, ct) = secret_box(state)?.seal(&Value::Object(clean))?;
    sqlx::query(
        "INSERT INTO datasource_secrets (asset_id, nonce, ciphertext) VALUES ($1, $2, $3)
         ON CONFLICT (asset_id) DO UPDATE SET nonce = EXCLUDED.nonce, ciphertext = EXCLUDED.ciphertext, updated_at = now()",
    )
    .bind(asset_id)
    .bind(nonce)
    .bind(ct)
    .execute(exec)
    .await?;
    Ok(())
}

/// Checks that every submitted secret is one the kind declares.
pub fn check_secret_names(cfg: &Config, kind: &str, secrets: &Map<String, Value>) -> Result<(), AppError> {
    let names = secret_names(cfg, kind);
    if let Some(k) = secrets.keys().find(|k| !names.contains(&k.as_str())) {
        return Err(AppError::bad(format!("{k:?} is not a secret of a {kind} data source")));
    }
    if secrets.values().any(|v| !(v.is_null() || v.is_string())) {
        return Err(AppError::bad("secret values must be strings"));
    }
    Ok(())
}

pub fn names_of(m: &Map<String, Value>) -> Vec<String> {
    let mut v: Vec<String> = m.keys().cloned().collect();
    v.sort();
    v
}

/// `(kind, settings, secrets)` of a data source.
pub async fn load(state: &AppState, asset_id: Uuid) -> Result<(String, Value, Map<String, Value>), AppError> {
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1 AND asset_type = 'datasource'")
        .bind(asset_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound)?;
    let kind = config.get("kind").and_then(Value::as_str).unwrap_or_default().to_string();
    let settings = config.get("settings").cloned().unwrap_or_else(|| json!({}));
    Ok((kind, settings, read_secrets(state, asset_id).await?))
}

/// Builds the connector for a kind.
pub fn build(kind: &str, settings: &Value, secrets: &Map<String, Value>, ctx: &ConnectorCtx) -> Result<Box<dyn Connector>, ConnectorError> {
    match kind {
        "postgres" => Ok(Box::new(postgres::Postgres::new(settings, secrets, ctx)?)),
        "mysql" => Ok(Box::new(mysql::MySql::new(settings, secrets, ctx)?)),
        "sqlite" => Ok(Box::new(sqlite::Sqlite::new(settings, ctx)?)),
        "mssql" => Ok(Box::new(mssql::Mssql::new(settings, secrets, ctx)?)),
        "rest" => Ok(Box::new(rest::Rest::new(settings, secrets, ctx)?)),
        "arcgis" => Ok(Box::new(arcgis::ArcGis::new(settings, secrets, ctx)?)),
        other => Err(ConnectorError::Config(format!("unknown data source kind {other:?}"))),
    }
}

/// Why a connection could not be made, in words that help the person fixing the host or port.
/// Nothing from the driver's own message is passed on: it can carry connection details.
pub fn io_reason(kind: std::io::ErrorKind) -> ConnectorError {
    use std::io::ErrorKind as K;
    let m = match kind {
        K::ConnectionRefused => {
            "connection refused: nothing is listening on that host and port. Inside Docker, localhost is the API container itself; use host.docker.internal for a service on this machine"
        }
        K::TimedOut => "connection timed out: check the address, the port and any firewall",
        K::HostUnreachable | K::NetworkUnreachable => "host unreachable: check the address and any firewall",
        K::ConnectionReset | K::ConnectionAborted | K::UnexpectedEof | K::BrokenPipe => {
            "the server closed the connection while connecting: check the port and the TLS setting (an older server may need its CA certificate)"
        }
        _ => "connection failed",
    };
    ConnectorError::Network(m.into())
}
