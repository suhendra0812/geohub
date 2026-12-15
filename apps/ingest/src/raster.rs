//! `raster`: turns an uploaded raster into a Cloud Optimized GeoTIFF in EPSG:3857, the one layout
//! and projection the map's COG protocol reads, and prints what the API records about it.

use crate::model::UserError;
use crate::read::Failure;
use serde::Serialize;
use std::path::PathBuf;
use terrio::crs::SpatialRef;
use terrio::ops::warp::{warp_to_path, WarpOptions};
use terrio::{open_raster_lazy, RasterWriteOptions};

#[derive(clap::Args)]
pub struct RasterArgs {
    /// The uploaded raster (GeoTIFF, COG...).
    pub input: PathBuf,
    /// Where to write the COG.
    pub output: PathBuf,
    /// The source CRS (EPSG:32748, WKT...), when the file declares none.
    #[arg(long = "s-srs")]
    pub s_srs: Option<String>,
}

/// What `raster` prints: the COG's size and extent, and the CRS it came from.
#[derive(Debug, Serialize)]
pub struct Report {
    pub width: usize,
    pub height: usize,
    pub bands: usize,
    pub data_type: String,
    pub nodata: Option<f64>,
    /// `[west, south, east, north]` in EPSG:4326.
    pub bounds: [f64; 4],
    /// The EPSG code the upload declared, when it has one.
    pub source_epsg: Option<u32>,
    pub overviews: usize,
    /// Approximate range of the first band, for the map's color ramp; `None` when it has no valid pixels.
    pub min: Option<f64>,
    pub max: Option<f64>,
}

pub fn run(args: RasterArgs) -> Result<(), Failure> {
    let input = args.input.to_string_lossy().into_owned();
    let output = args.output.to_string_lossy().into_owned();
    let unreadable = |e: terrio::Error| {
        Failure::User(UserError::new(format!("Berkas raster tidak bisa dibaca: {e}"), format!("The raster file cannot be read: {e}")))
    };

    let source = open_raster_lazy(&input).map_err(unreadable)?;
    let declared = source.crs();
    let source_epsg = declared.epsg;
    let src_srs = match (&args.s_srs, declared.is_unknown()) {
        (Some(s), _) => Some(
            SpatialRef::parse(s)
                .map_err(|e| Failure::User(UserError::new(format!("CRS sumber tidak valid: {e}"), format!("Invalid source CRS: {e}"))))?,
        ),
        (None, true) => {
            return Err(Failure::User(UserError::new(
                "Berkas tidak punya sistem koordinat; pilih CRS sumbernya.",
                "The file declares no coordinate system; choose its source CRS.",
            )))
        }
        (None, false) => None,
    };
    drop(source);

    let options = WarpOptions { src_srs, dst_srs: Some(SpatialRef::from_epsg(3857).map_err(unreadable)?), ..WarpOptions::default() };
    let write = RasterWriteOptions {
        driver: Some(terrio::formats::RasterDriver::Cog),
        compression: Some("DEFLATE".into()),
        ..RasterWriteOptions::default()
    };
    warp_to_path(&[input], &options, &output, &write).map_err(unreadable)?;

    let check = terrio::validate_cog(&output, false).map_err(unreadable)?;
    if !check.is_valid {
        return Err(Failure::Output(std::io::Error::other(format!("output is not a COG: {}", check.errors.join("; ")))));
    }
    let mut cog = open_raster_lazy(&output).map_err(unreadable)?;
    let range = cog.approx_min_max(1).ok().flatten();
    let [x0, dx, _, y0, _, dy] = cog.geo_transform();
    let (x1, y1) = (x0 + dx * cog.width() as f64, y0 + dy * cog.height() as f64);
    let (west, north) = to_wgs84(x0, y0);
    let (east, south) = to_wgs84(x1, y1);
    let report = Report {
        width: cog.width(),
        height: cog.height(),
        bands: cog.band_count(),
        data_type: format!("{:?}", cog.data_type()),
        nodata: cog.nodata(),
        bounds: [west, south, east, north],
        source_epsg,
        overviews: cog.overviews().len(),
        min: range.map(|r| r.0),
        max: range.map(|r| r.1),
    };
    crate::print_json(&report)
}

/// Web Mercator metres to degrees; the poles are clamped to the Web Mercator limit.
fn to_wgs84(x: f64, y: f64) -> (f64, f64) {
    const R: f64 = 6_378_137.0;
    let lon = (x / R).to_degrees().clamp(-180.0, 180.0);
    let lat = (2.0 * (y / R).exp().atan() - std::f64::consts::FRAC_PI_2).to_degrees().clamp(-85.06, 85.06);
    (lon, lat)
}

#[cfg(test)]
mod tests {
    use super::to_wgs84;

    #[test]
    fn mercator_round_numbers() {
        let (lon, lat) = to_wgs84(0.0, 0.0);
        assert!(lon.abs() < 1e-9 && lat.abs() < 1e-9);
        let (lon, lat) = to_wgs84(20_037_508.342_789_244, 0.0);
        assert!((lon - 180.0).abs() < 1e-9 && lat.abs() < 1e-9);
        // Jakarta, 106.8456 E and 6.2088 S, through the forward projection.
        const R: f64 = 6_378_137.0;
        let (x, y) = (106.8456_f64.to_radians() * R, R * (std::f64::consts::FRAC_PI_4 + (-6.2088_f64).to_radians() / 2.0).tan().ln());
        let (lon, lat) = to_wgs84(x, y);
        assert!((lon - 106.8456).abs() < 1e-9 && (lat + 6.2088).abs() < 1e-9, "{lon} {lat}");
    }
}
