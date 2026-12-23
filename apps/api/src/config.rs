use std::{env, net::SocketAddr, path::PathBuf, time::Duration};

/// Runtime configuration, read once from the environment at startup.
#[derive(Clone, Debug)]
pub struct Config {
    pub bind: SocketAddr,
    pub database_url: String,
    pub db_max_connections: u32,
    pub production: bool,
    pub jwt_secret: String,
    pub access_ttl: Duration,
    pub refresh_ttl: Duration,
    pub cors_origins: Vec<String>,
    /// Trust `X-Forwarded-For` (only behind a reverse proxy you control).
    pub trust_proxy: bool,
    pub ogc_allowlist: Vec<String>,
    /// `GEOHUB_PUBLIC_URL`: public base URL (no trailing slash) used in OGC links.
    pub public_url: Option<String>,
    pub storage: Option<StorageConfig>,
    pub max_upload_bytes: u64,
    pub bootstrap_admin: Option<BootstrapAdmin>,
    pub app_version: String,
    /// `GEOHUB_ENV_LABEL`: name of a deployment that is not production ("STAGING"), shown in the web app.
    pub env_label: Option<String>,
    /// `GEOHUB_SECRETS_KEY`: base64 of 32 bytes; encrypts data source credentials.
    pub secrets_key: Option<String>,
    /// `GEOHUB_DATASOURCE_PRIVATE_HOSTS`: private hosts/CIDRs data sources may reach.
    pub datasource_private_hosts: String,
    /// `GEOHUB_DATASOURCE_SQLITE_DIR`: SQLite sources are confined here; unset disables SQLite.
    pub datasource_sqlite_dir: Option<PathBuf>,
    pub import_concurrency: usize,
    pub import_tick_secs: u64,
    pub import_timeout_secs: u64,
    pub import_max_rows: u64,
    /// `GEOHUB_INGEST_TMP`: root of the per-upload work directories.
    pub ingest_tmp: PathBuf,
    /// `GEOHUB_EXPORT_TMP`: root of the per-export work directories, on disk (an export can
    /// outgrow the ingest tmpfs).
    pub export_tmp: PathBuf,
    /// `GEOHUB_INGEST_BIN`: the `geohub-ingest` executable.
    pub ingest_bin: PathBuf,
    /// `GEOHUB_INGEST_MEMORY_MB`: address-space limit of the child, on Linux.
    pub ingest_memory_mb: u64,
    /// Single sign-on with one OpenID Connect provider; `None` when not configured.
    pub oidc: Option<OidcConfig>,
}

/// `GEOHUB_OIDC_*`: one OpenID Connect provider (authorization code flow with PKCE).
#[derive(Clone)]
pub struct OidcConfig {
    pub issuer: String,
    pub client_id: String,
    pub client_secret: String,
    pub scopes: String,
    /// Text of the sign-in button.
    pub label: String,
    /// Slug of the organization that new accounts join as `viewer`; unknown people are refused when unset.
    pub provision_org: Option<String>,
    /// Attach a sign-in to the existing account with the same email (the provider must be the organization's own).
    pub link_by_email: bool,
}

impl std::fmt::Debug for OidcConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OidcConfig").field("issuer", &self.issuer).field("client_id", &self.client_id).finish_non_exhaustive()
    }
}

#[derive(Clone, Debug)]
pub struct StorageConfig {
    /// Endpoint the API uses (e.g. http://storage:9000 inside compose).
    pub endpoint: url::Url,
    /// Endpoint browsers use for presigned URLs (e.g. https://s3.example.com).
    pub public_endpoint: url::Url,
    pub bucket: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
    pub path_style: bool,
}

#[derive(Clone, Debug)]
pub struct BootstrapAdmin {
    pub org_slug: String,
    pub org_name: String,
    pub username: String,
    pub email: String,
    pub password: String,
}

fn var(name: &str) -> Option<String> {
    env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn list(name: &str) -> Vec<String> {
    var(name).map(|v| v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()).unwrap_or_default()
}

/// `geohub-ingest` next to the running executable, or looked up on `PATH` if that is unknown.
fn default_ingest_bin() -> PathBuf {
    let name = format!("geohub-ingest{}", env::consts::EXE_SUFFIX);
    env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join(&name))).unwrap_or_else(|| name.into())
}

