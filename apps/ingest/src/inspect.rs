//! `inspect`: the layers of an uploaded file with their geometry families, fields, CRS and a
//! sample in EPSG:4326.

use crate::model::{
    feature_json, geohub_type, CrsReport, Families, FieldReport, GeometryColumns, Inspection, LayerReport, Multi, UserError,
};
use crate::open::{guess_columns, layer_not_found, open_layers, parse_crs, tabular_options, LayerHandle};
use std::path::Path;
use terrio::crs::SpatialRef;
use terrio::{Layer, VectorOpenOptions};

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
    let (layer, geometry_columns) = if handle.tabular {
        let (layer, columns) = read_tabular(handle)?;
        (layer, Some(columns))
    } else {
        (handle.read(&VectorOpenOptions::default())?, None)
    };

    let mut families = Families::default();
    let mut multi = Multi::default();
    for f in &layer.features {
        families.add(f.geometry.as_ref(), &mut multi);
    }
    let fields = layer
        .schema
        .fields()
        .iter()
        .enumerate()
        .map(|(i, f)| FieldReport {
            name: f.name.clone(),
            source_type: terrio::ops::vector_schema::ogr_type(&layer, i).to_string(),
            geohub_type: geohub_type(f.field_type),
        })
        .collect();
    let detected = SpatialRef::from_layer(&layer);
    let crs = (!detected.is_unknown()).then(|| CrsReport { epsg: detected.epsg, wkt: detected.to_wkt() });
    let source = s_srs.cloned().unwrap_or(detected);
    let sample = if source.is_unknown() { Vec::new() } else { sample(&layer, &source)? };

    Ok(LayerReport { name: handle.name.clone(), count: layer.features.len(), families, multi, fields, crs, geometry_columns, sample })
}

/// Reads a CSV or XLSX sheet with the geometry columns guessed from its header.
fn read_tabular(handle: &LayerHandle) -> Result<(Layer, GeometryColumns), UserError> {
    let layer = handle.read(&tabular_options(&GeometryColumns::default()))?;
    let names: Vec<&str> = layer.schema.fields().iter().map(|f| f.name.as_str()).collect();
    let columns = guess_columns(&names);
    if columns == GeometryColumns::default() {
        return Ok((layer, columns));
    }
    Ok((handle.read(&tabular_options(&columns))?, columns))
}

/// The first features of `layer` as GeoJSON in EPSG:4326, read in the `source` CRS.
fn sample(layer: &Layer, source: &SpatialRef) -> Result<Vec<serde_json::Value>, UserError> {
    let mut head = Layer::new(layer.name.clone());
    head.schema = layer.schema.clone();
    head.features = layer.features.iter().take(SAMPLE_SIZE).cloned().collect();
    source.apply_to_layer(&mut head);
    let wgs84 = SpatialRef::from_epsg(4326).expect("EPSG:4326 is in terrio's registry");
    let head = terrio::vector::reproject_layer(&head, &wgs84).map_err(|e| {
        UserError::new(
            format!("Koordinat tidak dapat diproyeksikan ulang ke WGS 84: {e}"),
            format!("Coordinates could not be reprojected to WGS 84: {e}"),
        )
    })?;
    let names: Vec<String> = head.schema.fields().iter().map(|f| f.name.clone()).collect();
    Ok(head.features.iter().map(|f| feature_json(f.geometry.as_ref(), &names, &f.attributes)).collect())
}
