//! `geohub-ingest write` run as a child process, as the API runs it: NDJSON on stdin, files out,
//! read back with terrio.

use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use terrio::{FieldValue, Geometry, Layer, VectorOpenOptions};

/// A fresh directory for one test's output.
fn workdir(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("write_{name}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

struct Run {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

/// Runs `write` with `lines` (the schema line, then the features) on stdin.
fn run(format: &str, out: &Path, t_srs: Option<&str>, lines: &[Value]) -> Run {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_geohub-ingest"));
    cmd.arg("write").arg(format!("--format={format}")).arg(format!("--out={}", out.display())).arg("--layer-name=Jalan Kota");
    if let Some(t) = t_srs {
        cmd.arg(format!("--t-srs={t}"));
    }
    let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("geohub-ingest runs");
    let mut input = String::new();
    for l in lines {
        input.push_str(&l.to_string());
        input.push('\n');
    }
    let mut stdin = child.stdin.take().unwrap();
    // A refusal may exit before reading everything: a broken pipe is fine then.
    let _ = stdin.write_all(input.as_bytes());
    drop(stdin);
    let out = child.wait_with_output().unwrap();
    Run {
        code: out.status.code(),
        stdout: String::from_utf8(out.stdout).expect("utf-8 stdout"),
        stderr: String::from_utf8(out.stderr).expect("utf-8 stderr"),
    }
}

/// The summary of a successful run.
fn summary(r: &Run) -> Value {
    assert_eq!(r.code, Some(0), "write failed: {}", r.stderr);
    let lines: Vec<&str> = r.stdout.lines().collect();
    assert_eq!(lines.len(), 1, "stdout: {}", r.stdout);
    let v: Value = serde_json::from_str(lines[0]).expect("JSON summary");
    v["summary"].clone()
}

/// The `{"id", "en"}` of a user error (exit 2).
fn user_error(r: &Run) -> Value {
    assert_eq!(r.code, Some(2), "stdout: {} stderr: {}", r.stdout, r.stderr);
    let lines: Vec<&str> = r.stderr.lines().collect();
    assert_eq!(lines.len(), 1, "stderr: {}", r.stderr);
    let v: Value = serde_json::from_str(lines[0]).expect("stderr is JSON");
    assert!(v["id"].as_str().is_some_and(|s| !s.is_empty()) && v["en"].as_str().is_some_and(|s| !s.is_empty()), "{v}");
    v
}

fn schema(fields: Value, geometry: Value, display: bool, count: u64, profile_fields: Value) -> Value {
    json!({"schema": {"fields": fields, "geometry": geometry, "display": display,
        "profile": {"count": count, "bbox": null, "has_z": false, "fields": profile_fields}}})
}

fn point(x: f64, y: f64) -> Value {
    json!({"type": "Point", "coordinates": [x, y]})
}

fn feature(g: Value, p: Value) -> Value {
    json!({"g": g, "p": p})
}

fn layer(path: &Path) -> Layer {
    let ds = terrio::open_vector(path.to_str().unwrap(), &VectorOpenOptions::default()).expect("terrio reads the output");
    assert_eq!(ds.layers.len(), 1);
    ds.layers.into_iter().next().unwrap()
}

fn field_names(l: &Layer) -> Vec<String> {
    l.schema.fields().iter().map(|f| f.name.clone()).collect()
}

fn value<'a>(l: &'a Layer, row: usize, name: &str) -> &'a FieldValue {
    let i = l.schema.field_index(name).unwrap_or_else(|| panic!("no field {name} in {:?}", field_names(l)));
    &l.features[row].attributes[i]
}

fn first_xy(g: &Geometry) -> (f64, f64) {
    match g {
        Geometry::Point(c) => (c.x, c.y),
        Geometry::MultiPoint(cs) | Geometry::LineString(cs) => (cs[0].x, cs[0].y),
        Geometry::MultiLineString(ls) => (ls[0][0].x, ls[0][0].y),
        Geometry::Polygon { exterior, .. } => (exterior.0[0].x, exterior.0[0].y),
        Geometry::MultiPolygon(ps) => (ps[0].0 .0[0].x, ps[0].0 .0[0].y),
        Geometry::GeometryCollection(gs) => first_xy(&gs[0]),
    }
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

const KENARI: &str = "Jalan Kenari – Blok ä";

#[test]
fn shp_utf8_roundtrip() {
    let dir = workdir("shp_utf8");
    let lines = [
        schema(json!([{"name": "nama", "type": "text"}]), json!("Point"), false, 1, json!({"nama": {"max_bytes": KENARI.len()}})),
        feature(point(106.8, -6.2), json!({"nama": KENARI})),
    ];
    let s = summary(&run("shp", &dir.join("jalan.shp"), None, &lines));
    assert_eq!(s["written"], 1);
    let mut files = strings(&s["files"]);
    files.sort();
    assert_eq!(files, ["fields.txt", "jalan.cpg", "jalan.dbf", "jalan.prj", "jalan.shp", "jalan.shx"]);
    assert_eq!(std::fs::read_to_string(dir.join("jalan.cpg")).unwrap(), "UTF-8");
    let l = layer(&dir.join("jalan.shp"));
    assert_eq!(value(&l, 0, "nama"), &FieldValue::Text(KENARI.into()));
}

#[test]
fn shp_long_names_unique_and_mapped() {
    let dir = workdir("shp_names");
    let lines = [
        schema(
            json!([{"name": "nama_jalan_utama", "type": "text"}, {"name": "nama_jalan_lama", "type": "text"}, {"name": "lebar", "type": "decimal"}]),
            json!("MultiLineString"),
            false,
            1,
            json!({"nama_jalan_utama": {"max_bytes": 6}, "nama_jalan_lama": {"max_bytes": 4}, "lebar": {"max_bytes": 3}}),
        ),
        feature(
            json!({"type": "LineString", "coordinates": [[106.8, -6.2], [106.81, -6.21]]}),
            json!({"nama_jalan_utama": "Kenari", "nama_jalan_lama": "Lama", "lebar": 7.5}),
        ),
    ];
    let s = summary(&run("shp", &dir.join("jalan.shp"), None, &lines));
    let mapping = std::fs::read_to_string(dir.join("fields.txt")).unwrap();
    assert_eq!(mapping, "nama_jalan_utama\tnama_jalan\nnama_jalan_lama\tnama_jal_1\nlebar\tlebar\n");
    let l = layer(&dir.join("jalan.shp"));
    let names = field_names(&l);
    assert_eq!(names, ["nama_jalan", "nama_jal_1", "lebar"]);
    assert!(names.iter().all(|n| n.len() <= 10));
    assert_ne!(names[0], names[1]);
    assert_eq!(value(&l, 0, "nama_jalan"), &FieldValue::Text("Kenari".into()));
    assert_eq!(value(&l, 0, "nama_jal_1"), &FieldValue::Text("Lama".into()));
    let warnings = strings(&s["warnings"]);
    assert!(warnings.iter().any(|w| w.contains("nama_jalan_lama") && w.contains("nama_jal_1")), "{warnings:?}");
}

#[test]
fn shp_text_over_254_truncated_with_warning() {
    let dir = workdir("shp_long_text");
    let long = "ä".repeat(150); // 300 bytes
    let lines = [
        schema(json!([{"name": "catatan", "type": "text"}]), json!("Point"), false, 2, json!({"catatan": {"max_bytes": 300}})),
        feature(point(106.8, -6.2), json!({"catatan": long})),
        feature(point(106.9, -6.3), json!({"catatan": "pendek"})),
    ];
    let s = summary(&run("shp", &dir.join("catatan.shp"), None, &lines));
    let l = layer(&dir.join("catatan.shp"));
    // 254 bytes cut at a character boundary: 127 two-byte characters.
    assert_eq!(value(&l, 0, "catatan"), &FieldValue::Text("ä".repeat(127)));
    assert_eq!(value(&l, 1, "catatan"), &FieldValue::Text("pendek".into()));
    let warnings = strings(&s["warnings"]);
    assert!(warnings.iter().any(|w| w.contains("254") && w.contains('1')), "{warnings:?}");
}

#[test]
fn shp_refuses_mixed_geometry() {
    let dir = workdir("shp_mixed");
    let lines = [
        schema(json!([]), json!("Geometry"), false, 2, json!({})),
        feature(point(106.8, -6.2), json!({})),
        feature(json!({"type": "LineString", "coordinates": [[106.8, -6.2], [106.81, -6.21]]}), json!({})),
    ];
    user_error(&run("shp", &dir.join("campur.shp"), None, &lines));
}

#[test]
fn shp_refuses_table() {
    let dir = workdir("shp_table");
    let lines = [
        schema(json!([{"name": "nama", "type": "text"}]), Value::Null, false, 1, json!({"nama": {"max_bytes": 1}})),
        feature(Value::Null, json!({"nama": "a"})),
    ];
    user_error(&run("shp", &dir.join("tabel.shp"), None, &lines));
}

#[test]
fn gpkg_table_roundtrip() {
    let dir = workdir("gpkg_table");
    let fields = json!([
        {"name": "nama", "type": "text"},
        {"name": "jumlah", "type": "integer"},
        {"name": "luas", "type": "decimal"},
        {"name": "aktif", "type": "boolean"},
        {"name": "tanggal", "type": "date"}
    ]);
    let profile = json!({"nama": {"max_bytes": KENARI.len()}, "jumlah": {"max_bytes": 3, "min_int": -5, "max_int": 120},
        "luas": {"max_bytes": 4}, "aktif": {"max_bytes": 5}, "tanggal": {"max_bytes": 10}});
    let lines = [
        schema(fields, Value::Null, false, 2, profile),
        feature(Value::Null, json!({"nama": KENARI, "jumlah": 120, "luas": 1.25, "aktif": true, "tanggal": "2024-05-01"})),
        feature(Value::Null, json!({"nama": null, "jumlah": -5, "luas": null, "aktif": false, "tanggal": null})),
    ];
    let s = summary(&run("gpkg", &dir.join("tabel.gpkg"), None, &lines));
    assert_eq!(s["written"], 2);
    assert_eq!(strings(&s["files"]), ["tabel.gpkg"]);
    let l = layer(&dir.join("tabel.gpkg"));
    assert_eq!(l.name, "Jalan Kota");
    assert!(l.features.iter().all(|f| f.geometry.is_none()));
    assert_eq!(value(&l, 0, "nama"), &FieldValue::Text(KENARI.into()));
    assert_eq!(value(&l, 0, "jumlah"), &FieldValue::Integer(120));
    assert_eq!(value(&l, 1, "jumlah"), &FieldValue::Integer(-5));
    assert_eq!(value(&l, 0, "luas"), &FieldValue::Float(1.25));
    assert_eq!(value(&l, 0, "aktif").as_bool(), Some(true));
    assert_eq!(value(&l, 1, "aktif").as_bool(), Some(false));
    assert_eq!(value(&l, 0, "tanggal").as_str(), Some("2024-05-01"));
    assert!(value(&l, 1, "nama").is_null() && value(&l, 1, "tanggal").is_null());
}

#[test]
fn gpkg_reprojects_to_32748() {
    let dir = workdir("gpkg_utm");
    let lines = [schema(json!([]), json!("Point"), false, 1, json!({})), feature(point(106.8, -6.2), json!({}))];
    summary(&run("gpkg", &dir.join("titik.gpkg"), Some("EPSG:32748"), &lines));
    let l = layer(&dir.join("titik.gpkg"));
    assert_eq!(terrio::crs::SpatialRef::from_layer(&l).epsg, Some(32748));
    let (x, y) = first_xy(l.features[0].geometry.as_ref().unwrap());
    // EPSG:4326 (106.8, -6.2) in UTM zone 48S, from the Krüger series.
    assert!((x - 699_163.39).abs() < 1.0 && (y - 9_314_348.96).abs() < 1.0, "({x}, {y})");
}

#[test]
fn kml_forces_4326_and_names() {
    let dir = workdir("kml");
    let fields = json!([{"name": "kode", "type": "text", "alias": "Kode Pos"}, {"name": "Nama", "type": "text"}, {"name": "jumlah", "type": "integer"}]);
    let profile = json!({"kode": {"max_bytes": 3}, "Nama": {"max_bytes": 5}, "jumlah": {"max_bytes": 1, "min_int": 3, "max_int": 3}});
    let lines = [
        schema(fields, json!("Point"), true, 2, profile),
        feature(point(106.8, -6.2), json!({"kode": "A01", "Nama": "Pos A", "jumlah": 3})),
        feature(point(106.9, -6.3), json!({"kode": "A02", "Nama": null, "jumlah": null})),
    ];
    summary(&run("kml", &dir.join("pos.kml"), Some("EPSG:32748"), &lines));
    let l = layer(&dir.join("pos.kml"));
    let (x, y) = first_xy(l.features[0].geometry.as_ref().unwrap());
    assert!((x - 106.8).abs() < 1e-9 && (y + 6.2).abs() < 1e-9, "({x}, {y})");
    assert_eq!(value(&l, 0, "Name").as_str(), Some("Pos A"));
    // Without a name, the feature's number.
    assert_eq!(value(&l, 1, "Name").as_str(), Some("2"));
    assert_eq!(value(&l, 0, "Kode Pos").as_str(), Some("A01"));
    assert!(!field_names(&l).iter().any(|n| n == "Nama"), "{:?}", field_names(&l));
}

#[test]
fn csv_points_xy_and_bom() {
    let dir = workdir("csv_points");
    let fields = json!([{"name": "nama", "type": "text", "alias": "Nama Jalan"}, {"name": "aktif", "type": "boolean"}]);
    let lines = [
        schema(fields, json!("Point"), true, 2, json!({"nama": {"max_bytes": KENARI.len()}, "aktif": {"max_bytes": 5}})),
        feature(point(106.8, -6.2), json!({"nama": KENARI, "aktif": true})),
        feature(point(106.9, -6.3), json!({"nama": null, "aktif": false})),
    ];
    let s = summary(&run("csv", &dir.join("titik.csv"), None, &lines));
    assert_eq!(s["written"], 2);
    let bytes = std::fs::read(dir.join("titik.csv")).unwrap();
    assert_eq!(&bytes[..3], b"\xEF\xBB\xBF", "a UTF-8 BOM");
    let text = String::from_utf8(bytes[3..].to_vec()).unwrap();
    let rows: Vec<&str> = text.lines().collect();
    assert_eq!(rows, ["x,y,Nama Jalan,aktif", &format!("106.8,-6.2,{KENARI},1"), "106.9,-6.3,,0"]);
}

#[test]
fn csv_lines_wkt() {
    let dir = workdir("csv_lines");
    let lines = [
        schema(json!([{"name": "nama", "type": "text"}]), json!("MultiLineString"), false, 1, json!({"nama": {"max_bytes": 1}})),
        feature(json!({"type": "MultiLineString", "coordinates": [[[106.8, -6.2], [106.81, -6.21]]]}), json!({"nama": "a"})),
    ];
    summary(&run("csv", &dir.join("garis.csv"), None, &lines));
    let text = std::fs::read_to_string(dir.join("garis.csv")).unwrap();
    let text = text.strip_prefix('\u{feff}').expect("a BOM");
    let rows: Vec<&str> = text.lines().collect();
    assert_eq!(rows[0], "wkt,nama");
    assert!(rows[1].starts_with("\"MULTILINESTRING") && rows[1].ends_with(",a"), "{}", rows[1]);
    assert!(rows[1].contains("106.8 -6.2"), "{}", rows[1]);
}

#[test]
fn xlsx_row_limit() {
    let dir = workdir("xlsx_limit");
    let lines = [
        schema(json!([{"name": "nama", "type": "text"}]), Value::Null, true, 1_048_576, json!({"nama": {"max_bytes": 1}})),
        feature(Value::Null, json!({"nama": "a"})),
    ];
    let e = user_error(&run("xlsx", &dir.join("tabel.xlsx"), None, &lines));
    assert_eq!(e["id"], "terlalu banyak baris untuk Excel; gunakan CSV");
}

#[test]
fn xlsx_points_roundtrip() {
    let dir = workdir("xlsx_points");
    let fields = json!([{"name": "nama", "type": "text", "alias": "Nama"}]);
    let lines = [
        schema(fields, json!("Point"), true, 1, json!({"nama": {"max_bytes": KENARI.len()}})),
        feature(point(106.8, -6.2), json!({"nama": KENARI})),
    ];
    summary(&run("xlsx", &dir.join("titik.xlsx"), None, &lines));
    let l = layer(&dir.join("titik.xlsx"));
    assert_eq!(value(&l, 0, "Nama"), &FieldValue::Text(KENARI.into()));
    assert_eq!(value(&l, 0, "x").as_f64(), Some(106.8));
    assert_eq!(value(&l, 0, "y").as_f64(), Some(-6.2));
}

#[test]
fn dxf_drops_attributes_with_warning() {
    let dir = workdir("dxf");
    let lines = [
        schema(json!([{"name": "nama", "type": "text"}]), json!("MultiLineString"), false, 2, json!({"nama": {"max_bytes": 1}})),
        feature(json!({"type": "LineString", "coordinates": [[106.8, -6.2], [106.81, -6.21]]}), json!({"nama": "a"})),
        feature(json!({"type": "MultiLineString", "coordinates": [[[106.9, -6.3], [106.91, -6.31]]]}), json!({"nama": "b"})),
    ];
    let s = summary(&run("dxf", &dir.join("garis.dxf"), Some("EPSG:32748"), &lines));
    assert_eq!(s["written"], 2);
    assert!(strings(&s["warnings"]).iter().any(|w| w == "atribut tidak disertakan dalam DXF"), "{s}");
    let l = layer(&dir.join("garis.dxf"));
    assert!(!field_names(&l).iter().any(|n| n == "nama"));
    assert!(!l.features.is_empty());
    let (x, y) = first_xy(l.features[0].geometry.as_ref().unwrap());
    assert!((x - 699_163.39).abs() < 2_000.0 && (y - 9_314_348.96).abs() < 2_000.0, "metres: ({x}, {y})");
}

#[test]
fn date_with_time_written_as_text_in_shp() {
    let dir = workdir("shp_datetime");
    let lines = [
        schema(json!([{"name": "dibuat", "type": "date"}]), json!("Point"), false, 2, json!({"dibuat": {"max_bytes": 19}})),
        feature(point(106.8, -6.2), json!({"dibuat": "2024-05-01T10:30:00"})),
        feature(point(106.9, -6.3), json!({"dibuat": "2024-05-02"})),
    ];
    summary(&run("shp", &dir.join("waktu.shp"), None, &lines));
    let l = layer(&dir.join("waktu.shp"));
    assert_eq!(value(&l, 0, "dibuat"), &FieldValue::Text("2024-05-01T10:30:00".into()));
    assert_eq!(value(&l, 1, "dibuat"), &FieldValue::Text("2024-05-02".into()));
}

/// 200k points through the GeoPackage writer: the child's peak memory stays far below what
/// holding every feature would take, as `FeatureWriter` streams them with the given profile.
#[cfg(target_os = "linux")]
#[test]
fn streams_without_buffering() {
    use std::io::{BufRead, BufReader};
    const N: u64 = 200_000;
    let dir = workdir("stream");
    let out = dir.join("banyak.gpkg");
    let mut child = Command::new(env!("CARGO_BIN_EXE_geohub-ingest"))
        .arg("write")
        .arg("--format=gpkg")
        .arg(format!("--out={}", out.display()))
        .arg("--layer-name=banyak")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    let pid = child.id();
    let mut stdin = child.stdin.take().unwrap();
    let writer = std::thread::spawn(move || {
        let mut w = std::io::BufWriter::new(&mut stdin);
        let profile = json!({"keterangan": {"max_bytes": 60}, "nomor": {"max_bytes": 6, "min_int": 0, "max_int": N - 1}});
        let fields = json!([{"name": "keterangan", "type": "text"}, {"name": "nomor", "type": "integer"}]);
        writeln!(w, "{}", schema(fields, json!("Point"), false, N, profile)).unwrap();
        for i in 0..N {
            let x = 106.0 + (i % 1000) as f64 / 1000.0;
            let y = -6.0 - (i / 1000) as f64 / 1000.0;
            let p = json!({"keterangan": format!("titik nomor {i:06} di jalan yang cukup panjang namanya"), "nomor": i});
            writeln!(w, "{}", feature(point(x, y), p)).unwrap();
        }
        w.flush().unwrap();
    });
    // The peak resident set (VmHWM, kB) while the child runs.
    let hwm = move || -> Option<u64> {
        let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
        status.lines().find_map(|l| l.strip_prefix("VmHWM:")).and_then(|v| v.trim().trim_end_matches("kB").trim().parse().ok())
    };
    let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let poller = {
        let done = done.clone();
        std::thread::spawn(move || {
            let mut peak = 0;
            while !done.load(std::sync::atomic::Ordering::Relaxed) {
                peak = peak.max(hwm().unwrap_or(0));
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            peak
        })
    };
    let mut line = String::new();
    BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
    let last = hwm().unwrap_or(0);
    done.store(true, std::sync::atomic::Ordering::Relaxed);
    let peak = poller.join().unwrap().max(last);
    writer.join().unwrap();
    assert!(child.wait().unwrap().success());
    let summary: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(summary["summary"]["written"], N);
    assert!(peak > 0, "VmHWM was read");
    assert!(peak < 300 * 1024, "peak RSS {peak} kB");
}
