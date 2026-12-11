//! `inspect`: the layers of an uploaded file with their geometry families, fields, CRS and a
//! sample in EPSG:4326.
//!
//! Each layer is read as a stream (see [`LayerHandle::stream`]): only the current chunk and the
//! sample stay in memory, so a large file is inspected in bounded memory where terrio streams
//! its format.

use crate::model::{
    feature_json, geohub_type, CrsReport, Families, FieldReport, GeometryColumns, Inspection, LayerReport, Multi, UserError,
};
use crate::open::{guess_columns, layer_not_found, open_layers, parse_crs, tabular_options, LayerHandle, Stream};
use std::path::Path;
use terrio::crs::SpatialRef;
use terrio::ops::vector_schema::{ogr_type, OgrFieldSubType, OgrFieldType, OgrType};
use terrio::{Feature, FieldType, Layer, VectorOpenOptions};

/// The most sample features per layer.
const SAMPLE_SIZE: usize = 5;

/// Inspects the file at `path`: every layer, or only `layer`. `s_srs` overrides the source CRS of
/// the sample (the reported `crs` stays the one the file declares).
pub fn inspect(path: &Path, s_srs: Option<&str>, layer: Option<&str>) -> Result<Inspection, UserError> {
    let s_srs = s_srs.map(parse_crs).transpose()?;
    let mut handles = open_layers(path)?;
    if let Some(name) = layer {
        handles.retain(|h| h.name == name);
        if handles.is_empty() {
            return Err(layer_not_found(name));
        }
    }
    let layers = handles.iter().map(|h| report(h, s_srs.as_ref())).collect::<Result<_, _>>()?;
    Ok(Inspection { layers })
}

fn report(handle: &LayerHandle, s_srs: Option<&SpatialRef>) -> Result<LayerReport, UserError> {
    let (mut stream, geometry_columns) = if handle.tabular {
        let (stream, columns) = open_tabular(handle)?;
        (stream, Some(columns))
    } else {
        (handle.stream(&VectorOpenOptions::default())?, None)
    };
    // The layer without its features: its fields and CRS.
    let schema = stream.layer().clone();

    let mut count = 0;
    let mut families = Families::default();
    let mut multi = Multi::default();
    let mut head: Vec<Feature> = Vec::new();
    // Integer fields holding a value beyond 32 bits, which GDAL types `Integer64`.
    let mut wide = vec![false; schema.schema.len()];
    while let Some(chunk) = stream.next_chunk()? {
        count += chunk.features.len();
        for f in &chunk.features {
            families.add(f.geometry.as_ref(), &mut multi);
            for (w, v) in wide.iter_mut().zip(&f.attributes) {
                *w |= v.as_i64().is_some_and(|v| i32::try_from(v).is_err());
            }
        }
        let room = SAMPLE_SIZE - head.len();
        head.extend(chunk.features.into_iter().take(room));
    }
    drop(stream);

    let fields = schema
        .schema
        .fields()
        .iter()
        .enumerate()
        .map(|(i, f)| FieldReport {
            name: f.name.clone(),
            source_type: source_type(&schema, i, wide[i]),
            geohub_type: geohub_type(f.field_type),
        })
        .collect();
    let detected = SpatialRef::from_layer(&schema);
    let crs = (!detected.is_unknown()).then(|| CrsReport { epsg: detected.epsg, wkt: detected.to_wkt() });
    let source = s_srs.cloned().unwrap_or(detected);
    let sample = if source.is_unknown() { Vec::new() } else { sample(&schema, head, &source)? };

    Ok(LayerReport { name: handle.name.clone(), count, families, multi, fields, crs, geometry_columns, sample })
}

/// The OGR type of field `i` of `schema`, as terrio's `ogr_type` gives it for the whole layer:
/// an `Integer` field is `Integer64` when it declares a width of 10 or more, or when `wide` (one
/// of its values goes beyond 32 bits).
fn source_type(schema: &Layer, i: usize, wide: bool) -> String {
    let t = ogr_type(schema, i);
    let integer = schema.schema.fields()[i].field_type == FieldType::Integer;
    if integer && wide && t == OgrType::new(OgrFieldType::Integer) {
        return OgrType { field_type: OgrFieldType::Integer64, subtype: OgrFieldSubType::None }.to_string();
    }
    t.to_string()
}

/// Opens a CSV or XLSX sheet with the geometry columns guessed from its header. The header's
/// stream is read on when no columns are guessed, so the sheet is opened a second time only
/// for its geometry.
fn open_tabular(handle: &LayerHandle) -> Result<(Stream<'_>, GeometryColumns), UserError> {
    let header = handle.stream(&tabular_options(&GeometryColumns::default()))?;
    let names: Vec<&str> = header.layer().schema.fields().iter().map(|f| f.name.as_str()).collect();
    let columns = guess_columns(&names);
    if columns == GeometryColumns::default() {
        return Ok((header, columns));
    }
    drop(header);
    Ok((handle.stream(&tabular_options(&columns))?, columns))
}

/// The `head` features of a layer of `schema` as GeoJSON in EPSG:4326, read in the `source` CRS.
fn sample(schema: &Layer, head: Vec<Feature>, source: &SpatialRef) -> Result<Vec<serde_json::Value>, UserError> {
    let mut layer = schema.clone();
    layer.features = head;
    source.apply_to_layer(&mut layer);
    let wgs84 = SpatialRef::from_epsg(4326).expect("EPSG:4326 is in terrio's registry");
    let layer = terrio::vector::reproject_layer(&layer, &wgs84).map_err(|e| {
        UserError::new(
            format!("Koordinat tidak dapat diproyeksikan ulang ke WGS 84: {e}"),
            format!("Coordinates could not be reprojected to WGS 84: {e}"),
        )
    })?;
    let names: Vec<String> = layer.schema.fields().iter().map(|f| f.name.clone()).collect();
    Ok(layer.features.iter().map(|f| feature_json(f.geometry.as_ref(), &names, &f.attributes)).collect())
}
