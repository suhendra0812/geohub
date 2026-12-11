//! `write`: a dataset as a file, from NDJSON on stdin.
//!
//! The first line is the schema line, `{"schema": {"fields", "geometry", "display", "profile"}}`
//! (see [`Schema`]); each following line is a feature, `{"g": <GeoJSON in EPSG:4326 or null>,
//! "p": {...}}`. On success one line goes to stdout, `{"summary": {"written", "warnings",
//! "files"}}`.
//!
//! Shapefile, GeoPackage and CSV are streamed through terrio's `FeatureWriter`, given a
//! `LayerProfile` built from the schema line's profile, so memory stays flat whatever the
//! number of features. KML, XLSX and DXF are written whole by terrio.

use crate::model::UserError;
use crate::open::parse_crs;
use crate::read::{wgs84, Failure};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use terrio::crs::Transformer;
use terrio::stream::{FeatureWriter, LayerProfile};
use terrio::vector::{open_ring, Coord, Ring};
use terrio::{Feature, FieldDef, FieldType, FieldValue, Geometry, GeometryType, Layer, VectorWriteOptions};

/// An output format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
pub enum Format {
    Shp,
    Gpkg,
    Kml,
    Csv,
    Xlsx,
    Dxf,
}

/// What to write, as `geohub-ingest write` takes it.
#[derive(Debug, clap::Args)]
pub struct WriteArgs {
    #[arg(long, value_enum)]
    pub format: Format,
    /// The file to write; a Shapefile's other files and `fields.txt` go beside it.
    #[arg(long)]
    pub out: PathBuf,
    /// The CRS of the coordinates written (EPSG:4326 by default). KML is always in EPSG:4326,
    /// and tables have no coordinates.
    #[arg(long = "t-srs")]
    pub t_srs: Option<String>,
    /// The layer's name (a GeoPackage table, a KML document).
    #[arg(long = "layer-name")]
    pub layer_name: String,
}

/// The rows an XLSX sheet holds below its header row.
const XLSX_MAX_ROWS: u64 = 1_048_575;
/// The size above which a `.shp` or `.dbf` file is refused.
const SHP_MAX_BYTES: u64 = 2 << 30;
/// The longest text a `.dbf` field holds, in bytes.
const DBF_MAX_TEXT: usize = 254;
/// Features per chunk given to the writer.
const CHUNK: usize = 4096;
/// The UTF-8 byte order mark, which tells Excel how a CSV is encoded.
const BOM: &[u8] = b"\xEF\xBB\xBF";

#[derive(Debug, Deserialize)]
struct SchemaLine {
    schema: Schema,
}

/// The dataset as the API describes it on the first line.
#[derive(Debug, Deserialize)]
struct Schema {
    fields: Vec<FieldSpec>,
    /// `None` for a table; `Geometry` for mixed families.
    geometry: Option<GeometryKind>,
    /// Values are already display labels: columns are named by their alias.
    display: bool,
    profile: Profile,
}

