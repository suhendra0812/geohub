//! `geohub-ingest read` run as a child process on the committed fixtures, as the API runs it.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)
}

struct Run {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

fn run_path(path: &Path, args: &[&str]) -> Run {
    let out = Command::new(env!("CARGO_BIN_EXE_geohub-ingest")).arg("read").arg(path).args(args).output().expect("geohub-ingest runs");
    Run {
        code: out.status.code(),
        stdout: String::from_utf8(out.stdout).expect("utf-8 stdout"),
        stderr: String::from_utf8(out.stderr).expect("utf-8 stderr"),
    }
}

fn run(file: &str, args: &[&str]) -> Run {
    run_path(&fixture(file), args)
}

/// The features and the summary of a successful `read`.
struct Output {
    features: Vec<Value>,
    summary: Value,
}

fn parse(r: &Run) -> Output {
    assert_eq!(r.code, Some(0), "read failed: {}", r.stderr);
    assert!(r.stderr.is_empty(), "stderr: {}", r.stderr);
    let mut lines: Vec<Value> = r.stdout.lines().map(|l| serde_json::from_str(l).expect("each line is JSON")).collect();
    let last = lines.pop().expect("a summary line");
    for f in &lines {
        let keys: Vec<&String> = f.as_object().expect("a feature object").keys().collect();
        assert_eq!(keys, ["g", "p"], "feature line {f}");
    }
    Output { features: lines, summary: last["summary"].clone() }
}

fn read(file: &str, args: &[&str]) -> Output {
    parse(&run(file, args))
}

/// The one-line JSON message of a user error (exit 2).
fn user_error(r: &Run) -> Value {
    assert_eq!(r.code, Some(2), "stdout: {} stderr: {}", r.stdout, r.stderr);
    let lines: Vec<&str> = r.stderr.lines().collect();
    assert_eq!(lines.len(), 1, "stderr: {}", r.stderr);
    serde_json::from_str(lines[0]).expect("stderr is JSON")
}

/// Every position of a GeoJSON geometry.
fn positions(g: &Value) -> Vec<Vec<f64>> {
    fn walk(v: &Value, out: &mut Vec<Vec<f64>>) {
        match v.as_array() {
            Some(a) if a.first().is_some_and(Value::is_number) => out.push(a.iter().map(|n| n.as_f64().unwrap()).collect()),
            Some(a) => a.iter().for_each(|x| walk(x, out)),
            None => {}
        }
    }
    let mut out = Vec::new();
    walk(&g["coordinates"], &mut out);
    out
}

fn assert_lon_lat(features: &[Value]) {
    for f in features {
        let ps = positions(&f["g"]);
        assert!(!ps.is_empty(), "no coordinates in {f}");
        for p in ps {
            assert!((-180.0..=180.0).contains(&p[0]) && (-90.0..=90.0).contains(&p[1]), "not lon/lat: {p:?}");
        }
    }
}

fn skipped(other_family: u64, collection: u64, no_geometry: u64, invalid: u64) -> Value {
    json!({"other_family": other_family, "collection": collection, "no_geometry": no_geometry, "invalid": invalid})
}

#[test]
fn reads_utm_lines_in_wgs84() {
    let out = read("roads_utm.zip", &["--layer", "roads", "--family", "line"]);
    assert_eq!(out.features.len(), 3);
    assert_eq!(out.summary, json!({"read": 3, "written": 3, "skipped": skipped(0, 0, 0, 0)}));
    assert_lon_lat(&out.features);
    // `ogr2ogr -t_srs EPSG:4326` of the first vertex (700000, 9320000 in EPSG:32748).
    let first = &positions(&out.features[0]["g"])[0];
    assert!((first[0] - 106.8073852831).abs() < 1e-6 && (first[1] + 6.1488790962).abs() < 1e-6, "{first:?}");
    assert_eq!(out.features[0]["g"]["type"], "LineString");
    assert_eq!(out.features[0]["p"], json!({"nama": "Jalan Merdeka", "lebar": 7.5, "lajur": 2}));
}

/// The API unpacks a zip into a directory: its Shapefiles are read as streams.
#[test]
fn unpacked_directory_reads_its_shapefile() {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("read_unpacked_roads");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let options = terrio::vsi::CopyOptions { recursive: true, ..Default::default() };
    let src = format!("/vsizip/{{{}}}", fixture("roads_utm.zip").display());
    terrio::vsi::copy(&src, &format!("{}/", dir.display()), &options).expect("unzip");

    let out = parse(&run_path(&dir, &["--layer", "roads", "--family", "line"]));
    assert_eq!(out.summary["written"], 3);
    assert_lon_lat(&out.features);
}

#[test]
fn kml_family_point_skips_line() {
    let out = read("places.kml", &["--layer", "places", "--family", "point"]);
    assert_eq!(out.summary["read"], 3);
    assert_eq!(out.summary["written"], 2);
    assert_eq!(out.summary["skipped"], skipped(1, 0, 0, 0));
    assert!(out.features.iter().all(|f| f["g"]["type"] == "Point"));
}

#[test]
fn geojson_counts_rows_without_geometry() {
    let out = read("mixed.geojson", &["--layer", "mixed", "--family", "polygon"]);
    assert_eq!(out.summary, json!({"read": 5, "written": 2, "skipped": skipped(2, 0, 1, 0)}));
    let types: Vec<&str> = out.features.iter().map(|f| f["g"]["type"].as_str().unwrap()).collect();
    assert_eq!(types, ["Polygon", "MultiPolygon"]);
    // GeoJSON (and PostGIS) need closed rings; terrio stores them without the closing point.
    assert_eq!(out.features[0]["g"]["coordinates"], json!([[[106.8, -6.2], [106.81, -6.2], [106.81, -6.21], [106.8, -6.2]]]));
    assert_eq!(out.features[1]["g"]["coordinates"], json!([[[[106.8, -6.2], [106.81, -6.2], [106.81, -6.21], [106.8, -6.2]]]]));
}

#[test]
fn csv_xy_makes_points() {
    let out = read("points_xy.csv", &["--layer", "points_xy", "--family", "point", "--x", "lon", "--y", "lat"]);
    assert_eq!(out.summary["written"], 3);
    assert_eq!(out.features[0]["g"], json!({"type": "Point", "coordinates": [106.8271, -6.1754]}));
    assert_eq!(out.features[0]["p"]["nama"], "Monas");
}

#[test]
fn csv_wkt_makes_geometries() {
    let out = read("points_wkt.csv", &["--layer", "points_wkt", "--family", "point", "--wkt", "wkt"]);
    assert_eq!(out.summary["written"], 3);
    assert_eq!(out.features[1]["g"], json!({"type": "Point", "coordinates": [106.8313, -6.1702]}));
}

#[test]
fn csv_wkt_column_wins_over_lon_lat_by_default() {
    let out = read("points_wkt_lonlat.csv", &["--layer", "points_wkt_lonlat", "--family", "point"]);
    assert_eq!(out.summary["written"], 2);
    assert_eq!(out.features[0]["g"]["coordinates"], json!([106.8271, -6.1754]));
}

#[test]
fn csv_no_geometry_writes_all_rows() {
    let out = read("points_xy.csv", &["--layer", "points_xy", "--no-geometry"]);
    assert_eq!(out.summary, json!({"read": 3, "written": 3, "skipped": skipped(0, 0, 0, 0)}));
    for f in &out.features {
        assert_eq!(f["g"], Value::Null);
    }
    assert_eq!(out.features[2]["p"], json!({"nama": "Katedral", "lon": 106.8333, "lat": -6.1691}));
}

#[test]
fn csv_out_of_range_rows_are_invalid() {
    let out = read("points_out_of_range.csv", &["--layer", "points_out_of_range", "--family", "point", "--x", "lon", "--y", "lat"]);
    assert_eq!(out.summary, json!({"read": 3, "written": 2, "skipped": skipped(0, 0, 0, 1)}));
    let names: Vec<&str> = out.features.iter().map(|f| f["p"]["nama"].as_str().unwrap()).collect();
    assert_eq!(names, ["Monas", "Katedral"]);
}

#[test]
fn shapefile_latin1_without_cpg() {
    let out = read("latin1_nocpg.zip", &["--layer", "jalan", "--family", "point"]);
    assert_eq!(out.features[0]["p"]["nama"], "Jalan Kebon Jeruk – é");
}

#[test]
fn max_rows_exceeded_exits_2() {
    let r = run("points_xy.csv", &["--layer", "points_xy", "--family", "point", "--max-rows", "2"]);
    assert_eq!(user_error(&r), json!({"id": "berkas berisi lebih dari 2 baris", "en": "the file has more than 2 rows"}));
    // Exactly the limit is fine.
    let out = read("points_xy.csv", &["--layer", "points_xy", "--family", "point", "--max-rows", "3"]);
    assert_eq!(out.summary["written"], 3);
}

#[test]
fn z_values_are_dropped() {
    let out = read("points_3d.geojson", &["--layer", "points_3d", "--family", "point"]);
    assert_eq!(out.summary["written"], 2);
    for f in &out.features {
        assert_eq!(f["g"]["coordinates"].as_array().unwrap().len(), 2, "{f}");
    }
}

#[test]
fn dxf_without_s_srs_exits_2() {
    let r = run("plan.dxf", &["--layer", "entities", "--family", "line"]);
    assert_eq!(user_error(&r), json!({"id": "CRS tidak diketahui; pilih CRS", "en": "unknown CRS; choose one"}));
    let out = read("plan.dxf", &["--layer", "entities", "--family", "line", "--s-srs", "EPSG:32748"]);
    assert_eq!(out.summary["written"], 3);
    assert_lon_lat(&out.features);
}

#[test]
fn unknown_layer_exits_2() {
    let msg = user_error(&run("parcels.gpkg", &["--layer", "nope", "--family", "point"]));
    assert!(msg["en"].as_str().unwrap().contains("nope"), "{msg}");
}

#[test]
fn unknown_column_exits_2() {
    let msg = user_error(&run("points_xy.csv", &["--layer", "points_xy", "--family", "point", "--x", "nope", "--y", "lat"]));
    assert!(msg["en"].as_str().unwrap().contains("nope"), "{msg}");
}

#[test]
fn family_is_required_with_geometry() {
    let r = run("points_xy.csv", &["--layer", "points_xy"]);
    assert_eq!(r.code, Some(64), "stderr: {}", r.stderr);
    assert!(r.stderr.contains("--family"), "stderr: {}", r.stderr);
}

#[test]
fn csv_ewkt_srid_is_the_source_crs() {
    let out = read("points_ewkt.csv", &["--layer", "points_ewkt", "--family", "point"]);
    assert_eq!(out.summary, json!({"read": 2, "written": 2, "skipped": skipped(0, 0, 0, 0)}));
    assert_lon_lat(&out.features);
    // UTM 48S (700000, 9320000) is near 106.8 E, 6.15 S.
    let p = positions(&out.features[0]["g"]).remove(0);
    assert!((p[0] - 106.8).abs() < 0.1 && (p[1] + 6.15).abs() < 0.1, "{p:?}");
}

#[test]
fn columns_on_a_native_layer_exit_2() {
    for columns in [["--x", "nope", "--y", "lat"].as_slice(), ["--wkt", "nope"].as_slice()] {
        let mut args = vec!["--layer", "wells", "--family", "point"];
        args.extend_from_slice(columns);
        let msg = user_error(&run("parcels.gpkg", &args));
        assert!(msg["id"].as_str().is_some_and(|s| !s.is_empty()), "{msg}");
        assert!(msg["en"].as_str().unwrap().contains("CSV"), "{msg}");
    }
}

/// Empty geometries (and Multi geometries with an empty part) are not written: they count as
/// `invalid`.
#[test]
fn empty_geometries_are_invalid() {
    let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("empty_geometries.geojson");
    let feature = |g: Value| json!({"type": "Feature", "properties": {"n": 1}, "geometry": g});
    let doc = json!({"type": "FeatureCollection", "features": [
        feature(json!({"type": "LineString", "coordinates": [[106.8, -6.2], [106.81, -6.2]]})),
        feature(json!({"type": "LineString", "coordinates": []})),
        feature(json!({"type": "MultiLineString", "coordinates": []})),
        feature(json!({"type": "MultiLineString", "coordinates": [[[106.8, -6.2], [106.81, -6.2]], []]})),
    ]});
    std::fs::write(&path, doc.to_string()).unwrap();

    let out = parse(&run_path(&path, &["--layer", "empty_geometries", "--family", "line"]));
    assert_eq!(out.summary, json!({"read": 4, "written": 1, "skipped": skipped(0, 0, 0, 3)}));
    assert_eq!(out.features[0]["g"]["type"], "LineString");
}
