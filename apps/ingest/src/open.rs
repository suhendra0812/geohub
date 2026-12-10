//! Finding the layers of an uploaded file, and reading one of them with terrio.

use crate::model::UserError;
use std::path::Path;
use terrio::{Layer, VectorOpenOptions};

/// One layer of an uploaded file, not read yet.
#[derive(Debug, Clone)]
pub struct LayerHandle {
    /// The layer name shown to the user (a Shapefile's stem, a GeoPackage table, a sheet...).
    pub name: String,
    /// Whether geometry comes from columns (CSV, XLSX) rather than the format itself.
    pub tabular: bool,
    /// The path terrio opens.
    source: String,
    /// The layer to select in `source`, for formats holding several.
    layer: Option<String>,
}

impl LayerHandle {
    /// Reads the layer into memory with `options` (its layer selection is set here).
    pub fn read(&self, options: &VectorOpenOptions) -> Result<Layer, UserError> {
        let options = VectorOpenOptions { layers: self.layer.iter().cloned().collect(), ..options.clone() };
        let mut ds = terrio::open_vector(&self.source, &options).map_err(|e| unreadable(&self.source, &self.name, &e))?;
        match ds.layers.len() {
            0 => Err(UserError::new(format!("Lapisan '{}' tidak ditemukan.", self.name), format!("Layer '{}' was not found.", self.name))),
            _ => Ok(ds.layers.swap_remove(0)),
        }
    }
}

/// The layers of an uploaded file, or of a directory holding an unpacked zip (every `*.shp`
/// inside it, at any depth).
pub fn open_layers(path: &Path) -> Result<Vec<LayerHandle>, UserError> {
    if path.is_dir() {
        return directory_layers(path);
    }
    if !path.is_file() {
        return Err(UserError::new("Berkas tidak ditemukan.", "The file was not found."));
    }
    let source = path.to_string_lossy().into_owned();
    match extension(&source).as_str() {
        "zip" => zip_layers(&source),
        "csv" => Ok(vec![LayerHandle { name: stem(&source), tabular: true, source, layer: None }]),
        "xlsx" => named_layers(source, true),
        "gpkg" | "kml" | "kmz" | "dxf" | "geojson" | "json" => named_layers(source, false),
        _ => Err(unsupported()),
    }
}

/// One handle per layer terrio lists in `source`.
fn named_layers(source: String, tabular: bool) -> Result<Vec<LayerHandle>, UserError> {
    let names = terrio::list_layers(&source).map_err(|e| unreadable(&source, &stem(&source), &e))?;
    if names.is_empty() {
        return Err(no_layers());
    }
    Ok(names.into_iter().map(|n| LayerHandle { name: n.clone(), tabular, source: source.clone(), layer: Some(n) }).collect())
}

fn directory_layers(dir: &Path) -> Result<Vec<LayerHandle>, UserError> {
    let mut files = Vec::new();
    walk(dir, &mut files)
        .map_err(|e| UserError::new(format!("Folder tidak dapat dibaca: {e}"), format!("The folder could not be read: {e}")))?;
    shapefiles(files.iter().map(|p| p.to_string_lossy().into_owned()), |p| p.to_string())
}

/// Every path below `dir`, depth first.
fn walk(dir: &Path, out: &mut Vec<std::path::PathBuf>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        out.push(path.clone());
        if path.is_dir() && !path.is_symlink() {
            walk(&path, out)?;
        }
    }
    Ok(())
}

fn zip_layers(archive: &str) -> Result<Vec<LayerHandle>, UserError> {
    let root = format!("/vsizip/{{{archive}}}");
    let options = terrio::vsi::ListOptions { recursive: true, ..Default::default() };
    let entries = terrio::vsi::list(&root, &options).map_err(|e| {
        UserError::new(
            format!("Berkas zip rusak atau tidak dapat dibuka: {e}"),
            format!("The zip file is damaged or cannot be opened: {e}"),
        )
    })?;
    shapefiles(entries.into_iter().map(|e| e.name), |name| format!("{root}/{name}"))
}

/// One handle per `.shp` among `paths`, named by its stem and sorted by name. A FileGDB folder
/// is refused: terrio 0.13.1 has no FileGDB driver.
fn shapefiles(paths: impl Iterator<Item = String>, source: impl Fn(&str) -> String) -> Result<Vec<LayerHandle>, UserError> {
    let mut layers = Vec::new();
    for p in paths {
        let p = p.replace('\\', "/");
        let p = p.trim_end_matches('/');
        match extension(p).as_str() {
            "shp" => layers.push(LayerHandle { name: stem(p), tabular: false, source: source(p), layer: None }),
            "gdb" => {
                return Err(UserError::new(
                    "File Geodatabase (.gdb) belum didukung. Ekspor ke GeoPackage atau Shapefile terlebih dahulu.",
                    "File Geodatabase (.gdb) is not supported yet. Export it to GeoPackage or Shapefile first.",
                ));
            }
            _ => {}
        }
    }
    if layers.is_empty() {
        return Err(UserError::new("Zip tidak berisi Shapefile (.shp).", "The zip holds no Shapefile (.shp)."));
    }
    layers.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(layers)
}

fn extension(path: &str) -> String {
    Path::new(path).extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase()
}

fn stem(path: &str) -> String {
    Path::new(path).file_stem().and_then(|s| s.to_str()).unwrap_or("layer").to_string()
}

/// A read failure of `source`, named `name` in the message: the path is a server-side temporary one.
fn unreadable(source: &str, name: &str, e: &terrio::Error) -> UserError {
    let e = e.to_string().replace(source, name);
    UserError::new(format!("Berkas '{name}' tidak dapat dibaca: {e}"), format!("'{name}' could not be read: {e}"))
}

fn unsupported() -> UserError {
    UserError::new(
        "Format berkas tidak didukung. Gunakan zip (Shapefile), GeoPackage, KML/KMZ, CSV, XLSX, DXF atau GeoJSON.",
        "Unsupported file format. Use a zip (Shapefile), GeoPackage, KML/KMZ, CSV, XLSX, DXF or GeoJSON.",
    )
}

fn no_layers() -> UserError {
    UserError::new("Berkas tidak berisi lapisan data.", "The file holds no data layers.")
}
