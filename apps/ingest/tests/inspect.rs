//! `geohub-ingest inspect` run as a child process on the committed fixtures, as the API runs it.

use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)
}

struct Run {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

fn run(file: &str, extra: &[&str]) -> Run {
    let out = Command::new(env!("CARGO_BIN_EXE_geohub-ingest"))
        .arg("inspect")
        .arg(fixture(file))
        .args(extra)
        .output()
        .expect("geohub-ingest runs");
    Run {
        code: out.status.code(),
        stdout: String::from_utf8(out.stdout).expect("utf-8 stdout"),
        stderr: String::from_utf8(out.stderr).expect("utf-8 stderr"),
    }
}

/// The parsed stdout of a successful `inspect`.
fn inspect(file: &str, extra: &[&str]) -> Value {
    let r = run(file, extra);
    assert_eq!(r.code, Some(0), "inspect {file} failed: {}", r.stderr);
    serde_json::from_str(&r.stdout).expect("stdout is one JSON document")
}

fn layers(doc: &Value) -> &Vec<Value> {
    doc["layers"].as_array().expect("layers array")
}

fn names(doc: &Value) -> Vec<&str> {
    layers(doc).iter().map(|l| l["name"].as_str().unwrap()).collect()
}

fn field_types(layer: &Value) -> Vec<(String, String)> {
    layer["fields"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| (f["name"].as_str().unwrap().to_string(), f["type"].as_str().unwrap().to_string()))
        .collect()
}

/// Every coordinate of every sample geometry.
fn sample_coords(layer: &Value) -> Vec<(f64, f64)> {
    fn walk(v: &Value, out: &mut Vec<(f64, f64)>) {
        match v.as_array() {
            Some(a) if a.len() >= 2 && a[0].is_number() => out.push((a[0].as_f64().unwrap(), a[1].as_f64().unwrap())),
            Some(a) => a.iter().for_each(|x| walk(x, out)),
            None => {}
        }
    }
    let mut out = Vec::new();
    for f in layer["sample"].as_array().unwrap() {
        assert_eq!(f["type"], "Feature");
        walk(&f["geometry"]["coordinates"], &mut out);
    }
    out
}

fn assert_lon_lat(coords: &[(f64, f64)]) {
    assert!(!coords.is_empty());
    for &(x, y) in coords {
        assert!((-180.0..=180.0).contains(&x) && (-90.0..=90.0).contains(&y), "not lon/lat: {x},{y}");
    }
}

#[test]
fn shapefile_zip_reports_utm_crs_and_lines() {
    let doc = inspect("roads_utm.zip", &[]);
    assert_eq!(names(&doc), ["roads"]);
    let l = &layers(&doc)[0];
    assert_eq!(l["count"], 3);
    assert_eq!(l["families"], json!({"point":0,"line":3,"polygon":0,"collection":0,"none":0}));
    assert_eq!(l["multi"], json!({"point":false,"line":false,"polygon":false}));
    assert_eq!(l["crs"]["epsg"], 32748);
    assert!(l["crs"]["wkt"].as_str().unwrap().contains("UTM"));
    assert_eq!(l["geometry_columns"], Value::Null);
    let fields = field_types(l);
    for (name, ty) in [("nama", "text"), ("lebar", "decimal"), ("lajur", "integer")] {
        assert!(fields.contains(&(name.into(), ty.into())), "{name}:{ty} missing from {fields:?}");
    }
    let sample = l["sample"].as_array().unwrap();
    assert_eq!(sample.len(), 3);
    assert_eq!(sample[0]["properties"]["nama"], "Jalan Merdeka");
}

#[test]
fn zip_with_two_shapefiles_lists_two_layers() {
    let doc = inspect("two_shp.zip", &[]);
    assert_eq!(names(&doc), ["a", "b"]);
    assert_eq!(layers(&doc)[0]["families"]["point"], 2);
    assert_eq!(layers(&doc)[1]["families"]["polygon"], 1);
}

/// The API unpacks a zip into a directory and inspects the directory.
#[test]
fn unpacked_zip_directory_lists_its_shapefiles() {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("unpacked_two_shp");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("nested")).unwrap();
    let archive = fixture("two_shp.zip");
    let options = terrio::vsi::CopyOptions { recursive: true, ..Default::default() };
    let dst = format!("{}/", dir.join("nested").display());
    terrio::vsi::copy(&format!("/vsizip/{{{}}}", archive.display()), &dst, &options).expect("unzip");