/// `http://localhost`, `127.0.0.1` or `[::1]`: the one plain-http address production still accepts.
fn is_local_url(u: &str) -> bool {
    url::Url::parse(u).ok().and_then(|p| p.host_str().map(|h| matches!(h, "localhost" | "127.0.0.1" | "[::1]" | "::1"))).unwrap_or(false)
}

fn secs(name: &str, default: u64) -> Duration {
    Duration::from_secs(var(name).and_then(|v| v.parse().ok()).unwrap_or(default))
}

/// Development is always marked, so it is never taken for the real thing. Staging runs in production
/// mode, so only its own setting can tell it apart.
fn env_label(set: Option<String>, production: bool) -> Option<String> {
    set.map(|l| l.chars().take(16).collect()).or_else(|| (!production).then(|| "DEV".into()))
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        // Unset means production: the safe mode is the default, so a missing variable can never open
        // private hosts or plain http. A typo is an error, not a quiet fall-back to development.
        let production = match var("APP_ENV").as_deref() {
            None | Some("production") => true,
            Some("development") => false,
            Some(other) => return Err(format!("APP_ENV must be 'production' or 'development', got {other:?}")),
        };

        let jwt_secret = match var("JWT_SECRET") {
            Some(s) if s.len() >= 32 => s,
            Some(_) if production => return Err("JWT_SECRET must be at least 32 characters".into()),
            None if production => return Err("JWT_SECRET is required in production".into()),
            other => {
                tracing::warn!("JWT_SECRET missing/short — using an insecure development secret");
                other.filter(|s| s.len() >= 32).unwrap_or_else(|| "dev-only-insecure-secret-change-me-0123456789".into())
            }
        };

        let cors_origins = list("CORS_ALLOWED_ORIGINS");
        if production && cors_origins.iter().any(|o| o == "*") {
            return Err("CORS_ALLOWED_ORIGINS='*' is not allowed in production".into());
        }

        let storage = match (var("S3_ENDPOINT"), var("S3_BUCKET"), var("S3_ACCESS_KEY"), var("S3_SECRET_KEY")) {
            (Some(endpoint), Some(bucket), Some(access_key), Some(secret_key)) => {
                let endpoint = url::Url::parse(&endpoint).map_err(|e| format!("S3_ENDPOINT: {e}"))?;
                let public_endpoint = match var("S3_PUBLIC_ENDPOINT") {
                    Some(p) => url::Url::parse(&p).map_err(|e| format!("S3_PUBLIC_ENDPOINT: {e}"))?,
                    None => endpoint.clone(),
                };
                Some(StorageConfig {
                    endpoint,
                    public_endpoint,
                    bucket,
                    region: var("S3_REGION").unwrap_or_else(|| "us-east-1".into()),
                    access_key,
                    secret_key,
                    path_style: var("S3_PATH_STYLE").map(|v| v != "false").unwrap_or(true),
                })
            }
            _ => {
                tracing::warn!("S3_* not configured — uploads and attachments are disabled");
                None
            }
        };

        let bootstrap_admin = match (var("GEOHUB_ADMIN_USERNAME"), var("GEOHUB_ADMIN_PASSWORD")) {
            (Some(username), Some(password)) => {
                if password.len() < 12 {
                    return Err("GEOHUB_ADMIN_PASSWORD must be at least 12 characters".into());
                }
                Some(BootstrapAdmin {
                    org_slug: var("GEOHUB_ORG_SLUG").unwrap_or_else(|| "geohub".into()),
                    org_name: var("GEOHUB_ORG_NAME").unwrap_or_else(|| "GeoHub".into()),
                    email: var("GEOHUB_ADMIN_EMAIL").unwrap_or_else(|| format!("{username}@localhost")),
                    username,
                    password,
                })
            }
            _ => None,
        };

        let public_url = var("GEOHUB_PUBLIC_URL").map(|u| u.trim_end_matches('/').to_string());
        if let Some(u) = &public_url {
            if !u.starts_with("http://") && !u.starts_with("https://") {
                return Err("GEOHUB_PUBLIC_URL must start with http:// or https://".into());
            }
            if production && u.starts_with("http://") && !is_local_url(u) {
                return Err("GEOHUB_PUBLIC_URL must be an https:// URL in production".into());
            }
        }

        let oidc = match (var("GEOHUB_OIDC_ISSUER"), var("GEOHUB_OIDC_CLIENT_ID"), var("GEOHUB_OIDC_CLIENT_SECRET")) {
            (Some(issuer), Some(client_id), Some(client_secret)) => {
                if public_url.is_none() {
                    return Err("GEOHUB_PUBLIC_URL is required for single sign-on (it builds the redirect URI)".into());
                }
                if !issuer.starts_with("https://") && !(issuer.starts_with("http://") && !production) {
                    return Err("GEOHUB_OIDC_ISSUER must be an https:// URL".into());
                }
                Some(OidcConfig {
                    issuer: issuer.trim_end_matches('/').to_string(),
                    client_id,
                    client_secret,
                    scopes: var("GEOHUB_OIDC_SCOPES").unwrap_or_else(|| "openid email profile".into()),
                    label: var("GEOHUB_OIDC_LABEL").unwrap_or_else(|| "Single sign-on".into()),
                    provision_org: var("GEOHUB_OIDC_PROVISION_ORG"),
                    link_by_email: var("GEOHUB_OIDC_LINK_BY_EMAIL").map(|v| v != "false" && v != "0").unwrap_or(true),
                })
            }
            (None, None, None) => None,
            _ => return Err("GEOHUB_OIDC_ISSUER, GEOHUB_OIDC_CLIENT_ID and GEOHUB_OIDC_CLIENT_SECRET must be set together".into()),
        };

        Ok(Self {
            bind: var("BIND_ADDR").unwrap_or_else(|| "0.0.0.0:8080".into()).parse().map_err(|e| format!("BIND_ADDR: {e}"))?,
            database_url: var("DATABASE_URL").unwrap_or_else(|| "postgres://geohub:geohub@localhost:5432/geohub".into()),
            db_max_connections: var("DB_MAX_CONNECTIONS").and_then(|v| v.parse().ok()).unwrap_or(16),
            production,
            jwt_secret,
            access_ttl: secs("ACCESS_TOKEN_TTL_SECS", 15 * 60),
            refresh_ttl: secs("REFRESH_TOKEN_TTL_SECS", 30 * 24 * 3600),
            cors_origins,
            trust_proxy: var("TRUST_PROXY").map(|v| v == "true" || v == "1").unwrap_or(false),
            ogc_allowlist: list("OGC_PROXY_ALLOWLIST").into_iter().map(|s| s.to_ascii_lowercase()).collect(),
            public_url,
            storage,
            max_upload_bytes: var("MAX_UPLOAD_BYTES").and_then(|v| v.parse().ok()).unwrap_or(512 * 1024 * 1024),
            bootstrap_admin,
            app_version: var("APP_VERSION").unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string()),
            env_label: env_label(var("GEOHUB_ENV_LABEL"), production),
            secrets_key: var("GEOHUB_SECRETS_KEY"),
            datasource_private_hosts: var("GEOHUB_DATASOURCE_PRIVATE_HOSTS").unwrap_or_default(),
            datasource_sqlite_dir: var("GEOHUB_DATASOURCE_SQLITE_DIR").map(PathBuf::from),
            import_concurrency: var("GEOHUB_IMPORT_CONCURRENCY").and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(2),
            import_tick_secs: var("GEOHUB_IMPORT_TICK_SECS").and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(60),
            import_timeout_secs: var("GEOHUB_IMPORT_TIMEOUT_SECS").and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(600),
            import_max_rows: var("GEOHUB_IMPORT_MAX_ROWS").and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(500_000),
            ingest_tmp: var("GEOHUB_INGEST_TMP").map(PathBuf::from).unwrap_or_else(|| env::temp_dir().join("geohub-ingest")),
            export_tmp: var("GEOHUB_EXPORT_TMP").map(PathBuf::from).unwrap_or_else(|| env::temp_dir().join("geohub-export")),
            ingest_bin: var("GEOHUB_INGEST_BIN").map(PathBuf::from).unwrap_or_else(default_ingest_bin),
            ingest_memory_mb: var("GEOHUB_INGEST_MEMORY_MB").and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(1024),
            oidc,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::env_label;

    #[test]
    fn only_production_goes_without_a_label() {
        assert_eq!(env_label(None, true), None);
        assert_eq!(env_label(None, false).as_deref(), Some("DEV"));
        assert_eq!(env_label(Some("STAGING".into()), true).as_deref(), Some("STAGING"));
        assert_eq!(env_label(Some("a very long environment".into()), false).as_deref(), Some("a very long envi"));
    }
}
