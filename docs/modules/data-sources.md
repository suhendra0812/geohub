# Data sources and scheduled import

Since 0.4.0. Related: [datasets](datasets.md), [relations](relations.md), [SECURITY.md §6a](../../SECURITY.md#6a-data-sources-outbound-connections-and-stored-credentials).

## Purpose

Bring data that lives elsewhere (a corporate database, a REST API, an ArcGIS feature service) into GeoHub as ordinary datasets that **stay current with the source**. Because the data is imported rather than read live, tiles, policies, history, relations and offline Field keep working on it.

## How it works

### Data source assets

- A data source is an asset of type `datasource`. Its `config` is `{ kind, settings }` with **no secrets**.
- Credentials are one JSON object sealed with AES-256-GCM in `datasource_secrets` (key: `GEOHUB_SECRETS_KEY`). They are never returned. The form shows a stored secret as *tersimpan* (stored) with a replace button, and an update that omits a secret keeps it.
- Creating one requires `content:publish` (publishers and admins). Browse, preview, test and import require **manage** on the source. A data source is never public.
- Test, browse, describe and preview are rate-limited (20/min per user) and audited without secrets.

### Kinds (`datasource::*`, one `Connector` each)

| Kind | Browse | Geometry |
|---|---|---|
| `postgres` (PostgreSQL/PostGIS) | schemas → tables/views | `ST_AsGeoJSON(ST_Transform(…, 4326))` |
| `mysql` (MySQL/MariaDB) | schemas → tables | `ST_AsGeoJSON` |
| `sqlite` | tables, files only under `GEOHUB_DATASOURCE_SQLITE_DIR` | GeoJSON or WKT text columns |
| `mssql` (SQL Server, tiberius) | schemas → tables/views | WKT + SRID, reprojected in PostGIS |
| `rest` | path, query and JSON path entered by hand | GeoJSON, or a lon/lat field pair |
| `arcgis` | folders → services → layers/tables | `outSR=4326` |

How some kinds behave:
- **ArcGIS form**: the portal URL plus the fields for the chosen authentication (none, generateToken, OAuth2 client credentials, or API key). The token URL is detected from `/rest/info`.
- **REST paging**: by page, offset, or a `next` link.
- **Field forms**: each connector describes its own settings (`config_schema`). The web renders the form from that description (`GET /api/datasources/kinds`).
- **Type mapping**: source types become the schema types `text`, `integer`, `decimal`, `boolean` and `date`. Anything else becomes `text`.

### Outbound network guard (`net`)

- Every connection resolves the host and checks the address before connecting:
  - public addresses are allowed;
  - private and loopback addresses only if they match `GEOHUB_DATASOURCE_PRIVATE_HOSTS` (names, `.suffix` domains, CIDRs) in production, or always in development (`APP_ENV=development`, see [runtime modes](runtime-modes.md));
  - link-local and metadata addresses never.
- In production, plain `http://` is refused for a public host; a private host the allowlist opened may stay on http.
- HTTP and SQL Server connect to the checked IP. sqlx Postgres/MySQL connect by name after a re-check, which leaves a small DNS-rebinding window; SECURITY.md documents it.
- Redirects are re-checked. TLS verification is never disabled.
- The allowlist is read at start-up and is not editable in the UI, because it is the server's boundary against SSRF.

### Import and refresh (`datasource::sync`)

- An imported dataset carries `config.import`: `source_id`, `resource`, `key_field`, `geometry_field`, `fields`, `schedule` (`manual`, `15m`, `1h`, `6h`, `24h`) and `configured_by`. The resource and key are locked after the first import.
- Feature id = `UUIDv5(dataset id, canonical source key)`, so the same row keeps its id on every refresh. History and relation keys stay valid.
- A run:
  1. stages every page in `import_staging`. Duplicate or empty keys, the row limit (`GEOHUB_IMPORT_MAX_ROWS`), the timeout (`GEOHUB_IMPORT_TIMEOUT_SECS`) and the geometry type fail the run before anything changes;
  2. in one transaction, soft-deletes missing rows and upserts only changed rows. The history trigger records `actor_label = "Sumber data: <title>"`;
  3. writes a row to `import_runs`.
- A source that returns no rows never empties a dataset.
- Imported datasets are read-only: `acl::ensure_writable` returns 409 on every write path. Display metadata (aliases, order, domains, styles, pop-ups) stays editable, and so do related child tables.
- *Lepaskan dari sumber* (Detach, `POST /api/assets/{id}/import/detach`) removes `config.import` and makes the dataset an ordinary editable dataset.

### Scheduler (`datasource::scheduler`)

- The scheduler runs in every API process. Every `GEOHUB_IMPORT_TICK_SECS` it:
  - reclaims runs whose heartbeat lease expired (2 minutes; a running import beats every 20 s);
  - queues due schedules (`import_schedule.next_run_at`);
  - claims queued runs with `FOR UPDATE SKIP LOCKED`, up to `GEOHUB_IMPORT_CONCURRENCY` at a time.

  A unique index allows only one queued or running run per dataset, and *Perbarui sekarang* (Refresh now) wakes the scheduler at once.
- Each run re-checks that `configured_by` still manages both the dataset and the source:
  - if that access is lost or the source is deleted, the schedule pauses at once;
  - any other error pauses it after 5 failures in a row.

  In both cases the owner, or the org admins when there is no owner, is notified.

### API

`GET /api/datasources/kinds` · `POST /api/assets` (`type: "datasource"`, with `secrets`) · `PUT /api/assets/{id}/secrets` · `POST …/datasource/test` · `GET …/datasource/resources|describe|preview` · `POST …/datasource/import` · `PUT …/import` · `POST …/refresh` · `GET …/import-runs` · `POST …/import/detach`.

### UI

- *Buat Baru → Database* or *Layanan eksternal → ArcGIS REST / API* (Create → Database / External services; OGC services have their own entry): pick a kind, fill the generated form, *Uji koneksi* (Test connection), save.
- Data source details:
  - the *Koneksi* (Connection) tab: the settings that have a value as a table, with *Uji koneksi* and *Ubah* (Edit), which opens the form. Of the credentials it only says whether they are stored;
  - a resource browser that opens one level at a time, with one pager and one search. The search reads folders and schemas that were not opened yet, 12 at a time because of the limit of 20 requests a minute; layers are found only in services that were opened. Beside it are the first 100 rows of the chosen resource;
  - *Impor sebagai dataset* (Import as dataset), with the key and geometry fields preselected. **Hidden for now** (`DATASOURCE_COPY_ENABLED = false` in `apps/web/src/config/features.ts`): database and external-service items are live read-only views and nothing is copied. The import endpoints stay on the server, and datasets imported earlier keep working;
  - the list of datasets imported from that source.
- Imported dataset details:
  - an *Diimpor dari …* (Imported from) badge;
  - the schedule, last run and run history;
  - *Perbarui sekarang* (Refresh now) and *Lepaskan dari sumber* (Detach).

## Decisions

- **Import, not live reads.** Live datasets would bypass tiles, history, relations and offline use.
- **Connectors and scheduler inside the API.** The `datasource` module has no axum types, so it can move to a worker later. A Python sidecar was rejected: a second runtime, and credentials crossing services.
- **Read-only mirrors.** The source wins. Two-way sync is out of scope.
- **Run under `configured_by`'s authority,** so an import stops when the person who set it up loses access.
- **Removed source columns stay in the schema,** unfilled, so maps and filters do not break.

## Limits

- No Oracle.
- No live datasets.
- No write-back to the source.
- No free-form SQL resource.
- No separate worker container.

## Tests

- **Unit tests per connector** (`#[cfg(test)]` in `apps/api/src/datasource/*.rs`):
  - REST and ArcGIS run against local stub servers, so CI needs no external network;
  - also covered: geometry conversion and the sync engine.
- **E2E**: the `data_sources` block in `apps/api/tests/e2e.rs`, run from `asset_relations`, covers:
  - secret handling;
  - a PostgreSQL source on a schema of the stack's own database;
  - refused hosts;
  - duplicate keys and empty sources;
  - schema drift;
  - read-only enforcement;
  - locked key and resource;
  - a deleted source;
  - detach;
  - the scheduler and lease reclaim;
  - lost authority.

  It needs `db` in `GEOHUB_DATASOURCE_PRIVATE_HOSTS`; CI also sets `GEOHUB_IMPORT_TICK_SECS=2`.

## Code

- `apps/api/migrations/0005_data_sources.sql`, `0006_datasource_asset_type.sql`, `0007_import_run_lease.sql`
- `apps/api/src/datasource/`, `apps/api/src/secrets.rs`, `apps/api/src/net.rs`, `apps/api/src/routes/datasources.rs`, `apps/api/src/routes/imports.rs`
- `apps/web/src/components/datasource/`, `apps/web/src/pages/catalogue/AddDataSourcePage.tsx`
