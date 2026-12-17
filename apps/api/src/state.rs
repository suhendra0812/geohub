use std::{sync::Arc, time::Duration};

use sqlx::PgPool;

use crate::{config::Config, ratelimit::RateLimiter, secrets::SecretBox, storage::Storage};

pub type AppState = Arc<Inner>;

pub struct Inner {
    pub db: PgPool,
    pub config: Config,
    pub storage: Option<Storage>,
    pub http: reqwest::Client,
    pub login_limiter: RateLimiter,
    pub ogc_limiter: RateLimiter,
    /// Read-only OGC API - Features requests, per user (or IP when anonymous).
    pub ogc_api_limiter: RateLimiter,
    /// Data source test/browse/preview calls per user.
    pub datasource_limiter: RateLimiter,
    pub started_at: std::time::Instant,
    /// `None` when data sources are disabled (production without a secrets key).
    pub secrets: Option<SecretBox>,
    /// Wakes the import scheduler when a run is queued.
    pub import_notify: tokio::sync::Notify,
    /// Running file import jobs (`geohub-ingest` children), apart from data source imports.
    pub ingest_permits: Arc<tokio::sync::Semaphore>,
    /// The identity provider's endpoints and keys (single sign-on).
    pub oidc_cache: crate::oidc::Cache,
}

impl Inner {
    pub fn new(db: PgPool, config: Config) -> Result<Self, String> {
        let storage = config.storage.clone().map(Storage::new).transpose()?;
        let secrets = crate::secrets::key_from_config(&config)?.map(SecretBox::new);
        let ingest_permits = Arc::new(tokio::sync::Semaphore::new(config.import_concurrency));
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("geohub/", env!("CARGO_PKG_VERSION")))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            db,
            config,
            storage,
            http,
            login_limiter: RateLimiter::new(10, Duration::from_secs(60)),
            ogc_limiter: RateLimiter::new(120, Duration::from_secs(60)),
            ogc_api_limiter: RateLimiter::new(600, Duration::from_secs(60)),
            datasource_limiter: RateLimiter::new(20, Duration::from_secs(60)),
            started_at: std::time::Instant::now(),
            secrets,
            import_notify: tokio::sync::Notify::new(),
            ingest_permits,
            oidc_cache: Default::default(),
        })
    }
}
