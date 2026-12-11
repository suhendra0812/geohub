//! The JSON `inspect` and `read` print, the user error they report, and GeoJSON for geometries.

use serde::Serialize;
use serde_json::{json, Map, Value};
use terrio::vector::Coord;
use terrio::{FieldType, FieldValue, Geometry};

/// A problem with the uploaded file or the options, shown to the user. Exit code 2.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UserError {
    /// The Indonesian message.
    pub id: String,
    /// The English message.
    pub en: String,
}

impl UserError {
    pub fn new(id: impl Into<String>, en: impl Into<String>) -> Self {
        Self { id: id.into(), en: en.into() }
    }
}

/// The document `inspect` prints.
#[derive(Debug, Serialize)]
pub struct Inspection {
    pub layers: Vec<LayerReport>,
}

#[derive(Debug, Serialize)]
pub struct LayerReport {
    pub name: String,
    pub count: usize,
    pub families: Families,
    pub multi: Multi,
    pub fields: Vec<FieldReport>,
    pub crs: Option<CrsReport>,
    /// `None` for formats with native geometry; the guessed columns for CSV and XLSX.
    pub geometry_columns: Option<GeometryColumns>,
    /// Up to 5 GeoJSON features in EPSG:4326; empty when the CRS is unknown.
    pub sample: Vec<Value>,
}

/// Features per geometry family. Single and Multi count as one family.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Families {
    pub point: usize,
    pub line: usize,
    pub polygon: usize,
    pub collection: usize,
    pub none: usize,
}

/// Whether any feature of a family is a Multi geometry.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Multi {
    pub point: bool,
    pub line: bool,
    pub polygon: bool,
}

impl Families {
    /// Counts one feature's geometry, recording Multi parts in `multi`.
    pub fn add(&mut self, geometry: Option<&Geometry>, multi: &mut Multi) {
        match geometry {
            None => self.none += 1,
            Some(Geometry::Point(_)) => self.point += 1,
            Some(Geometry::MultiPoint(_)) => {
                self.point += 1;
                multi.point = true;
            }
            Some(Geometry::LineString(_)) => self.line += 1,
            Some(Geometry::MultiLineString(_)) => {
                self.line += 1;
                multi.line = true;
            }
            Some(Geometry::Polygon { .. }) => self.polygon += 1,
            Some(Geometry::MultiPolygon(_)) => {
                self.polygon += 1;
                multi.polygon = true;
            }
            Some(Geometry::GeometryCollection(_)) => self.collection += 1,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct FieldReport {
    pub name: String,
    /// The type as GDAL names it (`String`, `Integer64`, `Real`, `Integer(Boolean)`...).
    pub source_type: String,
    /// The GeoHub type: `text`, `integer`, `decimal`, `boolean` or `date`.
    #[serde(rename = "type")]
    pub geohub_type: &'static str,
}

/// The GeoHub field type that holds values of a terrio field type.
pub fn geohub_type(t: FieldType) -> &'static str {
    match t {
        FieldType::Integer => "integer",
        FieldType::Float => "decimal",
        FieldType::Boolean => "boolean",
        FieldType::Date | FieldType::DateTime => "date",
        FieldType::Text | FieldType::Blob | FieldType::Json => "text",
    }
}

#[derive(Debug, Serialize)]
pub struct CrsReport {
    pub epsg: Option<u32>,
    pub wkt: Option<String>,
}

/// The columns of a CSV or XLSX sheet that hold its geometry. Empty when none was guessed.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct GeometryColumns {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wkt: Option<String>,
}

/// The last line `read` prints: how many features it read, wrote and skipped.
#[derive(Debug, Default, Serialize)]
pub struct Summary {
    pub read: u64,
    pub written: u64,
    pub skipped: Skipped,
}

/// Features `read` did not write, by reason.
#[derive(Debug, Default, Serialize)]
pub struct Skipped {
    /// A geometry of another family than `--family`.
    pub other_family: u64,
    /// A GeometryCollection.
    pub collection: u64,
    /// No geometry.
    pub no_geometry: u64,
    /// Coordinates that cannot be reprojected, or are not a longitude and latitude after it.
    pub invalid: u64,
}

/// A GeoJSON feature from a geometry and attribute values in schema order.
pub fn feature_json(geometry: Option<&Geometry>, names: &[String], values: &[FieldValue]) -> Value {
    json!({"type": "Feature", "geometry": geometry.map(geometry_json), "properties": properties_json(names, values)})
}

/// GeoJSON properties from attribute values in schema order.
pub fn properties_json(names: &[String], values: &[FieldValue]) -> Map<String, Value> {
    names.iter().zip(values).map(|(n, v)| (n.clone(), value_json(v))).collect()
}

fn value_json(v: &FieldValue) -> Value {
    match v {
        FieldValue::Integer(i) => json!(i),
        FieldValue::Float(f) if f.is_finite() => json!(f),
        FieldValue::Float(_) | FieldValue::Null | FieldValue::Blob(_) => Value::Null,
        FieldValue::Text(s) | FieldValue::Date(s) | FieldValue::DateTime(s) => json!(s),
        FieldValue::Boolean(b) => json!(b),
    }
}

/// A GeoJSON geometry, in 2D (Z and M are dropped), with closed polygon rings.
pub fn geometry_json(g: &Geometry) -> Value {
    fn pos(c: &Coord) -> Value {
        json!([c.x, c.y])
    }
    fn line(cs: &[Coord]) -> Value {
        Value::Array(cs.iter().map(pos).collect())
    }
    /// terrio stores a ring without its closing point; GeoJSON repeats the first one.
    fn ring(cs: &[Coord]) -> Value {
        let closed = cs.first().is_some_and(|first| cs.last().is_some_and(|last| (first.x, first.y) == (last.x, last.y)));
        Value::Array(cs.iter().chain(cs.first().filter(|_| !closed)).map(pos).collect())
    }
    fn rings(exterior: &[Coord], interiors: &[terrio::vector::Ring]) -> Value {
        Value::Array(std::iter::once(ring(exterior)).chain(interiors.iter().map(|r| ring(&r.0))).collect())
    }
    match g {
        Geometry::Point(c) => json!({"type": "Point", "coordinates": pos(c)}),
        Geometry::LineString(cs) => json!({"type": "LineString", "coordinates": line(cs)}),
        Geometry::Polygon { exterior, interiors } => json!({"type": "Polygon", "coordinates": rings(&exterior.0, interiors)}),
        Geometry::MultiPoint(cs) => json!({"type": "MultiPoint", "coordinates": line(cs)}),
        Geometry::MultiLineString(ls) => {
            json!({"type": "MultiLineString", "coordinates": ls.iter().map(|l| line(l)).collect::<Vec<_>>()})
        }
        Geometry::MultiPolygon(ps) => {
            json!({"type": "MultiPolygon", "coordinates": ps.iter().map(|(e, h)| rings(&e.0, h)).collect::<Vec<_>>()})
        }
        Geometry::GeometryCollection(gs) => {
            json!({"type": "GeometryCollection", "geometries": gs.iter().map(geometry_json).collect::<Vec<_>>()})
        }
    }
}
