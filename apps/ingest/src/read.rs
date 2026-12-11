//! `read`: the features of one layer as NDJSON, a chunk at a time, in EPSG:4326.
//!
//! Each line is `{"g": <GeoJSON geometry or null>, "p": {<properties>}}`; the last line is
//! `{"summary": ...}` (see [`Summary`]). Only features of the chosen geometry family are written,
//! in 2D, and only when every coordinate is a longitude and latitude after reprojection.

use crate::model::{geometry_json, properties_json, GeometryColumns, Skipped, Summary, UserError};
use crate::open::{guess_columns, layer_not_found, open_layers, parse_crs, tabular_options, LayerHandle, Stream};
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;
use terrio::crs::{SpatialRef, Transformer};
use terrio::{Geometry, VectorOpenOptions};

/// A geometry family: Single and Multi geometries count as one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
pub enum Family {
    Point,
    Line,
    Polygon,
}

impl Family {
    /// The family of `g`; `None` for a GeometryCollection.
    fn of(g: &Geometry) -> Option<Self> {
        match g {
            Geometry::Point(_) | Geometry::MultiPoint(_) => Some(Self::Point),
            Geometry::LineString(_) | Geometry::MultiLineString(_) => Some(Self::Line),
            Geometry::Polygon { .. } | Geometry::MultiPolygon(_) => Some(Self::Polygon),
            Geometry::GeometryCollection(_) => None,
        }
    }
}

/// What to read, as `geohub-ingest read` takes it.
#[derive(Debug)]
pub struct Request {
    pub path: PathBuf,
    pub layer: String,
    /// The source CRS, overriding the file's own (CSV and XLSX without one default to EPSG:4326).
    pub s_srs: Option<String>,
    /// The family to write; `None` writes every row without its geometry.
    pub family: Option<Family>,
    /// The geometry columns of a CSV or XLSX sheet; guessed as `inspect` guesses them when empty.
    pub columns: GeometryColumns,
    /// More rows than this is a user error.
    pub max_rows: Option<u64>,
}

/// Why a command stopped.
#[derive(Debug)]
pub enum Failure {
    /// The file or the options: exit 2.
    User(UserError),
    /// Writing stdout failed: an internal error.
    Output(std::io::Error),
}

impl From<UserError> for Failure {
    fn from(e: UserError) -> Self {
        Self::User(e)
    }
}

impl From<std::io::Error> for Failure {
    fn from(e: std::io::Error) -> Self {
        Self::Output(e)
    }
}

/// Writes the features `request` selects to `out`, then the summary line. On a user error the
/// lines already written stay written: the caller discards the output of a failed run.
pub fn read(request: &Request, out: &mut impl Write) -> Result<(), Failure> {
    let s_srs = request.s_srs.as_deref().map(parse_crs).transpose()?;
    let handles = open_layers(&request.path)?;
    let handle = handles.iter().find(|h| h.name == request.layer).ok_or_else(|| layer_not_found(&request.layer))?;
    let mut stream = open(handle, request)?;
    // The family to write and the reprojection to EPSG:4326; none with `--no-geometry`.
    let target = match request.family {
        Some(family) => Some((family, Reprojection::new(source_crs(handle, &stream, s_srs)?)?)),
        None => None,
    };

    let mut summary = Summary::default();
    while let Some(chunk) = stream.next_chunk()? {
        let names: Vec<String> = chunk.schema.fields().iter().map(|f| f.name.clone()).collect();
        for feature in chunk.features {
            summary.read += 1;
            if let Some(max) = request.max_rows.filter(|&max| summary.read > max) {
                return Err(too_many_rows(max).into());
            }
            let geometry = match &target {
                None => Value::Null,
                Some((family, to_wgs84)) => match select(feature.geometry, *family, to_wgs84, &mut summary.skipped) {
                    Some(g) => g,
                    None => continue,
                },
            };
            serde_json::to_writer(&mut *out, &json!({"g": geometry, "p": properties_json(&names, &feature.attributes)}))
                .map_err(std::io::Error::from)?;
            out.write_all(b"\n")?;
            summary.written += 1;
        }
    }
    serde_json::to_writer(&mut *out, &json!({ "summary": summary })).map_err(std::io::Error::from)?;
    out.write_all(b"\n")?;
    out.flush()?;
    Ok(())
}

fn too_many_rows(max: u64) -> UserError {
    UserError::new(format!("berkas berisi lebih dari {max} baris"), format!("the file has more than {max} rows"))
}

/// The GeoJSON of a geometry of `family` in EPSG:4326; `None`, counted in `skipped`, for one
/// that is not written.
fn select(geometry: Option<Geometry>, family: Family, to_wgs84: &Reprojection, skipped: &mut Skipped) -> Option<Value> {
    let Some(mut g) = geometry else {
        skipped.no_geometry += 1;
        return None;
    };
    match Family::of(&g) {
        None => skipped.collection += 1,
        Some(f) if f != family => skipped.other_family += 1,
        Some(_) if has_empty_part(&g) || !to_wgs84.apply(&mut g) => skipped.invalid += 1,
        Some(_) => return Some(geometry_json(&g)),
    }
    None
}

