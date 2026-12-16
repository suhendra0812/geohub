//! `geohub-ingest`: reads uploaded vector files for GeoHub's file import, and writes datasets to
//! files for its file export, in pure Rust (terrio).
//!
//! The API runs it as a child process. Exit codes are a contract: `0` on success, `2` on a user
//! error with one JSON line `{"id": ..., "en": ...}` on stderr, anything else on an internal
//! failure (`64` for bad arguments, `1` for output errors, `101` for panics).

mod inspect;
mod model;
mod open;
mod raster;
mod read;
mod write;

use clap::{Parser, Subcommand};
use model::GeometryColumns;
use read::{Failure, Family};
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

#[derive(Parser)]
#[command(name = "geohub-ingest", version, about)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Prints the layers of a file as one JSON document: families, fields, CRS and a sample.
    Inspect {
        /// The uploaded file, or a directory holding an unpacked zip.
        path: PathBuf,
        /// The source CRS of the sample (EPSG:32748, WKT...), overriding the file's own.
        #[arg(long = "s-srs")]
        s_srs: Option<String>,
        /// Only this layer.
        #[arg(long)]
        layer: Option<String>,
    },
    /// Prints the features of one layer as NDJSON in EPSG:4326, `{"g": <geometry>, "p": {...}}`
    /// per line, then a `{"summary": ...}` line.
    Read {
        /// The uploaded file, or a directory holding an unpacked zip.
        path: PathBuf,
        /// The layer, as `inspect` names it.
        #[arg(long)]
        layer: String,
        /// The source CRS (EPSG:32748, WKT...), overriding the file's own. CSV and XLSX
        /// without a declared CRS (an EWKT `SRID=` prefix) default to EPSG:4326.
        #[arg(long = "s-srs")]
        s_srs: Option<String>,
        /// The geometry family to write; features of other families are skipped.
        #[arg(long, value_enum, required_unless_present = "no_geometry")]
        family: Option<Family>,
        /// The X (longitude) column of a CSV or XLSX sheet; a user error on other layers.
        #[arg(long, requires = "y", conflicts_with_all = ["wkt", "no_geometry"])]
        x: Option<String>,
        /// The Y (latitude) column of a CSV or XLSX sheet.
        #[arg(long, requires = "x", conflicts_with_all = ["wkt", "no_geometry"])]
        y: Option<String>,
        /// The WKT column of a CSV or XLSX sheet.
        #[arg(long, conflicts_with = "no_geometry")]
        wkt: Option<String>,
        /// Writes every row, without its geometry.
        #[arg(long = "no-geometry", conflicts_with = "family")]
        no_geometry: bool,
        /// More rows than this is a user error.
        #[arg(long = "max-rows")]
        max_rows: Option<u64>,
    },
    /// Writes a dataset to a file from NDJSON on stdin: a `{"schema": ...}` line, then
    /// `{"g": <geometry in EPSG:4326>, "p": {...}}` per feature. Prints a `{"summary": ...}` line.
    Write(write::WriteArgs),
    /// Converts a raster to a Cloud Optimized GeoTIFF in EPSG:3857 and prints a `{...}` report.
    Raster(raster::RasterArgs),
}

/// Exit code of a user error.
const USER_ERROR: u8 = 2;
/// Exit code of invalid arguments: the caller's bug, not the user's.
const USAGE_ERROR: u8 = 64;

fn main() -> ExitCode {
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        Err(e) => {
            let _ = e.print();
            return if e.use_stderr() { ExitCode::from(USAGE_ERROR) } else { ExitCode::SUCCESS };
        }
    };
    let result = match cli.command {
        Command::Inspect { path, s_srs, layer } => {
            inspect::inspect(&path, s_srs.as_deref(), layer.as_deref()).map_err(Failure::User).and_then(|doc| print_json(&doc))
        }
        Command::Read { path, layer, s_srs, family, x, y, wkt, no_geometry: _, max_rows } => {
            let request = read::Request { path, layer, s_srs, family, columns: GeometryColumns { x, y, wkt }, max_rows };
            read::read(&request, &mut std::io::BufWriter::new(std::io::stdout().lock()))
        }
        Command::Write(args) => write::run(args, std::io::stdin().lock(), std::io::BufWriter::new(std::io::stdout().lock())),
        Command::Raster(args) => raster::run(args),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(Failure::User(e)) => {
            eprintln!("{}", serde_json::to_string(&e).expect("a UserError serializes"));
            ExitCode::from(USER_ERROR)
        }
        Err(Failure::Output(e)) => {
            eprintln!("geohub-ingest: cannot write output: {e}");
            ExitCode::FAILURE
        }
    }
}

/// Prints one JSON document and a newline.
fn print_json(doc: &impl serde::Serialize) -> Result<(), Failure> {
    let mut out = std::io::stdout().lock();
    serde_json::to_writer(&mut out, doc).map_err(std::io::Error::from)?;
    writeln!(out)?;
    Ok(())
}