#[derive(Debug, Deserialize)]
struct FieldSpec {
    name: String,
    #[serde(rename = "type")]
    kind: Kind,
    alias: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Text,
    Integer,
    Decimal,
    Boolean,
    Date,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
enum GeometryKind {
    Point,
    MultiPoint,
    MultiLineString,
    MultiPolygon,
    Geometry,
}

impl GeometryKind {
    /// The one geometry type of the features; `None` for mixed families.
    fn single(self) -> Option<GeometryType> {
        match self {
            Self::Point => Some(GeometryType::Point),
            Self::MultiPoint => Some(GeometryType::MultiPoint),
            Self::MultiLineString => Some(GeometryType::MultiLineString),
            Self::MultiPolygon => Some(GeometryType::MultiPolygon),
            Self::Geometry => None,
        }
    }
}

/// What the API knows of the rows it sends: their number and each field's widths.
#[derive(Debug, Deserialize)]
struct Profile {
    count: u64,
    #[serde(default)]
    fields: HashMap<String, FieldStats>,
}

#[derive(Debug, Default, Clone, Copy, Deserialize)]
struct FieldStats {
    /// The longest value as text, in bytes.
    max_bytes: usize,
    min_int: Option<i64>,
    max_int: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct Row {
    g: Option<Value>,
    #[serde(default)]
    p: Map<String, Value>,
}

/// One column of the output.
enum Column {
    /// A field of the schema line, by index.
    Field(usize),
    /// The X coordinate of a point (CSV, XLSX).
    X,
    /// The Y coordinate of a point.
    Y,
    /// The geometry as WKT (CSV, XLSX).
    Wkt,
    /// A KML placemark's name: a field of the schema line, else the feature's number.
    Name(Option<usize>),
}

/// The last line `write` prints.
#[derive(Debug, Default, serde::Serialize)]
struct Summary {
    written: u64,
    warnings: Vec<String>,
    /// The files written, relative to the directory of `--out`.
    files: Vec<String>,
}

/// Writes the dataset on `stdin` to `args.out`, then the summary line to `stdout`.
pub fn run(args: WriteArgs, mut stdin: impl BufRead, mut stdout: impl Write) -> Result<(), Failure> {
    let mut first = String::new();
    stdin.read_line(&mut first)?;
    let SchemaLine { schema } = serde_json::from_str(&first).map_err(|e| invalid_input(format!("schema line: {e}")))?;
    refuse(args.format, &schema)?;
    let plan = Plan::new(&args, &schema)?;
    let mut summary = Summary::default();
    if args.format == Format::Shp {
        summary.warnings.extend(write_field_names(&args.out, &plan)?);
    }

    let mut options = VectorWriteOptions::default();
    if args.format == Format::Gpkg {
        options.fid_column = Some(fid_column(&plan.layer));
    }
    let csv_body = (args.format == Format::Csv).then(|| part_path(&args.out));
    let target = csv_body.as_deref().unwrap_or(&args.out);
    let mut writer = FeatureWriter::create(path_str(target)?, &plan.layer, Some(&plan.profile(&schema)), &options).map_err(write_error)?;

    let mut chunk = Layer { features: Vec::with_capacity(CHUNK), ..plan.layer.clone() };
    let mut truncated = vec![0u64; plan.columns.len()];
    let mut without_geometry = 0u64;
    let mut line = String::new();
    let mut index = 0u64;
    loop {
        line.clear();
        if stdin.read_line(&mut line)? == 0 {
            break;
        }
        if line.trim().is_empty() {
            continue;
        }
        index += 1;
        let row: Row = serde_json::from_str(&line).map_err(|e| invalid_input(format!("feature {index}: {e}")))?;
        let geometry = plan.geometry(row.g.as_ref(), index)?;
        if args.format == Format::Dxf && geometry.is_none() {
            without_geometry += 1;
            continue;
        }
        let attributes = plan.attributes(&row.p, geometry.as_ref(), index, &mut truncated);
        let geometry = if plan.native_geometry { geometry } else { None };
        chunk.features.push(Feature { fid: index, geometry, attributes });
        if chunk.features.len() == CHUNK {
            writer.write(&chunk).map_err(write_error)?;
            chunk.features.clear();
            if args.format == Format::Shp {
                check_shp_size(&args.out)?;
            }
        }
        summary.written += 1;
    }
    writer.write(&chunk).map_err(write_error)?;
    writer.finish().map_err(write_error)?;
    if let Some(body) = csv_body {
        prepend_bom(&body, &args.out)?;
    }

    match args.format {
        Format::Shp => {
            check_shp_size(&args.out)?;
            for (column, n) in plan.columns.iter().zip(&truncated).filter(|(_, n)| **n > 0) {
                let name = plan.field_name(&schema, column);
                summary.warnings.push(format!("{n} nilai kolom '{name}' dipotong menjadi {DBF_MAX_TEXT} byte"));
            }
        }
        Format::Dxf => {
            summary.warnings.push("atribut tidak disertakan dalam DXF".into());
            if without_geometry > 0 {
                summary.warnings.push(format!("{without_geometry} fitur tanpa geometri tidak disertakan dalam DXF"));
            }
        }
        _ => {}
    }
    summary.files = files_written(args.format, &args.out);
    serde_json::to_writer(&mut stdout, &json!({ "summary": summary })).map_err(std::io::Error::from)?;
    stdout.write_all(b"\n")?;
    stdout.flush()?;
    Ok(())
}

/// The datasets a format cannot hold: a user error before anything is written.
fn refuse(format: Format, schema: &Schema) -> Result<(), UserError> {
    let (id, en) = match (format, schema.geometry) {
        (Format::Shp, None) => {
            ("Shapefile memerlukan geometri; gunakan CSV atau GeoPackage", "a Shapefile needs geometries; use CSV or GeoPackage")
        }
        (Format::Shp, Some(GeometryKind::Geometry)) => {
            ("Shapefile hanya menampung satu jenis geometri; gunakan GeoPackage", "a Shapefile holds one geometry type; use GeoPackage")
        }
        (Format::Dxf, None) => ("DXF memerlukan geometri; gunakan CSV atau GeoPackage", "DXF needs geometries; use CSV or GeoPackage"),
        (Format::Dxf, Some(GeometryKind::Geometry)) => {
            ("DXF hanya menampung satu jenis geometri; gunakan GeoPackage", "DXF holds one geometry type here; use GeoPackage")
        }
        (Format::Xlsx, _) if schema.profile.count > XLSX_MAX_ROWS => {
            ("terlalu banyak baris untuk Excel; gunakan CSV", "too many rows for Excel; use CSV")
        }
        _ => return Ok(()),
    };
    Err(UserError::new(id, en))
}

/// How the schema line becomes the output layer.
struct Plan {
    format: Format,
    /// The fields, geometry type and CRS of the output; no features.
    layer: Layer,
    /// Where each output field's values come from, in the layer's field order.
    columns: Vec<Column>,
    /// The kind of each field of the schema line, and whether a date is written as text.
    kinds: Vec<(Kind, bool)>,
    /// The field names of the schema line, in order.
    names: Vec<String>,
    /// The single geometry type of the features; `None` for mixed families or a table.
    geometry_type: Option<GeometryType>,
    /// The geometry is the feature's own (SHP, GPKG, KML, DXF), not columns (CSV, XLSX).
    native_geometry: bool,
    /// EPSG:4326 to the output CRS; `None` when they are the same.
    reprojection: Option<Transformer>,
    /// The output CRS, for errors.
    crs_label: String,
}

impl Plan {
    fn new(args: &WriteArgs, schema: &Schema) -> Result<Self, Failure> {
        let format = args.format;
        let has_geometry = schema.geometry.is_some();
        let native_geometry = has_geometry && !matches!(format, Format::Csv | Format::Xlsx);
        let crs = match (has_geometry, format) {
            (false, _) | (true, Format::Kml) => wgs84(),
            (true, _) => parse_crs(args.t_srs.as_deref().unwrap_or("EPSG:4326"))?,
        };
        let reprojection = match crs.same_as(&wgs84()) {
            true => None,
            false => Some(Transformer::new(&wgs84(), &crs).map_err(|e| {
                UserError::new(
                    format!("Koordinat tidak dapat diproyeksikan ke {}: {e}", crs.label()),
                    format!("Coordinates could not be reprojected to {}: {e}", crs.label()),
                )
            })?),
        };

        // A date with a time of day has no column type of its own: it is written as text.
        let stats = |f: &FieldSpec| schema.profile.fields.get(&f.name).copied().unwrap_or_default();
        let kinds: Vec<(Kind, bool)> = schema.fields.iter().map(|f| (f.kind, f.kind == Kind::Date && stats(f).max_bytes > 10)).collect();
        let mut columns = Vec::new();
        match (schema.geometry, format) {
            (Some(GeometryKind::Point), Format::Csv | Format::Xlsx) => columns.extend([Column::X, Column::Y]),
            (Some(_), Format::Csv | Format::Xlsx) => columns.push(Column::Wkt),
            _ => {}
        }
        match format {
            Format::Dxf => {}
            Format::Kml => {
                let name = schema
                    .fields
                    .iter()
                    .position(|f| f.kind == Kind::Text && ["nama", "name", "title"].iter().any(|n| f.name.eq_ignore_ascii_case(n)));
                columns.push(Column::Name(name));
                columns.extend((0..schema.fields.len()).filter(|&i| Some(i) != name).map(Column::Field));
            }
            _ => columns.extend((0..schema.fields.len()).map(Column::Field)),
        }

        let mut plan = Self {
            format,
            layer: Layer::new(args.layer_name.clone()),
            columns,
            kinds,
            names: schema.fields.iter().map(|f| f.name.clone()).collect(),
            geometry_type: schema.geometry.and_then(GeometryKind::single),
            native_geometry,
            reprojection,
            crs_label: crs.label(),
        };
        let mut names: Vec<String> = plan.columns.iter().map(|c| plan.field_name(schema, c)).collect();
        if format == Format::Shp {
            names = dbf_names(&names);
        }
        for (column, name) in plan.columns.iter().zip(names) {
            let def = match column {
                Column::Field(i) => {
                    let width = if format == Format::Shp { stats(&schema.fields[*i]).max_bytes.max(1) } else { 0 };
                    FieldDef::new(name, plan.field_type(*i)).width(width)
                }
                Column::X | Column::Y => FieldDef::new(name, FieldType::Float),
                Column::Wkt | Column::Name(_) => FieldDef::new(name, FieldType::Text),
            };
            plan.layer.add_field(def);
        }
        if native_geometry {
            plan.layer.geom_type = plan.geometry_type;
            crs.apply_to_layer(&mut plan.layer);
        }
        Ok(plan)
    }

