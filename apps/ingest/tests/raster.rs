//! `geohub-ingest raster` run as a child process: a GeoTIFF in, a COG in EPSG:3857 out.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use terrio::crs::SpatialRef;
use terrio::raster::CrsInfo;
use terrio::{DataType, Raster, RasterConfig, RasterDataset, RasterWriteOptions};

fn workdir(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("raster_{name}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A 64x64 single-band raster near Jakarta in UTM 48S (`epsg`), or without a CRS.
fn fixture(path: &Path, epsg: Option<u32>) {
    let mut r = Raster::new(RasterConfig {
        cols: 64,
        rows: 64,
        bands: 1,
        x_min: 700_000.0,
        y_min: 9_300_000.0,
        cell_size: 10.0,
        cell_size_y: Some(-10.0),
        nodata: -9999.0,
        data_type: DataType::F32,
        crs: epsg.map(CrsInfo::from_epsg).unwrap_or_default(),
        ..RasterConfig::default()
    });
    for row in 0..64isize {
        for col in 0..64isize {
            r.set(0, row, col, (row * 64 + col) as f64).unwrap();
        }
    }
    terrio::write_raster_dataset(&RasterDataset::new(r, true), path.to_str().unwrap(), &RasterWriteOptions::default()).unwrap();
}

fn run(input: &Path, output: &Path, extra: &[&str]) -> (Option<i32>, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_geohub-ingest"))
        .arg("raster")
        .arg(input)
        .arg(output)
        .args(extra)
        .output()
        .expect("geohub-ingest runs");
    (out.status.code(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
}

#[test]
fn converts_to_a_cog_in_web_mercator() {
    let dir = workdir("ok");
    let (src, dst) = (dir.join("in.tif"), dir.join("out.tif"));
    fixture(&src, Some(32748));
    let (code, stdout, stderr) = run(&src, &dst, &[]);
    assert_eq!(code, Some(0), "{stderr}");
    let report: Value = serde_json::from_str(stdout.trim()).unwrap();
    assert_eq!(report["bands"], 1);
    assert_eq!(report["source_epsg"], 32748);
    // The fixture counts 0..4095 across its cells.
    let (min, max) = (report["min"].as_f64().unwrap(), report["max"].as_f64().unwrap());
    assert!(min < 100.0 && max > 3000.0, "{min} {max}");
    let b: Vec<f64> = report["bounds"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    // The fixture is at about 106.8 E, 6.2 S.
    assert!(b[0] > 106.0 && b[2] < 107.5 && b[1] > -6.5 && b[3] < -5.9 && b[0] < b[2] && b[1] < b[3], "{b:?}");
    assert!(terrio::validate_cog(dst.to_str().unwrap(), false).unwrap().is_valid);
    let cog = terrio::open_raster_lazy(dst.to_str().unwrap()).unwrap();
    assert_eq!(cog.crs().epsg, Some(3857));
}

#[test]
fn a_file_without_a_crs_needs_one() {
    let dir = workdir("nocrs");
    let (src, dst) = (dir.join("in.tif"), dir.join("out.tif"));
    fixture(&src, None);
    let (code, _, stderr) = run(&src, &dst, &[]);
    assert_eq!(code, Some(2), "{stderr}");
    assert!(stderr.contains("sistem koordinat"), "{stderr}");
    let (code, _, stderr) = run(&src, &dst, &["--s-srs", "EPSG:32748"]);
    assert_eq!(code, Some(0), "{stderr}");
    assert!(SpatialRef::from_epsg(3857).is_ok());
}

#[test]
fn a_file_that_is_not_a_raster_is_a_user_error() {
    let dir = workdir("junk");
    let (src, dst) = (dir.join("in.tif"), dir.join("out.tif"));
    std::fs::write(&src, b"not a tiff at all").unwrap();
    let (code, _, stderr) = run(&src, &dst, &[]);
    assert_eq!(code, Some(2), "{stderr}");
    assert!(stderr.contains("\"id\""), "{stderr}");
}
