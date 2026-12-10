//! `geohub-ingest`: reads uploaded vector files for GeoHub's file import, in pure Rust (terrio).
//!
//! The API runs it as a child process. Exit codes are a contract: `0` on success, `2` on a user
//! error with one JSON line `{"id": ..., "en": ...}` on stderr, anything else on an internal
//! failure (`64` for bad arguments, `1` for output errors, `101` for panics).

mod inspect;
mod model;
mod open;

use clap::{Parser, Subcommand};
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
        Command::Inspect { path, s_srs, layer } => inspect::inspect(&path, s_srs.as_deref(), layer.as_deref()),
    };
    match result {
        Ok(doc) => {
            let mut out = std::io::stdout().lock();
            match serde_json::to_writer(&mut out, &doc).map_err(std::io::Error::from).and_then(|()| writeln!(out)) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("geohub-ingest: cannot write output: {e}");
                    ExitCode::FAILURE
                }
            }
        }
        Err(e) => {
            eprintln!("{}", serde_json::to_string(&e).expect("a UserError serializes"));
            ExitCode::from(USER_ERROR)
        }
    }
}
