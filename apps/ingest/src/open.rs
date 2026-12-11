//! Finding the layers of an uploaded file, and reading one of them with terrio as a stream of
//! chunks.

use crate::model::{GeometryColumns, UserError};
use std::collections::HashSet;
use std::path::Path;
use terrio::crs::SpatialRef;
use terrio::stream::FeatureReader;
use terrio::{FieldValue, Layer, VectorOpenOptions};

/// The most features a stream holds in memory at a time.
pub const CHUNK: usize = 1000;

/// Column names that hold X, Y and WKT geometry, case-insensitive: terrio's CSV defaults, so a
/// CSV read without options guesses the same columns.
const X_NAMES: &[&str] = &["x", "lon", "lng", "long", "longitude", "easting", "xcoord", "x_coord", "point_x"];
const Y_NAMES: &[&str] = &["y", "lat", "latitude", "northing", "ycoord", "y_coord", "point_y"];
const WKT_NAMES: &[&str] = &["wkt", "geometry", "geom", "the_geom"];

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
    /// A Shapefile without a `.cpg`: its text is recoded (see [`recode`]).
    dbf_without_cpg: bool,
}

impl LayerHandle {
    /// Opens the layer as a stream of chunks of [`CHUNK`] features. terrio streams GeoPackage,
    /// Shapefile (in a folder), GeoJSON (`.geojson`) and CSV files; it reads the other formats
    /// (KML, KMZ, DXF, XLSX, `.json`, Shapefiles inside a zip) whole first.
    pub fn stream(&self, options: &VectorOpenOptions) -> Result<Stream<'_>, UserError> {
        let mut readers = terrio::stream::open_layers(&self.source, &self.options(options), CHUNK).map_err(|e| self.unreadable(&e))?;
        if readers.is_empty() {
            return Err(layer_not_found(&self.name));
        }
        Ok(Stream { handle: self, reader: readers.swap_remove(0) })
    }

    fn options(&self, options: &VectorOpenOptions) -> VectorOpenOptions {
        VectorOpenOptions { layers: self.layer.iter().cloned().collect(), ..options.clone() }
    }

    fn unreadable(&self, e: &terrio::Error) -> UserError {
        unreadable(&self.source, &self.name, e)
    }

    fn recode_text(&self, layer: &mut Layer) {
        if !self.dbf_without_cpg {
            return;
        }
        for value in layer.features.iter_mut().flat_map(|f| f.attributes.iter_mut()) {
            if let FieldValue::Text(s) = value {
                if let Some(text) = recode(s) {
                    *s = text;
                }
            }
        }
    }
}

/// A layer read a chunk at a time.
pub struct Stream<'a> {
    handle: &'a LayerHandle,
    reader: FeatureReader,
}

impl Stream<'_> {
    /// The layer without its features: its fields and CRS.
    pub fn layer(&self) -> &Layer {
        self.reader.layer()
    }

    /// The next chunk of at most [`CHUNK`] features; `None` at the end.
    pub fn next_chunk(&mut self) -> Result<Option<Layer>, UserError> {
        let mut chunk = self.reader.read_chunk(CHUNK).map_err(|e| self.handle.unreadable(&e))?;
        if let Some(chunk) = &mut chunk {
            self.handle.recode_text(chunk);
        }
        Ok(chunk)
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
        "csv" => Ok(vec![LayerHandle { name: stem(&source), tabular: true, source, layer: None, dbf_without_cpg: false }]),
        "xlsx" => named_layers(source, true),
        "gpkg" | "kml" | "kmz" | "dxf" | "geojson" | "json" => named_layers(source, false),
        _ => Err(unsupported()),
    }
}

/// The open options of a CSV or XLSX sheet whose geometry is in `columns`; with no columns, a CSV
/// gets terrio's guess and an XLSX sheet no geometry.
pub fn tabular_options(columns: &GeometryColumns) -> VectorOpenOptions {
    let mut options = VectorOpenOptions::default();
    // A first row of column names is the norm for uploads; GDAL's AUTO takes an all-text sheet
    // (coordinates typed as text) for one without, naming its fields Field1, Field2...
    options.xlsx.headers = terrio::XlsxHeaders::Force;
    options.xlsx.keep_geom_columns = true;
    let list = |c: &Option<String>| c.iter().cloned().collect::<Vec<_>>();
    options.csv.x_possible_names = list(&columns.x);
    options.csv.y_possible_names = list(&columns.y);
    options.csv.geom_possible_names = list(&columns.wkt);
    options.xlsx.x_possible_names = list(&columns.x);
    options.xlsx.y_possible_names = list(&columns.y);
    options.xlsx.geom_possible_names = list(&columns.wkt);
    options
}