    let out = Command::new(env!("CARGO_BIN_EXE_geohub-ingest")).arg("inspect").arg(&dir).output().unwrap();
    assert_eq!(out.status.code(), Some(0), "{}", String::from_utf8_lossy(&out.stderr));
    let doc: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(names(&doc), ["a", "b"]);
}

#[test]
fn geopackage_lists_both_layers() {
    let doc = inspect("parcels.gpkg", &[]);
    let mut got = names(&doc);
    got.sort_unstable();
    assert_eq!(got, ["parcels", "wells"]);
    for l in layers(&doc) {
        assert_eq!(l["crs"]["epsg"], 4326);
    }
}

#[test]
fn layer_option_selects_one_layer() {
    let doc = inspect("parcels.gpkg", &["--layer", "wells"]);
    assert_eq!(names(&doc), ["wells"]);
    assert_eq!(layers(&doc)[0]["count"], 2);
}

/// terrio 0.13.1 has no FileGDB driver (only its GDAL backend opens `.gdb`), so a zipped `.gdb`
/// is refused as a user error rather than read.
#[test]
fn filegdb_zip_is_refused_as_user_error() {
    let r = run("parcels_gdb.zip", &[]);
    assert_eq!(r.code, Some(2), "stderr: {}", r.stderr);
    let msg: Value = serde_json::from_str(r.stderr.trim()).expect("stderr is JSON");
    assert!(msg["en"].as_str().unwrap().contains("File Geodatabase"));
}

#[test]
fn kml_mixed_counts_families() {
    let doc = inspect("places.kml", &[]);
    assert_eq!(layers(&doc).len(), 1);
    let l = &layers(&doc)[0];
    assert_eq!(l["families"]["point"], 2);
    assert_eq!(l["families"]["line"], 1);
    assert_eq!(l["crs"]["epsg"], 4326);
}

#[test]
fn kmz_matches_kml() {
    let kml = inspect("places.kml", &[]);
    let kmz = inspect("places.kmz", &[]);
    assert_eq!(layers(&kmz).len(), 1);
    assert_eq!(layers(&kmz)[0]["count"], layers(&kml)[0]["count"]);
    assert_eq!(layers(&kmz)[0]["families"], layers(&kml)[0]["families"]);
}

#[test]
fn csv_xy_guesses_columns() {
    let doc = inspect("points_xy.csv", &[]);
    let l = &layers(&doc)[0];
    assert_eq!(l["geometry_columns"], json!({"x":"lon","y":"lat"}));
    assert_eq!(l["families"]["point"], 3);
    assert_lon_lat(&sample_coords(l));
}

#[test]
fn csv_wkt_guesses_column() {
    let doc = inspect("points_wkt.csv", &[]);
    let l = &layers(&doc)[0];
    assert_eq!(l["geometry_columns"], json!({"wkt":"wkt"}));
    assert_eq!(l["families"]["point"], 3);
}

#[test]
fn xlsx_reads_fields() {
    let doc = inspect("points.xlsx", &[]);
    let l = &layers(&doc)[0];
    assert_eq!(l["count"], 3);
    let fields: Vec<String> = field_types(l).into_iter().map(|(n, _)| n).collect();
    for name in ["nama", "lon", "lat"] {
        assert!(fields.iter().any(|f| f == name), "{name} missing from {fields:?}");
    }
    assert_eq!(l["geometry_columns"], json!({"x":"lon","y":"lat"}));
    assert_eq!(l["families"]["point"], 3);
}

#[test]
fn geojson_mixed_counts_families_and_multi() {
    let doc = inspect("mixed.geojson", &[]);
    let l = &layers(&doc)[0];
    assert_eq!(l["count"], 5);
    assert_eq!(l["families"], json!({"point":1,"line":1,"polygon":2,"collection":0,"none":1}));
    assert_eq!(l["multi"], json!({"point":false,"line":false,"polygon":true}));
    assert!(field_types(l).contains(&("aktif".into(), "boolean".into())));
}

#[test]
fn dxf_has_no_crs_and_empty_sample() {
    let doc = inspect("plan.dxf", &[]);
    let l = &layers(&doc)[0];
    assert_eq!(l["crs"], Value::Null);
    assert_eq!(l["families"]["line"], 3);
    assert_eq!(l["sample"], json!([]));

    let doc = inspect("plan.dxf", &["--s-srs", "EPSG:32748"]);
    let l = &layers(&doc)[0];
    let n = l["sample"].as_array().unwrap().len();
    assert!((1..=5).contains(&n), "{n} samples");
    assert_lon_lat(&sample_coords(l));
}