    /// The output name of a column before any Shapefile renaming.
    fn field_name(&self, schema: &Schema, column: &Column) -> String {
        match column {
            Column::Field(i) => {
                let f = &schema.fields[*i];
                match (&f.alias, schema.display) {
                    (Some(alias), true) => alias.clone(),
                    _ => f.name.clone(),
                }
            }
            Column::X => "x".into(),
            Column::Y => "y".into(),
            Column::Wkt => "wkt".into(),
            Column::Name(_) => "Name".into(),
        }
    }

    fn field_type(&self, i: usize) -> FieldType {
        match self.kinds[i] {
            (Kind::Text, _) | (Kind::Date, true) => FieldType::Text,
            (Kind::Integer, _) => FieldType::Integer,
            (Kind::Decimal, _) => FieldType::Float,
            (Kind::Boolean, _) => FieldType::Boolean,
            (Kind::Date, false) => FieldType::Date,
        }
    }

    /// terrio's profile of the rows to come, from the API's: the writers size and type their
    /// columns by it before the first row.
    fn profile(&self, schema: &Schema) -> LayerProfile {
        let mut p = LayerProfile::new(&self.layer);
        p.count = usize::try_from(schema.profile.count).unwrap_or(usize::MAX);
        for (column, fp) in self.columns.iter().zip(&mut p.fields) {
            let Column::Field(i) = column else { continue };
            let f = &schema.fields[*i];
            let stats = schema.profile.fields.get(&f.name).copied().unwrap_or_default();
            fp.non_null = p.count;
            fp.longest_text = stats.max_bytes;
            fp.all_dates = self.kinds[*i] == (Kind::Date, false);
            fp.all_datetimes = false;
            if let (Some(min), Some(max)) = (stats.min_int, stats.max_int) {
                let int32 = i32::try_from(min).is_ok() && i32::try_from(max).is_ok();
                fp.all_int32 = int32;
                fp.no_int_beyond_int32 = int32;
                fp.longest_int = int_len(min).max(int_len(max));
            }
        }
        if self.native_geometry {
            let g = &mut p.geometry;
            // A layer with no rows still declares its geometry type.
            g.count = p.count.max(1);
            g.missing_z = true;
            g.missing_m = true;
            match self.geometry_type {
                Some(t) => {
                    g.first = Some((t, true));
                    g.shared = Some(Some(t));
                    g.non_point = t != GeometryType::Point;
                    g.type_names = vec![t.as_str().to_string()];
                }
                None => {
                    g.shared = Some(None);
                    g.non_point = true;
                }
            }
        }
        p
    }

