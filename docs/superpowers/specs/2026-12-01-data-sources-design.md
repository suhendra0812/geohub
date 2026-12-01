# Data sources and scheduled import — design

Status: draft, awaiting approval (2026-12-01)

## Intent

Teams keep authoritative data elsewhere: a corporate database, a REST API, an
ArcGIS Server / ArcGIS Online feature service. They want that data inside
GeoHub as ordinary datasets — on maps, in apps, with relations (for example
field inspections recorded in GeoHub Field against hydrants that live in
ArcGIS) — and they want it to **stay current with the source**, not be copied
once and drift.

The idea comes from the user's own `dashboard-builder` project (connector
plugins for SQL databases, REST APIs and ArcGIS, each describing its own
config form). That project reads sources live on every request. GeoHub
instead **imports** into hosted datasets and refreshes them on a schedule, so
everything GeoHub already does for datasets (tiles, policies, history,
relations, offline Field) keeps working.

## Goals

- A new asset type, **data source** (`datasource`), that stores a connection:
  kind, settings and credentials.
- Supported kinds: **PostgreSQL/PostGIS, MySQL/MariaDB, SQLite, SQL Server,
  REST API (JSON / GeoJSON), ArcGIS REST** (Feature/Map service layers and
  tables).
- From a data source, the user browses resources (schemas → tables/views;
  ArcGIS folders → services → layers/tables; REST endpoints entered by hand),
  previews rows, and creates an **imported dataset**.
- An imported dataset is spatial when the resource has geometry and a table
  (`geometry_type: "none"`) when it does not.
