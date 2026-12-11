# File import

Since 0.8.0 (unreleased). Related: [file export](file-export.md), [datasets](datasets.md), [data sources](data-sources.md) (scheduled imports), [feature history](feature-history.md), [Map Studio](map-studio.md).

## Purpose

Turn a geodata file a user already has (Shapefile, GeoPackage, KML, CSV, Excel, DXF, GeoJSON) into a new hosted dataset or table, with the layer, geometry type and CRS chosen on upload. The result is an ordinary editable dataset; the file is not linked to it afterwards.

## How it works

### Formats

| Upload | Content |
|---|---|
| `.zip` | One or more Shapefiles. Each `.shp` is a layer named after its file stem. |
| `.gpkg` | GeoPackage, one layer per feature table. |
| `.kml`, `.kmz` | KML, plain or zipped. |
| `.csv`, `.xlsx` | Spreadsheets with a header row. Geometry from an X/Y column pair or a WKT/EWKT column, or none (a table). |
| `.dxf` | CAD drawing. |
| `.geojson`, `.json` | GeoJSON. |

- Extensions are compared without case. Any other extension gets 400 before the upload slot is created.
- A DBF without a `.cpg` is read as UTF-8, falling back to Windows-1252 for text that is not valid UTF-8.

### Flow (`routes::fileimports`, `fileimport::*`)

1. `POST /api/imports/files` creates an upload slot (a `file_imports` row) and returns a presigned PUT URL. The browser sends the file straight to object storage. The storage key uses a sanitized file name; the original name is kept for the title and history label.
2. `POST …/{id}/inspect` queues an inspection: the layers, their geometry families with counts, fields, and the CRS the file declares (`.prj`, the GeoPackage SRS, or an EWKT SRID in a CSV). `layer` re-inspects one layer and `s_srs` overrides the CRS.
3. `POST …/{id}/import` queues the import of one layer into a new dataset, with the family to import (`point`, `line` or `polygon`), or as a table without geometry (CSV/XLSX only).
4. The page polls `GET …/{id}` until the job is `ok` or `error`.

Each upload holds at most one queued or running job (409 otherwise). Importing needs `content:create`. Only the uploader can see or act on an upload; anyone else gets 404.

### The `geohub-ingest` child (`apps/ingest`)

- Format parsing runs in a separate binary, `geohub-ingest`, shipped next to `geohub-api` in the API image. It uses terrio (pure Rust, no GDAL).
- The API unpacks the upload into a per-upload work directory under `GEOHUB_INGEST_TMP`, then starts the child with a cleared environment. On Linux the child runs under `RLIMIT_AS` (`GEOHUB_INGEST_MEMORY_MB`) and `RLIMIT_CPU`, and it is killed after `GEOHUB_IMPORT_TIMEOUT_SECS`. It gets `RAYON_NUM_THREADS=2` (the CPU limit counts every thread) and `TMPDIR` set to the work root. A child killed by a resource-limit signal (`SIGABRT`, `SIGKILL`, `SIGXCPU`, `SIGSEGV`, `SIGBUS`) is reported to the user as a file too large or complex to process, not as an internal error.
- The API process marks itself non-dumpable (`PR_SET_DUMPABLE`) at start-up, so the child, which runs as the same user, cannot read the API's environment through `/proc`.
- Unzipping is guarded: entries that escape the directory (zip-slip) and symlinks are rejected, and a zip may hold at most 10,000 entries and 2 GiB unpacked.
- Inspect reads each layer as a stream and keeps only a five-feature sample. Inspect output is one JSON document. Import output is NDJSON features, read with a cap per line and in total (4 GiB).

### Import

- Features stream into `import_staging`, keyed by the upload id. Then one transaction creates the dataset and copies the staged rows into `features`. If the staged count differs from what the child reported writing, nothing is committed.
- Features are reprojected to EPSG:4326 and get new UUIDv4 ids. Z and M are dropped.
- If neither the file nor the request gives a CRS and geometry is imported, the API returns 400. On the page, CSV/XLSX without a declared CRS default to EPSG:4326, which the user can change.
- Coordinates outside ±180/±90 after reprojection are skipped and counted as invalid.
- **Mixed geometry**: the user picks one family. Single and Multi parts count as one family. Other families, GeometryCollections and rows without geometry are skipped and reported as warnings. *Impor jenis lain dari berkas ini* (Import another type from this file) imports another family from the same upload. Lines and polygons become Multi types; points become `Point`, or `MultiPoint` if any part is Multi.
- Field names that are not valid, or repeat another name without case, are renamed `field_<n>`, with a warning each.
- History records the uploading user with `actor_label = "Berkas: <filename>"`.
- At most `GEOHUB_IMPORT_MAX_ROWS` rows per import, and at most `GEOHUB_IMPORT_CONCURRENCY` file jobs at a time, on a semaphore separate from data-source imports.