    /// A feature's geometry in the output CRS, as the schema's type (a LineString becomes a
    /// MultiLineString in a MultiLineString layer).
    fn geometry(&self, g: Option<&Value>, index: u64) -> Result<Option<Geometry>, Failure> {
        let Some(g) = g.filter(|g| !g.is_null()) else { return Ok(None) };
        let mut g = parse_geometry(g).ok_or_else(|| invalid_input(format!("feature {index}: invalid GeoJSON geometry")))?;
        g = match (self.geometry_type, g) {
            (Some(GeometryType::MultiPoint), Geometry::Point(c)) => Geometry::MultiPoint(vec![c]),
            (Some(GeometryType::MultiLineString), Geometry::LineString(cs)) => Geometry::MultiLineString(vec![cs]),
            (Some(GeometryType::MultiPolygon), Geometry::Polygon { exterior, interiors }) => {
                Geometry::MultiPolygon(vec![(exterior, interiors)])
            }
            (_, g) => g,
        };
        if let Some(t) = self.geometry_type.filter(|t| *t != g.geom_type()) {
            return Err(invalid_input(format!("feature {index}: a {} in a {} layer", g.geom_type().as_str(), t.as_str())));
        }
        if let Some(t) = &self.reprojection {
            terrio::vector::map_coords(&mut g, &mut |c| {
                (c.x, c.y) = t.transform(c.x, c.y)?;
                Ok(())
            })
            .map_err(|e| {
                UserError::new(
                    format!("Koordinat fitur {index} tidak dapat diproyeksikan ke {}: {e}", self.crs_label),
                    format!("The coordinates of feature {index} could not be reprojected to {}: {e}", self.crs_label),
                )
            })?;
        }
        Ok(Some(g))
    }

