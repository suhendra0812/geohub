//! File import: uploaded vector files are unpacked into a per-upload work directory and read by
//! the `geohub-ingest` child process, which keeps format parsing out of the API process.

pub mod jobs;
pub mod runner;
pub mod unpack;

use std::path::{Path, PathBuf};

use uuid::Uuid;

use crate::config::Config;
use crate::error::{AppError, Result};

/// File extensions an upload may have (compared without case). A `.zip` holds Shapefiles.
pub const EXTENSIONS: &[&str] = &["zip", "gpkg", "kml", "kmz", "csv", "xlsx", "dxf", "geojson", "json"];

/// The lower-case extension of `filename` when it is one of [`EXTENSIONS`].
pub fn allowed_extension(filename: &str) -> Option<String> {
    let (_, ext) = filename.rsplit_once('.')?;
    let ext = ext.to_ascii_lowercase();
    EXTENSIONS.contains(&ext.as_str()).then_some(ext)
}

/// `filename` reduced to ASCII letters, digits, `-` and `_` (runs of anything else become one
/// `_`), with its extension in lower case: safe as a storage key segment and a local file name.
pub fn sanitize_filename(filename: &str) -> String {
    fn clean(s: &str, max: usize) -> String {
        let mut out = String::new();
        for c in s.chars() {
            let c = if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' };
            if c == '_' && (out.is_empty() || out.ends_with('_')) {
                continue;
            }
            if out.len() == max {
                break;
            }
            out.push(c);
        }
        out.trim_end_matches('_').to_string()
    }
    let (stem, ext) = match filename.rsplit_once('.') {
        Some((stem, ext)) => (stem, clean(&ext.to_ascii_lowercase(), 10)),
        None => (filename, String::new()),
    };
    let mut stem = clean(stem, 100);
    if stem.is_empty() {
        stem = "file".into();
    }
    if ext.is_empty() {
        stem
    } else {
        format!("{stem}.{ext}")
    }
}

/// A work directory `<root>/<id>`, removed with everything in it when dropped.
#[derive(Debug)]
pub struct Workdir {
    pub dir: PathBuf,
}

impl Workdir {
    /// Creates `<ingest_tmp>/<id>`. A leftover directory of the same id is reused.
    pub fn new(cfg: &Config, id: Uuid) -> Result<Workdir> {
        Workdir::new_in(&cfg.ingest_tmp, id)
    }

    /// Creates `<root>/<id>`, and `root` if needed. A leftover directory of the same id is reused.
    pub fn new_in(root: &Path, id: Uuid) -> Result<Workdir> {
        let dir = root.join(id.to_string());
        std::fs::create_dir_all(&dir).map_err(|e| AppError::internal(format!("create {}: {e}", dir.display())))?;
        Ok(Workdir { dir })
    }
}

impl Drop for Workdir {
    fn drop(&mut self) {
        if let Err(e) = std::fs::remove_dir_all(&self.dir) {
            if e.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!(dir = %self.dir.display(), "cannot remove work directory: {e}");
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A configuration whose temp root is a fresh directory under the system temp dir.
    pub(crate) fn config() -> Config {
        std::env::set_var("APP_ENV", "development");
        let mut cfg = Config::from_env().expect("config");
        cfg.ingest_tmp = std::env::temp_dir().join(format!("geohub-ingest-test-{}", Uuid::new_v4().simple()));
        cfg
    }

    #[test]
    fn only_listed_extensions_are_allowed() {
        assert_eq!(allowed_extension("Jalan.ZIP").as_deref(), Some("zip"));
        assert_eq!(allowed_extension("a.b.geojson").as_deref(), Some("geojson"));
        assert_eq!(allowed_extension("x.exe"), None);
        assert_eq!(allowed_extension("zip"), None);
        assert_eq!(allowed_extension("data.gdb"), None);
    }

    #[test]
    fn filenames_are_sanitized_for_keys() {
        assert_eq!(sanitize_filename("Jalan Lokal – 2026.zip"), "Jalan_Lokal_2026.zip");
        assert_eq!(sanitize_filename("../../etc/passwd.CSV"), "etc_passwd.csv");
        assert_eq!(sanitize_filename("Peta Ω.kmz"), "Peta.kmz");
        assert_eq!(sanitize_filename("ΩΩ.gpkg"), "file.gpkg");
        assert_eq!(sanitize_filename(".hidden.kml"), "hidden.kml");
        assert_eq!(sanitize_filename("a b"), "a_b");
        let long = format!("{}.csv", "x".repeat(300));
        assert_eq!(sanitize_filename(&long).len(), 104);
    }

    #[test]
    fn workdir_is_removed_on_drop() {
        let cfg = config();
        let work = Workdir::new(&cfg, Uuid::new_v4()).unwrap();
        assert!(work.dir.starts_with(&cfg.ingest_tmp));
        std::fs::create_dir_all(work.dir.join("a/b")).unwrap();
        std::fs::write(work.dir.join("a/b/c.txt"), b"x").unwrap();
        let dir = work.dir.clone();
        assert!(dir.is_dir());
        drop(work);
        assert!(!dir.exists());
        let _ = std::fs::remove_dir_all(&cfg.ingest_tmp);
    }
}
