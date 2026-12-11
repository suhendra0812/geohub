//! S3-compatible object storage (MinIO, RustFS, Garage, Cloudflare R2, AWS S3…).
//!
//! Bytes never flow through the API: clients upload/download directly with
//! short-lived presigned URLs, and the API only authorises, signs and verifies.

use std::time::Duration;

use rusty_s3::{actions::S3Action, Bucket, Credentials, UrlStyle};

use crate::config::StorageConfig;
use crate::error::{AppError, Result};

pub const UPLOAD_URL_TTL: Duration = Duration::from_secs(15 * 60);
pub const DOWNLOAD_URL_TTL: Duration = Duration::from_secs(5 * 60);

pub struct Storage {
    internal: Bucket,
    public: Bucket,
    creds: Credentials,
}

impl Storage {
    pub fn new(cfg: StorageConfig) -> Result<Self, String> {
        let style = if cfg.path_style { UrlStyle::Path } else { UrlStyle::VirtualHost };
        let internal = Bucket::new(cfg.endpoint, style, cfg.bucket.clone(), cfg.region.clone()).map_err(|e| e.to_string())?;
        let public = Bucket::new(cfg.public_endpoint, style, cfg.bucket, cfg.region).map_err(|e| e.to_string())?;
        Ok(Self { internal, public, creds: Credentials::new(cfg.access_key, cfg.secret_key) })
    }

    /// Presigned PUT the browser uses. `Content-Type` is part of the signature,
    /// so the client must send exactly the type it declared.
    pub fn presign_put(&self, key: &str, content_type: &str) -> String {
        let mut action = self.public.put_object(Some(&self.creds), key);
        action.headers_mut().insert("content-type", content_type.to_string());
        action.sign(UPLOAD_URL_TTL).to_string()
    }

    pub fn presign_get(&self, key: &str, download_name: Option<&str>) -> String {
        let mut action = self.public.get_object(Some(&self.creds), key);
        if let Some(name) = download_name {
            let safe: String = name.chars().filter(|c| !c.is_control() && *c != '"' && *c != '\\').collect();
            action.query_mut().insert("response-content-disposition", format!("attachment; filename=\"{safe}\""));
        }
        action.sign(DOWNLOAD_URL_TTL).to_string()
    }

    /// Presigned GET on the internal endpoint, for the API itself to read an object (file
    /// import); `presign_get` signs for browsers on the public endpoint.
    pub fn presign_get_internal(&self, key: &str) -> String {
        self.internal.get_object(Some(&self.creds), key).sign(DOWNLOAD_URL_TTL).to_string()
    }

    /// Size of an uploaded object, or `None` if it does not exist.
    pub async fn head(&self, http: &reqwest::Client, key: &str) -> Result<Option<u64>> {
        let url = self.internal.head_object(Some(&self.creds), key).sign(Duration::from_secs(60));
        let res = http.head(url.as_str()).send().await.map_err(|e| AppError::BadGateway(format!("storage: {e}")))?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !res.status().is_success() {
            return Err(AppError::BadGateway(format!("storage HEAD {}", res.status())));
        }
        Ok(res.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()))
    }

    /// Uploads a local file, streamed, from the API itself (file export).
    pub async fn put_file(&self, http: &reqwest::Client, key: &str, path: &std::path::Path, content_type: &str) -> Result<u64> {
        let file = tokio::fs::File::open(path).await.map_err(|e| AppError::internal(format!("open {}: {e}", path.display())))?;
        let size = file.metadata().await.map_err(AppError::internal)?.len();
        let url = self.internal.put_object(Some(&self.creds), key).sign(UPLOAD_URL_TTL);
        let body = reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(file));
        let res = http
            .put(url.as_str())
            .header("content-type", content_type)
            .header("content-length", size)
            .body(body)
            .send()
            .await
            .map_err(|e| AppError::BadGateway(format!("storage: {e}")))?;
        if !res.status().is_success() {
            return Err(AppError::BadGateway(format!("storage PUT {}", res.status())));
        }
        Ok(size)
    }

    pub async fn delete(&self, http: &reqwest::Client, key: &str) -> Result<()> {
        let url = self.internal.delete_object(Some(&self.creds), key).sign(Duration::from_secs(60));
        let res = http.delete(url.as_str()).send().await.map_err(|e| AppError::BadGateway(format!("storage: {e}")))?;
        if res.status().is_success() || res.status() == reqwest::StatusCode::NOT_FOUND {
            Ok(())
        } else {
            Err(AppError::BadGateway(format!("storage DELETE {}", res.status())))
        }
    }

    /// Ensure the bucket exists (idempotent, best effort at startup).
    pub async fn ensure_bucket(&self, http: &reqwest::Client) {
        let head = self.internal.head_bucket(Some(&self.creds)).sign(Duration::from_secs(60));
        match http.head(head.as_str()).send().await {
            Ok(r) if r.status().is_success() => {}
            Ok(_) => {
                let create = self.internal.create_bucket(&self.creds).sign(Duration::from_secs(60));
                match http.put(create.as_str()).send().await {
                    Ok(r) if r.status().is_success() => tracing::info!(bucket = self.internal.name(), "created storage bucket"),
                    Ok(r) => tracing::warn!(status = %r.status(), "could not create storage bucket"),
                    Err(e) => tracing::warn!(error = %e, "could not create storage bucket"),
                }
            }
            Err(e) => tracing::warn!(error = %e, "object storage unreachable"),
        }
    }
}

/// Allowed upload content types → canonical file extension.
pub fn allowed_content_type(ct: &str) -> Option<&'static str> {
    Some(match ct {
        "application/geo+json" | "application/json" => "geojson",
        "application/zip" | "application/x-zip-compressed" => "zip",
        "application/geopackage+sqlite3" => "gpkg",
        "application/vnd.google-earth.kml+xml" => "kml",
        "text/csv" => "csv",
        "application/pdf" => "pdf",
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/tiff" | "image/tiff; application=geotiff" => "tif",
        "audio/mpeg" => "mp3",
        "audio/webm" => "weba",
        "video/mp4" => "mp4",
        "application/vnd.pmtiles" | "application/octet-stream" => "bin",
        _ => return None,
    })
}