#[test]
fn corrupt_zip_exits_2_with_message() {
    let r = run("corrupt.zip", &[]);
    assert_eq!(r.code, Some(2), "stderr: {}", r.stderr);
    assert!(r.stdout.is_empty());
    let lines: Vec<&str> = r.stderr.lines().collect();
    assert_eq!(lines.len(), 1, "stderr: {}", r.stderr);
    let msg: Value = serde_json::from_str(lines[0]).expect("stderr is JSON");
    assert!(!msg["id"].as_str().unwrap().is_empty());
    assert!(!msg["en"].as_str().unwrap().is_empty());
    // The server-side path never reaches the user.
    let dir = fixture("").display().to_string();
    assert!(!r.stderr.contains(dir.trim_end_matches(['/', '\\'])), "stderr: {}", r.stderr);
}

#[test]
fn bad_s_srs_exits_2() {
    let r = run("plan.dxf", &["--s-srs", "EPSG:999999"]);
    assert_eq!(r.code, Some(2), "stderr: {}", r.stderr);
}

#[test]
fn sample_is_wgs84() {
    // `ogr2ogr -t_srs EPSG:4326` of the first roads_utm vertex (700000, 9320000 in EPSG:32748).
    let (lon, lat) = (106.8073852831, -6.1488790962);
    let doc = inspect("roads_utm.zip", &[]);
    let (x, y) = sample_coords(&layers(&doc)[0])[0];
    assert!((x - lon).abs() < 1e-6 && (y - lat).abs() < 1e-6, "got {x},{y}");
}

/// Two Shapefiles with the same stem in different folders are named by their relative paths,
/// so `--layer` selects exactly one.
#[test]
fn duplicate_stems_are_named_by_path() {
    let doc = inspect("dup_stems.zip", &[]);
    assert_eq!(names(&doc), ["desa/a", "kota/a"]);
    let doc = inspect("dup_stems.zip", &["--layer", "kota/a"]);
    assert_eq!(names(&doc), ["kota/a"]);
    assert_eq!(layers(&doc)[0]["families"]["point"], 2);
}

/// A CSV with both a WKT column and lon/lat columns uses the WKT column.
#[test]
fn csv_wkt_wins_over_lon_lat() {
    let doc = inspect("points_wkt_lonlat.csv", &[]);
    let l = &layers(&doc)[0];
    assert_eq!(l["geometry_columns"], json!({"wkt": "wkt"}));
    assert_eq!(l["families"]["point"], 2);
    assert_eq!(sample_coords(l)[0], (106.8271, -6.1754));
}

/// A layer of several stream chunks is counted whole; its sample is its first features, and an
/// integer beyond 32 bits seen in a later chunk still makes its field `Integer64`.
#[test]
fn many_rows_are_counted_across_chunks() {
    let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("many_rows.csv");
    let mut csv = String::from("id,big,lon,lat\n");
    for i in 0..2500 {
        let big = if i == 2400 { 5_000_000_000_i64 } else { i };
        csv.push_str(&format!("{i},{big},106.{i:04},-6.2\n"));
    }
    std::fs::write(&path, csv).unwrap();

    let doc = inspect(path.to_str().unwrap(), &[]);
    let layer = &layers(&doc)[0];
    assert_eq!(layer["count"], 2500);
    assert_eq!(layer["families"]["point"], 2500);
    let sample = layer["sample"].as_array().unwrap();
    assert_eq!(sample.len(), 5);
    assert_eq!(sample[0]["properties"]["id"], 0);
    assert_eq!(sample[4]["properties"]["id"], 4);
    let big = layer["fields"].as_array().unwrap().iter().find(|f| f["name"] == "big").unwrap();
    assert_eq!(big["source_type"], "Integer64", "{big}");
}

/// A GeoJSON layer is named by its `name` member (else the file stem), as `terrio::list_layers`
/// names it, although it is listed from a stream rather than a whole parse.
#[test]
fn geojson_layer_is_named_by_its_name_member() {
    let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("named_member.geojson");
    let doc = json!({"type": "FeatureCollection", "name": "jalan", "features": [
        {"type": "Feature", "properties": {"n": 1}, "geometry": {"type": "Point", "coordinates": [106.8, -6.2]}},
    ]});
    std::fs::write(&path, doc.to_string()).unwrap();

    let doc = inspect(path.to_str().unwrap(), &[]);
    let layer = &layers(&doc)[0];
    assert_eq!(layer["name"], "jalan");
    assert_eq!(layer["count"], 1);
    assert_eq!(terrio_layers(&path), ["jalan"]);
}

fn terrio_layers(path: &std::path::Path) -> Vec<String> {
    terrio::list_layers(path.to_str().unwrap()).unwrap()
}
