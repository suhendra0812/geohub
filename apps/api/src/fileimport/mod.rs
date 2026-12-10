//! File import: uploaded vector files are unpacked into a per-upload work directory and read by
//! the `geohub-ingest` child process, which keeps format parsing out of the API process.

pub mod runner;
pub mod unpack;

use std::path::PathBuf;

use uuid::Uuid;

use crate::config::Config;
use crate::error::{AppError, Result};

/// A work directory `<ingest_tmp>/<id>`, removed with everything in it when dropped.
#[derive(Debug)]
pub struct Workdir {
    pub dir: PathBuf,
}

impl Workdir {
    /// Creates `<ingest_tmp>/<id>`. A leftover directory of the same id is reused.
    pub fn new(cfg: &Config, id: Uuid) -> Result<Workdir> {
        let dir = cfg.ingest_tmp.join(id.to_string());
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
        let mut cfg = Config::from_env().expect("config");
        cfg.ingest_tmp = std::env::temp_dir().join(format!("geohub-ingest-test-{}", Uuid::new_v4().simple()));
        cfg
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