    /// A feature's values in the layer's field order. Counts in `truncated` the texts a
    /// Shapefile cuts.
    fn attributes(&self, p: &Map<String, Value>, geometry: Option<&Geometry>, index: u64, truncated: &mut [u64]) -> Vec<FieldValue> {
        let point = match geometry {
            Some(Geometry::Point(c)) => Some(c),
            _ => None,
        };
        let mut values = Vec::with_capacity(self.columns.len());
        for (k, column) in self.columns.iter().enumerate() {
            let v = match column {
                Column::Field(i) => self.value(*i, p),
                Column::X => point.map_or(FieldValue::Null, |c| FieldValue::Float(c.x)),
                Column::Y => point.map_or(FieldValue::Null, |c| FieldValue::Float(c.y)),
                Column::Wkt => geometry.map_or(FieldValue::Null, |g| FieldValue::Text(g.to_wkt())),
                Column::Name(i) => match i.map(|i| self.value(i, p)) {
                    Some(FieldValue::Text(s)) if !s.is_empty() => FieldValue::Text(s),
                    _ => FieldValue::Text(index.to_string()),
                },
            };
            if self.format == Format::Shp && matches!(&v, FieldValue::Text(s) if s.len() > DBF_MAX_TEXT) {
                truncated[k] += 1;
            }
            values.push(v);
        }
        values
    }