/// The geometry columns among `names`: a WKT column first, else an X and a Y column.
pub fn guess_columns(names: &[&str]) -> GeometryColumns {
    let find =
        |candidates: &[&str]| candidates.iter().find_map(|c| names.iter().find(|n| n.eq_ignore_ascii_case(c))).map(|n| n.to_string());
    if let Some(wkt) = find(WKT_NAMES) {
        return GeometryColumns { wkt: Some(wkt), ..Default::default() };
    }
    match (find(X_NAMES), find(Y_NAMES)) {
        (Some(x), Some(y)) => GeometryColumns { x: Some(x), y: Some(y), wkt: None },
        _ => GeometryColumns::default(),
    }
}

/// A CRS given by the user (`EPSG:32748`, WKT...). Never opens files.
pub fn parse_crs(s: &str) -> Result<SpatialRef, UserError> {
    match SpatialRef::parse_literal(s) {
        Ok(srs) if !srs.is_unknown() => Ok(srs),
        _ => Err(UserError::new(format!("Sistem koordinat '{s}' tidak dikenal."), format!("Unknown coordinate reference system '{s}'."))),
    }
}

pub fn layer_not_found(name: &str) -> UserError {
    UserError::new(format!("Lapisan '{name}' tidak ditemukan."), format!("Layer '{name}' was not found."))
}

/// One handle per layer terrio lists in `source`.
fn named_layers(source: String, tabular: bool) -> Result<Vec<LayerHandle>, UserError> {
    let names = layer_names(&source).map_err(|e| unreadable(&source, &stem(&source), &e))?;
    if names.is_empty() {
        return Err(no_layers());
    }
    Ok(names
        .into_iter()
        .map(|n| LayerHandle { name: n.clone(), tabular, source: source.clone(), layer: Some(n), dbf_without_cpg: false })
        .collect())
}

/// The layer names of `source`. `terrio::list_layers` parses a GeoJSON document whole (about
/// 16 bytes of memory per byte of file), so a GeoJSON layer is named by opening it as a stream,
/// which scans the file in bounded memory.
fn layer_names(source: &str) -> terrio::Result<Vec<String>> {
    if extension(source) == "geojson" {
        let readers = terrio::stream::open_layers(source, &VectorOpenOptions::default(), 1)?;
        return Ok(readers.iter().map(|r| r.layer().name.clone()).collect());
    }
    terrio::list_layers(source)
}

fn directory_layers(dir: &Path) -> Result<Vec<LayerHandle>, UserError> {
    let mut files = Vec::new();
    walk(dir, &mut files)
        .map_err(|e| UserError::new(format!("Folder tidak dapat dibaca: {e}"), format!("The folder could not be read: {e}")))?;
    let relative = files.iter().filter_map(|p| p.strip_prefix(dir).ok()).map(|p| p.to_string_lossy().into_owned());
    shapefiles(relative, |p| dir.join(p).to_string_lossy().into_owned())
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
        // The archive is a server-side temporary path: only its file name reaches the user.
        let name = Path::new(archive).file_name().map_or_else(|| "zip".into(), |n| n.to_string_lossy());
        let e = e.to_string().replace(&root, &name).replace(archive, &name);
        UserError::new(
            format!("Berkas zip rusak atau tidak dapat dibuka: {e}"),
            format!("The zip file is damaged or cannot be opened: {e}"),
        )
    })?;
    shapefiles(entries.into_iter().map(|e| e.name), |name| format!("{root}/{name}"))
}

