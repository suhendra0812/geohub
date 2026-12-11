# File export

Since 0.8.0 (unreleased). Related: [file import](file-import.md), [datasets](datasets.md), [access control](access-control.md).

## Purpose

Let a signed-in user take a dataset out of GeoHub as a file (Shapefile, GeoPackage, KML, CSV, Excel, DXF) in the CRS they need, holding exactly the rows and fields they may read.

## How it works

### Formats

| `format` | File | Values | CRS |
|---|---|---|---|
| `shp` | `<title>.zip`: `.shp/.shx/.dbf/.prj/.cpg` and `fields.txt` | codes and field names | chosen |
| `gpkg` | `<title>.gpkg` | codes and field names | chosen |
| `kml` | `<title>.kml` | labels and aliases | always EPSG:4326 |
| `csv` | `<title>.csv`, UTF-8 with BOM | labels and aliases | chosen |
| `xlsx` | `<title>.xlsx` | labels and aliases | chosen |
| `dxf` | `<title>.dxf`, geometry only | — | chosen (page default EPSG:32748) |

- **CRS**: `EPSG:4326` by default; the page offers `EPSG:4326`, `EPSG:32748` and any `EPSG:<code>`. Tables ignore it.
- **Display values**: for CSV, Excel and KML, coded-domain values become their labels (a value outside the domain stays as is) and columns are named by their alias. GIS formats keep codes and names.
- **CSV/Excel geometry**: points as `x`,`y` columns, lines and polygons as a `wkt` column, tables without geometry columns.
- **KML**: the placemark name is the first text field named `nama`, `name` or `title`, else the feature number.
- **Shapefile**: field names are cut to 10 bytes and kept unique; `fields.txt` maps each original name to its Shapefile name (`original<TAB>shapefile`). Text over 254 bytes is cut with a warning. A date holding a time is written as text. `.shp`/`.dbf` over 2 GB fail with "berkas Shapefile melebihi 2 GB; gunakan GeoPackage". Mixed geometry families and tables are refused (also for DXF).
- **Excel**: more than 1,048,575 rows fails with "terlalu banyak baris untuk Excel; gunakan CSV".
- A field whose values do not fit its declared type is exported as text, and properties not in the schema are exported as text when the user may read every field; both add a warning.

### Flow (`routes::fileexports`, `fileexport::*`)

1. `POST /api/assets/{id}/exports` with `{format, crs?}` queues a job and returns 202 `{id}`. 400 for a bad format or CRS, or Shapefile/DXF on a table; 404 when the user cannot read the dataset; 429 "tunggu ekspor sebelumnya selesai" when the user already has 3 exports queued or running.
2. The page polls `GET /api/exports/{id}`: status, `progress_done`/`progress_total`, feature count, warnings, file name and size.
3. `GET /api/exports/{id}/download` redirects (302) to a short-lived presigned URL that names the file. 409 while not `ok`.

Exports need a signed-in user. Only the requester sees an export; anyone else gets 404, also after it expired (24 h).

### The job (`fileexport::jobs`, `fileexport::source`)

- The job takes one of the import permits (`GEOHUB_IMPORT_CONCURRENCY`) and the import timeout, and runs the same `geohub-ingest` child sandbox as [file import](file-import.md), with the subcommand `write`.
- It opens a `REPEATABLE READ, READ ONLY` transaction. `source::profile` counts the visible rows and measures each field (longest value in bytes, integer range, geometry families); `source::stream` then pipes a schema line and the features as NDJSON into the child's stdin, paging by `seq`. Both read the same snapshot, so edits during an export do not reach the file.
- Row and column policies are applied in SQL, as for every other read: hidden rows are never selected, and only readable schema fields are written.
- Scratch files go to a work directory under `GEOHUB_EXPORT_TMP` (disk-backed; compose mounts the `export-tmp` volume), removed whatever the outcome. On Linux the job first checks the free space.
- The file is uploaded to `exports/<org>/<export id>/<file>`; nothing is uploaded when the job fails.
- Heartbeat, stale handling ("pemrosesan terhenti; coba lagi") and hourly housekeeping work as for file import: finished exports and their files are removed after 24 hours.

### Access changes after an export

Each export stores a fingerprint of the dataset's policies and schema at snapshot time. A download is refused with 410 "kebijakan berubah; ekspor ulang" when the fingerprint changed or the user can no longer read the dataset, since the file may hold rows or fields that are now hidden. The page then offers *Ekspor ulang*.

### Audit

`export.file.requested`, `export.file.ok`, `export.file.error` and `export.file.downloaded`, each on the dataset with the format, CRS and count. No file content is logged.

### UI

*Ekspor* (Export) on a dataset's page, for signed-in users: format (unavailable ones are disabled with the reason), CRS, progress ("12.000 / 480.000 fitur"), then *Unduh* with the warnings and size.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `GEOHUB_EXPORT_TMP` | `<temp dir>/geohub-export` | Scratch root, created at start-up. Compose sets `/var/tmp/geohub-export` on the `export-tmp` volume. |
| `GEOHUB_IMPORT_CONCURRENCY` | 2 | Shared with file import |
| `GEOHUB_IMPORT_TIMEOUT_SECS` | 600 | Shared with file import |

## Decisions

- **A background job, not a streamed response.** Large exports outlive a request, and the job gives progress, retries and one snapshot.
- **Profile, then stream.** The profile lets terrio's writers stream Shapefile, GeoPackage and CSV with fixed column widths, so memory stays flat.
- **Labels for people, codes for GIS.** Spreadsheets and KML are read by people; Shapefile, GeoPackage and DXF go back into GIS software, where codes keep joins working.
- **Refuse stale downloads** rather than re-filter files: a file cannot be safely edited after the fact.

## Limits

- No GeoJSON file export (the features API already returns GeoJSON), no FileGDB.
- DXF carries no attributes.
- KML, Excel and DXF are written whole by terrio, so they need memory in proportion to the dataset. Shapefile, GeoPackage and CSV stream: measured in the API container with the defaults, 480,000 points with three fields export to EPSG:32748 in about 7 s each (GeoPackage 50 MB, zipped Shapefile 13 MB), with the API container's memory peaking under 300 MiB.
- Cancelling the dialog does not stop the job.

## Tests

- **`apps/ingest/tests/write.rs`**: every format read back with terrio, Shapefile names and UTF-8, Excel row limit, DXF warnings, reprojection, streaming memory (Linux).
- **Unit tests** in `apps/api/src/fileexport/`: formats, zip packing, and DB tests of `profile` and `stream` (policies, labels, widening, one snapshot) that run when `GEOHUB_TEST_DATABASE_URL` is set.
- **E2E** in `apps/api/tests/e2e.rs`: `export_each_format`, `export_respects_policies`, `export_other_user_404`, `export_anonymous_401`, `export_limit_429`, `download_refused_after_policy_change`, `export_stale_job_is_failed`, `export_housekeeping_removes_old`.

## Code

- `apps/api/migrations/0011_file_exports.sql`
- `apps/api/src/fileexport/`, `apps/api/src/routes/fileexports.rs`
- `apps/ingest/src/write.rs`
- `apps/web/src/components/ExportDialog.tsx`, `apps/web/src/services/api/fileExports.ts`
