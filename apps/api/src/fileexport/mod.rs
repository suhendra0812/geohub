//! File export: a dataset, as the caller may read it, written to a file by `geohub-ingest write`.

pub mod jobs;
pub mod source;

use std::str::FromStr;

/// An export file format.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Shp,
    Gpkg,
    Kml,
    Csv,
    Xlsx,
    Dxf,
}

impl FromStr for Format {
    type Err = ();

    fn from_str(s: &str) -> Result<Self, ()> {
        Ok(match s {
            "shp" => Format::Shp,
            "gpkg" => Format::Gpkg,
            "kml" => Format::Kml,
            "csv" => Format::Csv,
            "xlsx" => Format::Xlsx,
            "dxf" => Format::Dxf,
            _ => return Err(()),
        })
    }
}

impl Format {
    pub fn as_str(self) -> &'static str {
        match self {
            Format::Shp => "shp",
            Format::Gpkg => "gpkg",
            Format::Kml => "kml",
            Format::Csv => "csv",
            Format::Xlsx => "xlsx",
            Format::Dxf => "dxf",
        }
    }

    /// The downloaded file's extension: a Shapefile is several files, zipped.
    pub fn extension(self) -> &'static str {
        match self {
            Format::Shp => "zip",
            other => other.as_str(),
        }
    }

    /// Formats read by people (labels and aliases) rather than by GIS software (codes and names).
    pub fn uses_display_values(self) -> bool {
        matches!(self, Format::Kml | Format::Csv | Format::Xlsx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_round_trip() {
        for f in [Format::Shp, Format::Gpkg, Format::Kml, Format::Csv, Format::Xlsx, Format::Dxf] {
            assert_eq!(f.as_str().parse::<Format>(), Ok(f));
        }
        assert!("geojson".parse::<Format>().is_err());
        assert_eq!(Format::Shp.extension(), "zip");
        assert!(Format::Csv.uses_display_values() && !Format::Gpkg.uses_display_values());
    }
}