/// Whether `g` has no coordinates, or a part (a line, a ring, a polygon) without any: GeoJSON
/// writes such a geometry as `[]` or `[[]]`, which is not a valid geometry to store.
fn has_empty_part(g: &Geometry) -> bool {
    let polygon = |exterior: &terrio::vector::Ring, interiors: &[terrio::vector::Ring]| {
        exterior.0.is_empty() || interiors.iter().any(|r| r.0.is_empty())
    };
    match g {
        Geometry::Point(_) => false,
        Geometry::LineString(cs) | Geometry::MultiPoint(cs) => cs.is_empty(),
        Geometry::Polygon { exterior, interiors } => polygon(exterior, interiors),
        Geometry::MultiLineString(ls) => ls.is_empty() || ls.iter().any(|l| l.is_empty()),
        Geometry::MultiPolygon(ps) => ps.is_empty() || ps.iter().any(|(e, h)| polygon(e, h)),
        Geometry::GeometryCollection(gs) => gs.iter().all(has_empty_part),
    }
}

/// Opens the layer; a CSV or XLSX sheet with its geometry in the requested (or guessed) columns.
fn open<'a>(handle: &'a LayerHandle, request: &Request) -> Result<Stream<'a>, UserError> {
    if !handle.tabular {
        if request.columns != GeometryColumns::default() {
            return Err(UserError::new(
                "Kolom geometri (--x/--y/--wkt) hanya untuk CSV atau XLSX; lapisan ini sudah memiliki geometri.",
                "Geometry columns (--x/--y/--wkt) are only for CSV or XLSX; this layer has its own geometry.",
            ));
        }
        return handle.stream(&VectorOpenOptions::default());
    }
    let header = handle.stream(&tabular_options(&GeometryColumns::default()))?;
    if request.family.is_none() {
        return Ok(header);
    }
    let names: Vec<&str> = header.layer().schema.fields().iter().map(|f| f.name.as_str()).collect();
    let columns = if request.columns == GeometryColumns::default() {
        guess_columns(&names)
    } else {
        // The header's own spelling of each column, matched as terrio matches it (without case).
        let column = |c: &Option<String>| c.as_deref().map(|c| find_column(&names, c)).transpose();
        let c = &request.columns;
        GeometryColumns { x: column(&c.x)?, y: column(&c.y)?, wkt: column(&c.wkt)? }
    };
    drop(header);
    handle.stream(&tabular_options(&columns))
}

fn find_column(names: &[&str], column: &str) -> Result<String, UserError> {
    let found = names.iter().find(|n| n.eq_ignore_ascii_case(column)).map(|n| n.to_string());
    found.ok_or_else(|| UserError::new(format!("Kolom '{column}' tidak ditemukan."), format!("Column '{column}' was not found.")))
}

/// The CRS of the layer's coordinates: `--s-srs`, else the one the layer declares (an EWKT
/// `SRID=` prefix in a CSV), else EPSG:4326 for a CSV or XLSX sheet.
fn source_crs(handle: &LayerHandle, stream: &Stream, s_srs: Option<SpatialRef>) -> Result<SpatialRef, UserError> {
    if let Some(s) = s_srs {
        return Ok(s);
    }
    let declared = SpatialRef::from_layer(stream.layer());
    match declared.is_unknown() {
        false => Ok(declared),
        true if handle.tabular => Ok(wgs84()),
        true => Err(UserError::new("CRS tidak diketahui; pilih CRS", "unknown CRS; choose one")),
    }
}

pub fn wgs84() -> SpatialRef {
    SpatialRef::from_epsg(4326).expect("EPSG:4326 is in terrio's registry")
}

/// Coordinates to EPSG:4326, checked to be a longitude and latitude.
struct Reprojection(Option<Transformer>);

impl Reprojection {
    fn new(source: SpatialRef) -> Result<Self, UserError> {
        let wgs84 = wgs84();
        if source.same_as(&wgs84) {
            return Ok(Self(None));
        }
        Transformer::new(&source, &wgs84).map(|t| Self(Some(t))).map_err(|e| {
            UserError::new(
                format!("Koordinat tidak dapat diproyeksikan ulang ke WGS 84: {e}"),
                format!("Coordinates could not be reprojected to WGS 84: {e}"),
            )
        })
    }

    /// Reprojects `g`: `false` when a coordinate fails, or lands outside ±180 / ±90.
    fn apply(&self, g: &mut Geometry) -> bool {
        let mut valid = true;
        let result = terrio::vector::map_coords(g, &mut |c| {
            if let Some(t) = &self.0 {
                (c.x, c.y) = t.transform(c.x, c.y)?;
            }
            valid &= (-180.0..=180.0).contains(&c.x) && (-90.0..=90.0).contains(&c.y);
            Ok(())
        });
        valid && result.is_ok()
    }
}
