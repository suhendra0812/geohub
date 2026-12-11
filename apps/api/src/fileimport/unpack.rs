//! Safe extraction of an uploaded zip archive.

use std::fs::File;
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};

use crate::error::AppError;

/// Limits on what an archive may unpack to.
#[derive(Clone, Copy, Debug)]
struct Limits {
    max_entries: usize,
    max_total_bytes: u64,
}

impl Limits {
    /// At most 10000 entries and 2 GiB unpacked.
    const DEFAULT: Limits = Limits { max_entries: 10_000, max_total_bytes: 2 << 30 };
}

/// Extracts `archive` into the directory `into`, creating it if needed.
///
/// Absolute paths, `..` components, symlink entries, more than 10000 entries and more than
/// 2 GiB unpacked are refused with `AppError::BadRequest` naming the rule. Sizes are counted
/// while extracting, so a lying header cannot get past the limit. On error, `into` may hold a
/// partial tree; the caller removes it (see [`super::Workdir`]).
pub fn unpack(archive: &Path, into: &Path) -> Result<(), AppError> {
    unpack_with(archive, into, Limits::DEFAULT)
}

fn unpack_with(archive: &Path, into: &Path, limits: Limits) -> Result<(), AppError> {
    let file = File::open(archive).map_err(|e| AppError::internal(format!("open {}: {e}", archive.display())))?;
    let mut zip = zip::ZipArchive::new(BufReader::new(file)).map_err(unreadable)?;
    if zip.len() > limits.max_entries {
        return Err(AppError::bad(format!("arsip zip berisi lebih dari {} entri", limits.max_entries)));
    }
    create_dir(into)?;
    let mut total = 0u64;
    let mut buf = vec![0u8; 64 * 1024];
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(unreadable)?;
        let name = entry.name().map_err(unreadable)?.into_owned();
        let rel = relative_path(&name)?;
        if entry.is_symlink() {
            return Err(AppError::bad(format!("arsip zip berisi symlink, yang tidak diizinkan: {name}")));
        }
        if rel.as_os_str().is_empty() {
            continue;
        }
        let dest = into.join(&rel);
        if entry.is_dir() {
            create_dir(&dest)?;
            continue;
        }
        if let Some(parent) = dest.parent() {
            create_dir(parent)?;
        }
        let mut out = File::create(&dest).map_err(|e| AppError::internal(format!("create {}: {e}", dest.display())))?;
        // Count what the decompressor really yields; the sizes in the headers are not trusted.
        loop {
            let n = entry.read(&mut buf).map_err(|e| {
                tracing::debug!("zip entry {name}: {e}");
                AppError::bad("arsip zip rusak atau tidak dapat dibaca")
            })?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > limits.max_total_bytes {
                return Err(AppError::bad(format!("isi arsip zip melebihi {}", size_label(limits.max_total_bytes))));
            }
            out.write_all(&buf[..n]).map_err(|e| AppError::internal(format!("write {}: {e}", dest.display())))?;
        }
    }
    Ok(())
}

/// The entry's path relative to the target directory. Absolute paths, drive prefixes and `..`
/// are refused; `\` counts as a separator, so Windows-made archives cannot sneak past.
fn relative_path(name: &str) -> Result<PathBuf, AppError> {
    let normalized = name.replace('\\', "/");
    let drive = normalized.as_bytes().get(1) == Some(&b':');
    if normalized.starts_with('/') || drive {
        return Err(AppError::bad(format!("arsip zip berisi jalur absolut, yang tidak diizinkan: {name}")));
    }
    if normalized.contains([':', '\0']) {
        return Err(AppError::bad(format!("arsip zip berisi nama berkas yang tidak valid: {name}")));
    }
    let mut rel = PathBuf::new();
    for part in normalized.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err(AppError::bad(format!("arsip zip berisi jalur dengan '..', yang tidak diizinkan: {name}"))),
            part => rel.push(part),
        }
    }
    Ok(rel)
}

fn unreadable(e: zip::result::ZipError) -> AppError {
    tracing::debug!("zip: {e}");
    AppError::bad("arsip zip rusak atau tidak dapat dibaca")
}

fn create_dir(dir: &Path) -> Result<(), AppError> {
    std::fs::create_dir_all(dir).map_err(|e| AppError::internal(format!("create {}: {e}", dir.display())))
}