- Imported datasets are **read-only mirrors**, refreshed manually ("Perbarui
  sekarang") and on a per-dataset schedule.
- Feature ids are **stable across refreshes**, so feature history and relation
  keys stay valid.

## Non-goals

- Live (query-on-read) datasets.
- Writing back to sources (two-way sync).
- Oracle and other databases beyond the four listed (Oracle needs the Instant
  Client in the image; revisit on demand).
- Arbitrary user-written SQL against the source in this iteration (see
  "Left to the builder" — a SELECT-only query resource is optional).
- A separate worker container (designed so it can be split out later).

## Anti-goals (would make it a failure even if it works)

- Credentials readable by anyone through the API, logs, audit details or
  error messages.
- The import path becoming an SSRF hole into the internal network (the OGC
  proxy's guarantees must hold for every outbound connection).
- A refresh that changes every feature id, or creates a history version for
  rows that did not change.
- A failed or partial refresh leaving the dataset half-updated.
- An import that can starve the API (unbounded memory, unbounded run time).

## Decisions made with the user

| Topic | Decision |
|---|---|
| Copy vs live | Import, refreshed periodically from the source |
| Editing imported data | **Read-only** (option A). Source wins; child tables in relations stay editable |
| Databases | PostgreSQL/PostGIS, MySQL, SQLite **and SQL Server** |
| Architecture | **Approach 1**: connectors and scheduler inside the Rust API |

## Approaches considered

1. **Connectors + scheduler inside the Rust API (chosen).** One `Connector`
   trait with a schema-driven config form (the dashboard-builder contract,
   reimplemented in Rust). A scheduler task in the API process claims due jobs
   from Postgres with `FOR UPDATE SKIP LOCKED`, so several API instances are
   safe. Writes go through the existing feature write path, so history,
   relations and policies apply. Reuses the SSRF guard. Cost: imports share
   the API's CPU/memory — bounded by limits below.
2. **Same code, separate worker container.** Isolates heavy imports; adds a
   service to compose and deployment. Kept possible by putting connectors and
   the sync engine in their own module with no axum dependency.
3. **dashboard-builder's Python backend as a sidecar.** Fastest parity
   (SQLAlchemy, ArcGIS auth done) but a second runtime, credentials crossing
   services, duplicated logic. Rejected.

## Design

### Assets

- `ASSET_TYPES` gains `datasource`. Its `config` holds `{ kind, settings }`
  with **no secrets**. Secrets live in a separate table (below).
- A data source is never public. Allowed access: private, team/user shares,
  org. Only users with **Manage** on the data source can browse it, see its
  settings, test it, or import from it. Viewing the item shows title, kind and
  host only.
- An imported dataset is an ordinary `dataset` whose `config.import` is
  `{ source_id, resource, key_field, geometry_field?, fields?, where?,
  schedule, srid? }`. The dataset owner needs Manage on both the dataset and
  the data source to change `config.import` or refresh it.
- Deleting a data source: imported datasets keep their data, stop refreshing,
  and show "Sumber data dihapus". (Same "children are kept" rule the user chose
  for relations.)

### Secrets

- Table `datasource_secrets(asset_id PK → assets ON DELETE CASCADE, nonce,
  ciphertext, key_version, updated_at)`. One encrypted JSON blob per source.
- Encryption: AES-256-GCM (or XChaCha20-Poly1305) with a key from a new env var
  `GEOHUB_SECRETS_KEY` (32 bytes, base64). In production the API refuses to
  start data-source features without it (the routes return 503 "not
  configured"); in development a key derived from `jwt_secret` is acceptable,
  with a startup warning.
- The API never returns secret values. The config form shows secret fields as
  "tersimpan" with a Replace button; an update that omits a secret keeps it.
- Secrets never appear in audit `details`, tracing fields or error messages
  (connector errors are mapped to safe messages; the raw driver error goes to
  logs only after redaction of the connection string).

### Network policy (SSRF)

- Every outbound connection (HTTP and database TCP) resolves the host first and
  connects only to the resolved, checked address — the OGC proxy's
  `is_public_ip` + pinned-resolve approach, extracted into a shared helper.
- Private/loopback addresses are refused **unless** the host matches a new
  admin allowlist `GEOHUB_DATASOURCE_PRIVATE_HOSTS` (hostnames, or CIDRs such
  as `10.20.0.0/16`). Link-local/metadata (169.254.0.0/16, fd00:ec2::254) are
  always refused.
- SQLite: only files under a configured directory
  `GEOHUB_DATASOURCE_SQLITE_DIR` (opened read-only); no path traversal. Without
  the setting, SQLite is unavailable.
- HTTP redirects are followed only after re-checking the target. TLS
  verification is never disabled; a source may supply an extra CA certificate
  (PEM) as part of its settings.

### Connectors

Trait (Rust, own module, no axum types):

- `kind() -> &'static str`, `config_schema() -> Vec<ConfigField>` (name, label
  id/en, type: text/password/number/boolean/select/url/textarea, required,
  secret, show_if, help) — the web renders forms from this.
- `test(&self) -> Result<TestReport>`
- `list_resources(&self, parent: Option<&str>) -> Result<Vec<Resource>>`
  (id, name, kind, selectable, has_children, geometry_type)
- `describe(&self, resource) -> Result<ResourceInfo>` (fields with source
  type → GeoHub type, geometry field/type/SRID, candidate key fields)
- `fetch(&self, resource, opts) -> Stream of Row pages` (`Row = { key,
  geometry: Option<GeoJSON>, properties }`), paged so memory stays bounded.

Kinds:

- **PostgreSQL/PostGIS** (sqlx postgres): browse schemas → tables/views;
  geometry via `ST_AsGeoJSON(ST_Transform(geom, 4326))`; key from primary key.
- **MySQL/MariaDB** (sqlx mysql): same; geometry via `ST_AsGeoJSON` with SRID
  handling.
- **SQLite** (sqlx sqlite, read-only, allowlisted dir): tables; SpatiaLite not
  required — geometry only if a column holds GeoJSON/WKT (detect, else table).
- **SQL Server** (tiberius): schemas → tables/views; geometry/geography via
  `.STAsText()` + SRID, converted to GeoJSON (reproject to 4326 if needed
  through PostGIS on our side).
- **REST API** (reqwest): base URL + auth (none / bearer / basic / API key in
  header or query); a resource is a path + query params + JSON path to the
  record array; GeoJSON FeatureCollections detected automatically; optional
  lon/lat field pair for point geometry; pagination by page/offset/cursor
  (`next` link) parameter.
- **ArcGIS REST** (reqwest): auth none / generateToken (username+password,
  token URL auto-detected from `/rest/info`) / OAuth2 client credentials / API
  key; browse folders → services → layers & tables; query with
  `outSR=4326&f=geojson` (fallback `f=json` + conversion), paged by
  `resultOffset`/`maxRecordCount`, key = OID field (or GlobalID when chosen);
  coded-value domains decoded to labels optionally; esri dates → `date`.

Type mapping into the existing schema types (`text`, `integer`, `decimal`,
`boolean`, `date`); anything else → `text` (JSON as string).

### Stable ids and refresh (the sync engine)

- Feature id = **UUIDv5(namespace = dataset id, name = source key as text)**.
  Same row → same id on every refresh, independent of order.
- A refresh, for one dataset:
  1. Fetch all pages from the source into a staging table
     (`import_staging(job_id, id, geom, props)`), bounded by limits.
  2. In one transaction: upsert rows whose geometry or properties differ
     (the existing history trigger only writes a version when something
     changed — verified in `0003_feature_history.sql`); un-delete rows that
     reappear; soft-delete live rows whose id is absent from staging.
  3. Update the dataset schema from `describe()` (new source columns are
     added; removed ones are kept in the schema but no longer filled —
     **builder's call**, see below), bump extent, invalidate tiles/cache as the
     current write path does.
  4. Record the run.
- Any error before step 2 commits leaves the dataset untouched.
- Duplicate or null keys in the source fail the run with a clear message
  ("kunci X muncul 2 kali"), rather than silently dropping rows.
- Writes are attributed to the data source ("Sumber data: <title>") so history
  shows where changes came from — stored as described in call 5 below.

### Read-only enforcement

- All feature write paths (sync push, layer save, schema PUT changing names
  or types, history restore, conflict resolution, attachment create) reject writes to a dataset with
  `config.import` — 409 "dataset ini diimpor dari sumber data dan hanya baca".
- Map Studio hides edit tools; GeoHub Field shows the layer without the add /
  edit actions, but related child tables stay editable.
- Relations: an imported dataset may be a **parent** (hydrants from ArcGIS →
  inspections in GeoHub). It may not be a child (child tables are written by
  people).

### Scheduler and jobs

- Table `import_runs(id, dataset_id, started_at, finished_at, status
  queued|running|ok|error, rows_added, rows_updated, rows_deleted, message,
  triggered_by)`.
- `config.import.schedule`: `manual | 15m | 1h | 6h | 24h`.
- A scheduler task (spawned like `spawn_housekeeping`) wakes every minute,
  claims due datasets with `FOR UPDATE SKIP LOCKED`, runs at most
  `GEOHUB_IMPORT_CONCURRENCY` (default 2) at once, never two runs of the same
  dataset. "Perbarui sekarang" enqueues immediately.
- Limits: per-run timeout (default 10 min), max rows (default 500 000), max
  response size per HTTP page; exceeding one fails the run with a message.
- After 5 consecutive failures the schedule pauses and the owner gets a
  notification (the notifications table exists).

### API (new routes)

- `GET /api/datasources/kinds` → kinds with their `config_schema`.
- `POST /api/assets` with `type: "datasource"` and `secrets` in the body
  (secrets split off and encrypted); `PUT /api/assets/{id}/secrets`.
- `POST /api/assets/{id}/datasource/test`
- `GET /api/assets/{id}/datasource/resources?parent=`
- `GET /api/assets/{id}/datasource/describe?resource=`
- `GET /api/assets/{id}/datasource/preview?resource=&limit=50`
- `POST /api/assets/{id}/datasource/import` → creates the dataset (title,
  resource, key, schedule, folder) and queues its first run.
- `POST /api/assets/{id}/refresh`, `GET /api/assets/{id}/import-runs`.
- All audited (kind, host, resource — never secrets).

### Web

- Workspace → Buat → **Sumber data**: pick kind, form rendered from
  `config_schema` (with `show_if`), **Uji koneksi**, save.
- Data source detail: overview (kind, host, last test), **Jelajahi** tree
  (resources), preview grid, **Impor sebagai dataset** dialog (title, key
  field — preselected, geometry field, schedule), list of datasets imported
  from it.
- Imported dataset detail: badge "Diimpor dari <sumber>", schedule, last run
  status and counts, run history, **Perbarui sekarang**; edit controls hidden.
- UI copy Indonesian with English via `tx()`.

### Docs

README feature bullet, ARCHITECTURE (module, tables, scheduler), SECURITY
(secrets at rest, outbound network policy, new env vars), `.env.example`
entries for the new env vars.

## Constraints

- Rust stack only; new crates allowed: `tiberius` (SQL Server), sqlx
  `mysql`/`sqlite` features, an AEAD crate (`aes-gcm` or
  `chacha20poly1305`). No Oracle client.
- Do not copy code from gratis-gis (AGPL). dashboard-builder is the user's own
  project; its design may be followed, its Python is not ported line by line.
- Never disable TLS verification. Never commit `.env` or `.certs`.
- Docs and PR text in English; UI copy Indonesian via `tx()`.

## Calls made after the builder check (author's calls — correct if wrong)

These override any looser wording above.

1. **Pinning database connections.** HTTP connections and SQL Server
   (tiberius, own socket) connect to the checked IP. sqlx Postgres/MySQL
   connect by hostname, so a DNS-rebinding window remains; it is accepted and
   documented in SECURITY.md, mitigated by: re-resolving and re-checking
   immediately before each connect, the private-host allowlist, and (3)
   limiting who can create sources. TLS stays verify-full; never relaxed.
2. **Key field and resource are locked** after the first import. Changing them
   means creating a new imported dataset. Schedule, title and field selection
   stay editable.
3. **Creating a data source requires `content:publish`** (publisher, admin).
   "Uji koneksi", browse, describe and preview are rate-limited per user
   (like login: e.g. 20/min) and audited.
4. **Authority at run time.** `config.import.configured_by` stores who set up
   the import. Every run re-checks that this user still exists, is active and
   holds Manage on both the dataset and the data source. If not, the run is
   recorded as `error` ("izin pengatur impor tidak berlaku lagi"), the schedule
   pauses, and the dataset owner — or the org admins when there is no owner —
   is notified. Another Manage holder re-enables it by saving the import
   settings, which makes them `configured_by`.
5. **Actor label.** Import writes leave `created_by`/`updated_by`/`actor` NULL
   and set a new nullable column `actor_label TEXT` on `feature_history`
   (and the history API returns it when `actor` is NULL), filled with
   "Sumber data: <title>" at write time, so the label survives deletion of the
   source.
6. **How far read-only goes.** Data (geometry/properties), field names and
   types are read-only. Display metadata stays editable: aliases, field
   order, hidden fields, coded-value domains, styles, pop-ups. A
   **"Lepaskan dari sumber"** action (Manage) removes `config.import`, stops
   refreshing and makes the dataset an ordinary editable dataset; it is
   offered prominently when the data source has been deleted. Until detached,
   a dataset whose source is gone stays read-only.

## Left to the builder

- Whether removed source columns are dropped from the schema or kept empty
  (recommended: kept, so maps/filters don't break; mark them in the UI).
- Whether to include an optional read-only "SQL query" resource for the
  database kinds (SELECT only, parsed and wrapped in a subquery with a row
  limit). Not required for this iteration.
- Exact paging strategy per REST source beyond page/offset/next-link.
- Staging table vs in-memory diff for small sources (staging recommended for
  bounded memory).
- e2e coverage: a PostgreSQL source pointing at a schema in the test database
  (allowlisted), a REST source served by a tiny stub, ArcGIS via recorded
  fixtures — no external network in CI.