### Jobs and housekeeping (`fileimport::jobs`)

- A running job beats every 20 s. A job without a heartbeat for 2 minutes (for example after an API restart) is marked `error` with "interrupted; try again", and a retry on the same upload works.
- Hourly housekeeping fails stale jobs and removes uploads older than 24 hours with their objects, also after a successful import.

### UI

- *Workspace → Buat → Impor dari berkas* (Create → Import from file) opens `/workspace/asset/import-file`: upload, pick the layer, the geometry type and the CRS, review fields and warnings, import.
- Map Studio's add-data panel has the same button (`?return=map-studio`). After the import, Map Studio adds the new layer through `?add=<dataset_id>`.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `MAX_UPLOAD_BYTES` | 512 MB | Largest upload (shared with other uploads) |
| `GEOHUB_IMPORT_MAX_ROWS` | 500000 | Rows per import (shared with data sources) |
| `GEOHUB_IMPORT_TIMEOUT_SECS` | 600 | Run timeout (shared with data sources) |
| `GEOHUB_IMPORT_CONCURRENCY` | 2 | File jobs at a time (own semaphore of this size) |
| `GEOHUB_INGEST_TMP` | `/tmp/geohub-ingest` | Work directory root. Compose mounts a 4 GB tmpfs at this path, so keep it. |
| `GEOHUB_INGEST_BIN` | `geohub-ingest` next to `geohub-api` | The child binary |
| `GEOHUB_INGEST_MEMORY_MB` | 1024 | Child address-space limit (Linux) |

## Decisions

- **A child process, not a library call in the API.** A malformed file can exhaust memory or crash a parser; the child is bounded by rlimits and a timeout and cannot take the API down.
- **No GDAL.** terrio keeps the images free of C dependencies. The cost is the formats terrio does not read (see Limits).
- **Staging, then one transaction.** A failed or interrupted run never leaves a half-filled dataset.
- **One geometry family per dataset,** matching the dataset model. Mixed files are imported family by family instead of being rejected.
- **New datasets only.** Appending to or replacing an existing dataset needs key matching, which data sources already do.
- terrio is built with `codegen-units = 16` in the release profile (`Cargo.toml`), so rustc fits on a 4 GB builder.

## Limits

- No File Geodatabase: terrio has no FileGDB driver. Export a `.gdb` to GeoPackage first. A zip may only hold Shapefiles.
- Export is a separate module: [file export](file-export.md).
- No import into an existing dataset.
- Spreadsheets must have a header row.
- A dataset holds at most 300 fields; a file with more fails with a user error.
- Empty geometries are skipped and counted as invalid.
- File size versus child memory (`GEOHUB_INGEST_MEMORY_MB`, default 1024): CSV, GeoJSON (`.geojson`), GeoPackage and unzipped Shapefiles are read as streams, so a file up to the 512 MB upload limit fits. KML, KMZ, DXF, XLSX and `.json` files are parsed whole and need several times their size in memory; past the limit the run fails with a user error. Measured in the API container with the defaults: a 332 MB CSV and a 284 MB GeoJSON (480,000 points each) inspect in 10 s and 6 s and import in 95 s and 80 s.
- No raster files.

## Tests

- **`apps/ingest/tests/inspect.rs` and `read.rs`**, with fixtures in `apps/ingest/tests/fixtures`: every format, several Shapefiles in one zip, Latin-1 DBF without `.cpg`, CSV coordinate checks, mixed geometry.
- **Unit tests** in `apps/api/src/fileimport/`: extensions and key sanitizing, safe unzip, the runner (caps, batches, timeout, missing binary), field renames and geometry modes.
- **E2E** in `apps/api/tests/e2e.rs`: `file_import` (upload, inspect, import, permissions, Unicode file names), `file_import_stale_job_is_failed`, and `file_import_failing_after_staging_leaves_nothing` (a run over `GEOHUB_IMPORT_MAX_ROWS` after batches were staged leaves no dataset and an empty staging table).

## Code

- `apps/api/migrations/0010_file_imports.sql`
- `apps/api/src/fileimport/`, `apps/api/src/routes/fileimports.rs`
- `apps/ingest/`
- `apps/web/src/pages/workspace/ImportFilePage.tsx`, `apps/web/src/services/api/fileImports.ts`