/// `2 GiB` for whole gibibytes, otherwise the byte count.
fn size_label(bytes: u64) -> String {
    const GIB: u64 = 1 << 30;
    if bytes.is_multiple_of(GIB) {
        format!("{} GiB", bytes / GIB)
    } else {
        format!("{bytes} byte")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::path::PathBuf;
    use zip::write::SimpleFileOptions;

    /// A fresh directory holding `archive.zip`, built from `(name, contents)` entries.
    fn archive(entries: &[(&str, &[u8])]) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("geohub-unpack-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&base).unwrap();
        let path = base.join("archive.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        for (name, data) in entries {
            if name.ends_with('/') {
                zip.add_directory(*name, SimpleFileOptions::default()).unwrap();
            } else {
                zip.start_file(*name, SimpleFileOptions::default()).unwrap();
                zip.write_all(data).unwrap();
            }
        }
        zip.finish().unwrap();
        (base, path)
    }

    fn bad_request(result: Result<(), AppError>) -> String {
        match result {
            Err(AppError::BadRequest(msg)) => msg,
            other => panic!("expected BadRequest, got {other:?}"),
        }
    }

    #[test]
    fn extracts_normal_tree() {
        let (base, zip) = archive(&[("roads/", b""), ("roads/roads.shp", b"shp"), ("roads/roads.dbf", b"dbf"), ("readme.txt", b"hi")]);
        let into = base.join("out");
        unpack(&zip, &into).unwrap();
        assert_eq!(std::fs::read(into.join("roads/roads.shp")).unwrap(), b"shp");
        assert_eq!(std::fs::read(into.join("roads/roads.dbf")).unwrap(), b"dbf");
        assert_eq!(std::fs::read(into.join("readme.txt")).unwrap(), b"hi");
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn rejects_parent_dir_entry() {
        for name in ["../evil.txt", "a/../../evil.txt", "..\\evil.txt"] {
            let (base, zip) = archive(&[("ok.txt", b"ok"), (name, b"evil")]);
            let into = base.join("out");
            let msg = bad_request(unpack(&zip, &into));
            assert!(msg.contains(".."), "{name}: {msg}");
            assert!(!base.join("evil.txt").exists(), "{name} escaped");
            std::fs::remove_dir_all(base).unwrap();
        }
    }

    #[test]
    fn rejects_absolute_entry() {
        for name in ["/abs.txt", "C:/abs.txt", "\\abs.txt"] {
            let (base, zip) = archive(&[(name, b"abs")]);
            let msg = bad_request(unpack(&zip, &base.join("out")));
            assert!(msg.contains("absolut"), "{name}: {msg}");
            std::fs::remove_dir_all(base).unwrap();
        }
    }

    #[test]
    fn rejects_symlink_entry() {
        let (base, path) = archive(&[]);
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        zip.add_symlink("link", "/etc/passwd", SimpleFileOptions::default()).unwrap();
        zip.finish().unwrap();
        let msg = bad_request(unpack(&path, &base.join("out")));
        assert!(msg.contains("symlink"), "{msg}");
        assert!(!base.join("out/link").exists());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn rejects_too_many_entries() {
        let (base, zip) = archive(&[("a.txt", b"a"), ("b.txt", b"b"), ("c.txt", b"c")]);
        let limits = Limits { max_entries: 2, ..Limits::DEFAULT };
        let msg = bad_request(unpack_with(&zip, &base.join("out"), limits));
        assert!(msg.contains("2 entri"), "{msg}");
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn rejects_oversized_total() {
        let (base, zip) = archive(&[("big.bin", &[7u8; 2048])]);
        let limits = Limits { max_total_bytes: 1024, ..Limits::DEFAULT };
        let msg = bad_request(unpack_with(&zip, &base.join("out"), limits));
        assert!(msg.contains("1024 byte"), "{msg}");
        let written = std::fs::metadata(base.join("out/big.bin")).map(|m| m.len()).unwrap_or(0);
        assert!(written <= 1024, "wrote {written} bytes past the limit");
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn rejects_a_file_that_is_not_a_zip() {
        let base = std::env::temp_dir().join(format!("geohub-unpack-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("x.zip"), b"not a zip").unwrap();
        bad_request(unpack(&base.join("x.zip"), &base.join("out")));
        std::fs::remove_dir_all(base).unwrap();
    }
}