    /// The value of field `i` of the schema line. Values keep their JSON type: with display
    /// labels, a coded integer field holds text.
    fn value(&self, i: usize, p: &Map<String, Value>) -> FieldValue {
        match p.get(&self.names[i]) {
            None | Some(Value::Null) => FieldValue::Null,
            Some(Value::Bool(b)) => FieldValue::Boolean(*b),
            Some(Value::Number(n)) => match n.as_i64() {
                Some(x) => FieldValue::Integer(x),
                None => FieldValue::Float(n.as_f64().unwrap_or(f64::NAN)),
            },
            Some(Value::String(s)) if self.kinds[i] == (Kind::Date, false) => FieldValue::Date(s.clone()),
            Some(Value::String(s)) => FieldValue::Text(s.clone()),
            Some(other) => FieldValue::Text(other.to_string()),
        }
    }
}

/// The number of characters of an integer in decimal.
fn int_len(x: i64) -> usize {
    x.to_string().len()
}

/// Shapefile field names: at most 10 bytes, unique without regard to case, as terrio (and
/// GDAL) would make them, so that `fields.txt` names the columns the `.dbf` holds.
fn dbf_names(names: &[String]) -> Vec<String> {
    fn truncate(s: &str, n: usize) -> &str {
        let mut end = s.len().min(n);
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        &s[..end]
    }
    let mut taken = std::collections::HashSet::new();
    names
        .iter()
        .map(|name| {
            let radix = truncate(&name.replace(':', "_"), 10).trim_end().to_string();
            let mut candidate = radix.clone();
            let mut n = 1;
            while taken.contains(&candidate.to_ascii_uppercase()) && n < 10 {
                candidate = format!("{}_{n}", truncate(&radix, 8));
                n += 1;
            }
            while taken.contains(&candidate.to_ascii_uppercase()) && n < 100 {
                candidate = format!("{}{n:02}", truncate(&radix, 8));
                n += 1;
            }
            taken.insert(candidate.to_ascii_uppercase());
            candidate
        })
        .collect()
}

/// Writes `fields.txt` beside a Shapefile, `original<TAB>shapefile` per field; returns a
/// warning per renamed field.
fn write_field_names(out: &Path, plan: &Plan) -> Result<Vec<String>, Failure> {
    let mut text = String::new();
    let mut warnings = Vec::new();
    for (column, def) in plan.columns.iter().zip(plan.layer.schema.fields()) {
        let Column::Field(i) = column else { continue };
        let original = &plan.names[*i];
        text.push_str(&format!("{original}\t{}\n", def.name));
        if *original != def.name {
            warnings.push(format!("kolom '{original}' dinamai '{}' dalam Shapefile", def.name));
        }
    }
    std::fs::write(out.with_file_name("fields.txt"), text)?;
    Ok(warnings)
}

/// A user error when the `.shp` or `.dbf` file has grown past the limit.
fn check_shp_size(out: &Path) -> Result<(), UserError> {
    for ext in ["shp", "dbf"] {
        if std::fs::metadata(out.with_extension(ext)).is_ok_and(|m| m.len() > SHP_MAX_BYTES) {
            return Err(UserError::new(
                "berkas Shapefile melebihi 2 GB; gunakan GeoPackage",
                "the Shapefile is larger than 2 GB; use GeoPackage",
            ));
        }
    }
    Ok(())
}

/// The GeoPackage key column: `fid`, unless a field has that name.
fn fid_column(layer: &Layer) -> String {
    let taken = |n: &str| n.eq_ignore_ascii_case("geom") || layer.schema.fields().iter().any(|f| f.name.eq_ignore_ascii_case(n));
    std::iter::once("fid".to_string()).chain((1..).map(|n| format!("fid_{n}"))).find(|n| !taken(n)).expect("a free name")
}

/// Where the CSV body is written before its byte order mark is put in front.
fn part_path(out: &Path) -> PathBuf {
    let mut name = out.file_name().unwrap_or_default().to_os_string();
    name.push(".part.csv");
    out.with_file_name(name)
}

/// Writes `out` as a byte order mark followed by `body`, then removes `body`.
fn prepend_bom(body: &Path, out: &Path) -> std::io::Result<()> {
    let mut dest = std::io::BufWriter::new(std::fs::File::create(out)?);
    dest.write_all(BOM)?;
    std::io::copy(&mut std::fs::File::open(body)?, &mut dest)?;
    dest.into_inner().map_err(|e| e.into_error())?.sync_all()?;
    std::fs::remove_file(body)
}

/// The files written, relative to the directory of `out`.
fn files_written(format: Format, out: &Path) -> Vec<String> {
    let name = |p: &Path| p.file_name().unwrap_or_default().to_string_lossy().into_owned();
    match format {
        Format::Shp => ["shp", "shx", "dbf", "prj", "cpg"]
            .iter()
            .map(|ext| out.with_extension(ext))
            .chain([out.with_file_name("fields.txt")])
            .filter(|p| p.exists())
            .map(|p| name(&p))
            .collect(),
        _ => vec![name(out)],
    }
}

fn path_str(p: &Path) -> Result<&str, Failure> {
    p.to_str().ok_or_else(|| invalid_input(format!("--out is not UTF-8: {}", p.display())))
}

/// Input the API should not have sent: an internal failure, not the user's.
fn invalid_input(message: String) -> Failure {
    Failure::Output(std::io::Error::new(std::io::ErrorKind::InvalidData, message))
}

fn write_error(e: terrio::Error) -> Failure {
    Failure::Output(std::io::Error::other(e.to_string()))
}

/// A GeoJSON geometry in 2D; `None` when it is not one.
fn parse_geometry(g: &Value) -> Option<Geometry> {
    fn position(v: &Value) -> Option<Coord> {
        let a = v.as_array()?;
        Some(Coord::xy(a.first()?.as_f64()?, a.get(1)?.as_f64()?))
    }
    fn positions(v: &Value) -> Option<Vec<Coord>> {
        v.as_array()?.iter().map(position).collect()
    }
    fn polygon(v: &Value) -> Option<(Ring, Vec<Ring>)> {
        let mut rings = v.as_array()?.iter().map(|r| positions(r).map(open_ring));
        let exterior = rings.next()??;
        Some((exterior, rings.collect::<Option<_>>()?))
    }
    let c = &g["coordinates"];
    Some(match g["type"].as_str()? {
        "Point" => Geometry::Point(position(c)?),
        "MultiPoint" => Geometry::MultiPoint(positions(c)?),
        "LineString" => Geometry::LineString(positions(c)?),
        "MultiLineString" => Geometry::MultiLineString(c.as_array()?.iter().map(positions).collect::<Option<_>>()?),
        "Polygon" => {
            let (exterior, interiors) = polygon(c)?;
            Geometry::Polygon { exterior, interiors }
        }
        "MultiPolygon" => Geometry::MultiPolygon(c.as_array()?.iter().map(polygon).collect::<Option<_>>()?),
        "GeometryCollection" => {
            Geometry::GeometryCollection(g["geometries"].as_array()?.iter().map(parse_geometry).collect::<Option<_>>()?)
        }
        _ => return None,
    })
}