/// One handle per `.shp` among `paths` (relative to the zip or folder; `source` makes the path
/// terrio opens), sorted by name. A layer is named by its stem, or by its relative path without
/// the extension (`kota/jalan`) when another Shapefile has the same stem. A FileGDB folder is
/// refused: terrio 0.13.1 has no FileGDB driver.
fn shapefiles(paths: impl Iterator<Item = String>, source: impl Fn(&str) -> String) -> Result<Vec<LayerHandle>, UserError> {
    let paths: Vec<String> = paths.map(|p| p.replace('\\', "/").trim_end_matches('/').to_string()).collect();
    // A zip may list a folder's files without an entry for the folder itself.
    if paths.iter().any(|p| p.split('/').any(|part| extension(part) == "gdb")) {
        return Err(UserError::new(
            "File Geodatabase (.gdb) belum didukung. Ekspor ke GeoPackage atau Shapefile terlebih dahulu.",
            "File Geodatabase (.gdb) is not supported yet. Export it to GeoPackage or Shapefile first.",
        ));
    }
    let lowercase: HashSet<String> = paths.iter().map(|p| p.to_ascii_lowercase()).collect();
    let shps: Vec<&String> = paths.iter().filter(|p| extension(p) == "shp").collect();
    if shps.is_empty() {
        return Err(UserError::new("Zip tidak berisi Shapefile (.shp).", "The zip holds no Shapefile (.shp)."));
    }
    let mut layers: Vec<LayerHandle> = shps
        .iter()
        .map(|p| {
            let base = &p[..p.len() - ".shp".len()];
            let unique = shps.iter().filter(|q| stem(q) == stem(p)).count() == 1;
            LayerHandle {
                name: if unique { stem(p) } else { base.to_string() },
                tabular: false,
                source: source(p),
                layer: None,
                dbf_without_cpg: !lowercase.contains(&format!("{}.cpg", base.to_ascii_lowercase())),
            }
        })
        .collect();
    layers.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(layers)
}

/// The text of a DBF without a `.cpg` (and without a language driver id), which terrio hands
/// out a byte per character (Latin-1), decoded as UTF-8 when its bytes are UTF-8, else as
/// Windows-1252 (Latin-1 with printable characters at 0x80 to 0x9F). `None` when unchanged.
fn recode(s: &str) -> Option<String> {
    if s.is_ascii() || s.chars().any(|c| u32::from(c) > 0xFF) {
        return None;
    }
    let bytes: Vec<u8> = s.chars().map(|c| u32::from(c) as u8).collect();
    match String::from_utf8(bytes) {
        Ok(text) => Some(text),
        Err(e) => Some(e.into_bytes().into_iter().map(windows_1252).collect()),
    }
}

/// The Windows-1252 character of a byte; its five undefined bytes stay Latin-1 control codes.
fn windows_1252(b: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}', '\u{90}', '‘', '’', '“', '”', '•',
        '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ',
    ];
    if (0x80..0xA0).contains(&b) {
        HIGH[usize::from(b - 0x80)]
    } else {
        char::from(b)
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guess_prefers_wkt_then_xy() {
        assert_eq!(guess_columns(&["nama", "WKT", "lon", "lat"]).wkt.as_deref(), Some("WKT"));
        let xy = guess_columns(&["nama", "Longitude", "Latitude"]);
        assert_eq!((xy.x.as_deref(), xy.y.as_deref()), (Some("Longitude"), Some("Latitude")));
        assert_eq!(guess_columns(&["nama", "lon"]), GeometryColumns::default());
    }

    #[test]
    fn gdb_folder_without_its_own_entry_is_refused() {
        let paths = ["data/parcels.gdb/a00000001.gdbtable", "data/parcels.gdb/gdb"].map(String::from);
        let e = shapefiles(paths.into_iter(), str::to_string).unwrap_err();
        assert!(e.en.contains(".gdb"), "{e:?}");
    }

    #[test]
    fn text_without_cpg_is_utf8_or_windows_1252() {
        let latin1 = |bytes: &[u8]| bytes.iter().map(|&b| char::from(b)).collect::<String>();
        assert_eq!(recode(&latin1(b"Kebon Jeruk \x96 \xe9")).as_deref(), Some("Kebon Jeruk – é"));
        assert_eq!(recode(&latin1("Jalan – é".as_bytes())).as_deref(), Some("Jalan – é"));
        assert_eq!(recode("Jalan"), None);
        assert_eq!(recode("Jalan – é"), None);
    }
}
