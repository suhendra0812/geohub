# Data Sources and Scheduled Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `datasource` asset that stores a connection (PostgreSQL/PostGIS, MySQL, SQLite, SQL Server, REST, ArcGIS REST) and imports its resources into read-only GeoHub datasets that refresh on a schedule with stable feature ids.

**Architecture:** Connectors live in `apps/api/src/datasource/` behind one `Connector` trait (no axum types), driven by a sync engine that stages rows and applies one diff transaction through the existing `features` table (so the history trigger, relations and policies apply). A scheduler task in the API process claims due imports with `FOR UPDATE SKIP LOCKED`. Credentials are AES-256-GCM encrypted in their own table; every outbound connection passes a shared network guard.

**Tech Stack:** Rust (axum 0.8, sqlx 0.9 postgres/mysql/sqlite, tiberius, reqwest, aes-gcm, async-trait, uuid v5), PostGIS, React/Vite.

**Spec:** `docs/superpowers/specs/2026-12-01-data-sources-design.md` (approved; its "Calls made after the builder check" section overrides looser wording above it).

## Global Constraints

- Rust stack only. New crates allowed: `tiberius` (+ `tokio-util` compat), sqlx features `mysql`, `sqlite`, `aes-gcm`, `async-trait`, uuid feature `v5`. No Oracle client.
- Do not copy code from gratis-gis (AGPL). dashboard-builder's design may be followed; do not port its Python line by line.
- Never disable TLS verification. Never commit `.env` or `.certs`.
- Secrets never appear in API responses, audit `details`, tracing fields or error messages.
- API error strings in English; UI copy Indonesian with English via `tx('id', 'en')`.
- Docs and PR text in English.
- Schema data types are only `text`, `integer`, `decimal`, `boolean`, `date` (`schema.rs` `DATA_TYPES`); anything else maps to `text`.
- Login limiter is 10/IP/min and the e2e suite already uses 10 logins: new e2e code reuses `history_ctx()` users and adds **no** logins.
- Work on branch `feat/data-sources` (based on `feat/asset-relations`, which provides table datasets and relations).

## Review Focus

1. **Source returns zero rows** while the dataset has live rows (outage, wrong filter, expired token returning `[]`) → the run fails with "source returned no rows" and nothing is deleted; a first import of an empty source succeeds. Test in Task 9.
2. **Schema drift between refreshes** (source column added, removed, or type changed) → added columns are appended to the schema; removed ones stay in the schema and are no longer filled; a type change keeps the GeoHub type and stores values that don't convert as `null` with a run warning. Test in Task 9.
3. **Null or mismatched geometry** in a spatial source (a polygon in a point layer, a row with no geometry) → null geometry is imported as null; a mismatched type fails the run naming the key. Test in Task 9.
4. **Key spelling** — integer key `7` vs `"7"` vs `7.0` across sources and refreshes → the canonical key text is `7` for all three, so ids stay stable. Unit test in Task 9.
5. **Concurrent refresh** — "Perbarui sekarang" while a scheduled run is running → 409 "a refresh is already running"; never two runs of one dataset. Test in Task 10.

---

## File structure

```
apps/api/migrations/0005_data_sources.sql      tables + feature_history.actor_label
apps/api/src/secrets.rs                         SecretBox (AES-256-GCM)
apps/api/src/net.rs                             NetPolicy + resolve_checked (shared SSRF guard)
apps/api/src/datasource/mod.rs                  trait, types, registry (kinds/build)
apps/api/src/datasource/geom.rs                 WKT/Esri JSON → GeoJSON, key canonicalisation
apps/api/src/datasource/{postgres,mysql,sqlite,mssql,rest,arcgis}.rs   connectors
apps/api/src/datasource/sync.rs                 run_import (stage + diff apply)
apps/api/src/datasource/scheduler.rs            spawn, claim_due, failure pause
apps/api/src/routes/datasources.rs              kinds, secrets, test, resources, describe, preview, import
apps/api/src/routes/imports.rs                  refresh, runs, detach, import settings
apps/web/src/services/api/datasources.ts
apps/web/src/components/datasource/{ConfigForm,ResourceBrowser,ImportDialog,ImportPanel}.tsx
```

---

### Task 1: Migration, secrets box, config

**Files:**
- Create: `apps/api/migrations/0005_data_sources.sql`, `apps/api/src/secrets.rs`
- Modify: `apps/api/src/config.rs`, `apps/api/src/state.rs`, `apps/api/src/main.rs`, `apps/api/Cargo.toml`, `Cargo.toml` (uuid `v5`), `.env.example`, `docker-compose.yml` (pass new env vars)

**Interfaces:**
- Produces: `secrets::SecretBox::new(key: [u8; 32]) -> SecretBox`; `SecretBox::seal(&self, v: &serde_json::Value) -> Result<(Vec<u8>, Vec<u8>), AppError>` (nonce, ciphertext); `SecretBox::open(&self, nonce: &[u8], ct: &[u8]) -> Result<Value, AppError>`; `secrets::key_from_config(cfg: &Config) -> Option<[u8; 32]>`.
- Produces: `Config.secrets_key: Option<String>` (`GEOHUB_SECRETS_KEY`, base64 32 bytes), `Config.datasource_private_hosts: String` (`GEOHUB_DATASOURCE_PRIVATE_HOSTS`), `Config.datasource_sqlite_dir: Option<PathBuf>`, `Config.import_concurrency: usize` (default 2), `Config.import_tick_secs: u64` (`GEOHUB_IMPORT_TICK_SECS`, default 60), `Config.import_timeout_secs: u64` (default 600), `Config.import_max_rows: u64` (default 500000).
- Produces: `Inner.secrets: Option<SecretBox>` — `None` in production without a key (data-source routes return 503 `Unavailable("data sources are not configured")`); in development derived as SHA-256(`"geohub-secrets:" + jwt_secret`) with a `tracing::warn!`.
- Produces tables:
  - `datasource_secrets(asset_id UUID PK REFERENCES assets ON DELETE CASCADE, nonce BYTEA NOT NULL, ciphertext BYTEA NOT NULL, key_version INT NOT NULL DEFAULT 1, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`
  - `import_runs(id UUID PK DEFAULT gen_random_uuid(), dataset_id UUID NOT NULL REFERENCES assets ON DELETE CASCADE, status TEXT NOT NULL CHECK (status IN ('queued','running','ok','error')), started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ, rows_added INT, rows_updated INT, rows_deleted INT, message TEXT, warnings JSONB NOT NULL DEFAULT '[]', triggered_by UUID REFERENCES users ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`, index `(dataset_id, created_at DESC)`, partial unique index `ON import_runs(dataset_id) WHERE status IN ('queued','running')` (enforces Review Focus 5).
  - `import_schedule(dataset_id UUID PK REFERENCES assets ON DELETE CASCADE, next_run_at TIMESTAMPTZ, failures INT NOT NULL DEFAULT 0, paused BOOLEAN NOT NULL DEFAULT false)`
  - `import_staging(run_id UUID NOT NULL, id UUID NOT NULL, geom geometry(Geometry,4326), props JSONB NOT NULL, PRIMARY KEY (run_id, id))` — UNLOGGED.
  - `ALTER TABLE feature_history ADD COLUMN actor_label TEXT`; the `features_history()` trigger copies `current_setting('geohub.actor_label', true)` into it (NULL when unset).

- [ ] **Step 1: Write failing unit tests in `secrets.rs`**: `seal_then_open_roundtrips` (value `{"password":"p@ss"}` comes back equal), `open_with_other_key_fails`, `tampered_ciphertext_fails`, `nonces_differ` (two seals of the same value have different nonces), `dev_key_is_stable_for_same_jwt_secret`.
- [ ] **Step 2: Run** `cargo test -p geohub-api secrets` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `secrets.rs` with `aes_gcm::Aes256Gcm`, 12-byte random nonce from `getrandom`; config parsing; migration; state field.
- [ ] **Step 4: Run** `cargo test -p geohub-api secrets` and `docker compose up -d --build api` then `curl -s 127.0.0.1:$API_PORT/api/health` — Expected: tests PASS; API starts and migration 0005 applies.
- [ ] **Step 5: Commit** `feat(api): data source tables and secret box`.

### Task 2: Shared network guard

**Files:**
- Create: `apps/api/src/net.rs`
- Modify: `apps/api/src/routes/ogc.rs` (use `net`), `apps/api/src/main.rs` (mod)

**Interfaces:**
- Produces: `net::HostRule` (`Name(String)` exact or `.suffix` match, `Cidr(IpAddr, u8)`); `net::NetPolicy { private: Vec<HostRule> }`; `NetPolicy::parse(s: &str) -> Result<NetPolicy, String>` (comma-separated); `net::is_public_ip(ip: IpAddr) -> bool` (moved from ogc, re-exported there); `net::resolve_checked(policy: &NetPolicy, host: &str, port: u16) -> Result<Vec<SocketAddr>, NetError>`; `NetError { Invalid, NotAllowed(&'static str), Resolve }` with `impl From<NetError> for AppError`.
- Rules: an address is allowed if public, or if it is private/loopback **and** the host name or the address matches a `private` rule. Link-local `169.254.0.0/16`, `fe80::/10`, `fd00:ec2::254` and unspecified are always refused. Every resolved address must pass (not just one).

- [ ] **Step 1: Failing unit tests**: `public_host_allowed`, `private_ip_refused_without_rule`, `private_ip_allowed_by_cidr` (`10.20.0.0/16` allows `10.20.3.4`, refuses `10.21.0.1`), `private_allowed_by_name` (`db` rule allows `db` resolving to `172.18.0.2`), `metadata_always_refused` (even with rule `169.254.0.0/16`), `parse_rejects_garbage`; keep ogc's existing `blocks_private_addresses` passing.
- [ ] **Step 2: Run** `cargo test -p geohub-api net` — Expected: FAIL.
- [ ] **Step 3: Implement**; for name tests use an injectable resolver `resolve_checked_with(policy, host, port, resolver: impl Fn(&str,u16)->io::Result<Vec<SocketAddr>>)` that `resolve_checked` wraps with `tokio::net::lookup_host`.
- [ ] **Step 4: Run** `cargo test -p geohub-api` — Expected: all PASS (ogc tests included).
- [ ] **Step 5: Commit** `refactor(api): shared outbound network guard`.

### Task 3: Data source asset, connector registry, secrets API

**Files:**
- Create: `apps/api/src/datasource/mod.rs`, `apps/api/src/routes/datasources.rs`
- Modify: `apps/api/src/routes/assets.rs` (`ASSET_TYPES` + validation + create/get), `apps/api/src/routes/mod.rs`, `apps/api/src/state.rs` (`datasource_limiter: RateLimiter::new(20, 60s)`), `apps/api/tests/e2e.rs`

**Interfaces:**
- Produces in `datasource/mod.rs`:
  - `ConfigField { name, label_id, label_en, kind: "text"|"password"|"number"|"boolean"|"select"|"url"|"textarea", required: bool, secret: bool, default: Option<Value>, options: Vec<(String,String)>, show_if: Option<Value>, help_id: Option<String> }` (serde camelCase).
  - `KindInfo { kind: &'static str, label: &'static str, category: "database"|"api"|"gis", supports_geometry: bool, config_schema: Vec<ConfigField> }`; `pub fn kinds(cfg: &Config) -> Vec<KindInfo>` (omits `sqlite` when `datasource_sqlite_dir` is unset).
  - `Resource { id: String, name: String, kind: String, selectable: bool, has_children: bool, geometry_type: Option<String> }`
  - `FieldInfo { name: String, source_type: String, data_type: String, nullable: bool }`
  - `GeomInfo { field: String, geometry_type: String, srid: i32 }`
  - `ResourceInfo { fields: Vec<FieldInfo>, geometry: Option<GeomInfo>, key_candidates: Vec<String> }`
  - `Row { key: String, geometry: Option<Value>, properties: Map<String, Value> }`
  - `FetchOpts { key_field: String, geometry_field: Option<String>, fields: Option<Vec<String>>, page_size: usize }`; `Page { rows: Vec<Row>, next: Option<String>, srid: Option<i32> }` (`srid` None = geometry already EPSG:4326; otherwise Task 9 staging reprojects with `ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(g), srid), 4326)`)
  - `#[async_trait] pub trait Connector: Send + Sync { async fn test(&self) -> Result<String, ConnectorError>; async fn list_resources(&self, parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError>; async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError>; async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError>; }`
  - `ConnectorError { Config(String), Network(String), Auth, Source(String), Limit(String) }` — `Display` is the user-safe message; `impl From<ConnectorError> for AppError` → `BadRequest`/`BadGateway`; driver errors are logged with `tracing::warn!` after the connector strips credentials.
  - `ConnectorCtx { net: NetPolicy, sqlite_dir: Option<PathBuf>, http: reqwest::Client, max_page_bytes: usize }`
  - `pub fn build(kind: &str, settings: &Value, secrets: &Value, ctx: &ConnectorCtx) -> Result<Box<dyn Connector>, ConnectorError>` (unknown kind → `Config`).
  - `pub async fn load(state: &AppState, asset_id: Uuid) -> Result<(Value /*settings*/, Value /*secrets*/, String /*kind*/), AppError>`
- Asset rules: `type: "datasource"` requires `content:publish`; `access: "public"` → 400; `config` must be `{ kind, settings }` with a known kind and **no key that the kind marks `secret`** (400 "secrets go in the secrets field"); request field `secrets: Object` is sealed into `datasource_secrets`. `GET /api/assets/{id}` for a datasource returns `config.settings` only to Manage holders; others get `{ kind, host }`. Response carries `secrets_set: [names]`, never values.
- Routes: `GET /api/datasources/kinds`; `PUT /api/assets/{id}/secrets` (Manage; merges: omitted names kept, `null` clears).

- [ ] **Step 1: Failing e2e test** `data_sources()` (new `#[tokio::test]`, uses `history_ctx()`), block "datasource_item":
  ```rust
  let (s, kinds) = admin.get("/api/datasources/kinds").await;
  assert_eq!(s, StatusCode::OK);
  for k in ["postgres", "mysql", "mssql", "rest", "arcgis"] { assert!(kinds.as_array().unwrap().iter().any(|x| x["kind"] == k), "{k}"); }
  let (s, ds) = admin.post("/api/assets", json!({"title": format!("Src {run}"), "type": "datasource", "access": "private",
      "config": {"kind": "rest", "settings": {"base_url": "https://example.org/api", "auth_type": "bearer"}},
      "secrets": {"token": "tok-SECRET-1"}})).await;
  assert_eq!(s, StatusCode::OK, "{ds}");
  assert!(!ds.to_string().contains("tok-SECRET-1"));
  assert_eq!(ds["secrets_set"], json!(["token"]));
  // secret inside config refused; public refused; member without content:publish refused
  // (posts with "config.settings.token", "access":"public", and worker.post(...) → 400, 400, 403)
  // viewer with a view share sees kind/host only, no settings
  // PUT secrets without "token" keeps it; with "token": null clears it (secrets_set == [])
  ```
- [ ] **Step 2: Run** e2e (`set -a; . ./.env; set +a; GEOHUB_E2E_URL=http://127.0.0.1:$API_PORT GEOHUB_E2E_PASSWORD=$GEOHUB_ADMIN_PASSWORD cargo test -p geohub-api --test e2e data_sources`) — Expected: FAIL (404 kinds).
- [ ] **Step 3: Implement** the module, registry with stub connectors returning `Config("not implemented")` for every kind, asset validation and routes; audit `datasource.create` / `datasource.secrets` with `{kind, host}` only.
- [ ] **Step 4: Run** the same command plus `cargo test -p geohub-api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): data source asset and secrets`.

### Task 4: PostgreSQL connector and browse/preview routes

**Files:**
- Create: `apps/api/src/datasource/postgres.rs`, `apps/api/src/datasource/geom.rs`
- Modify: `apps/api/src/datasource/mod.rs`, `apps/api/src/routes/datasources.rs`, `apps/api/tests/e2e.rs`, `.github/workflows/*.yml` (e2e env `GEOHUB_E2E_DB_URL`), `docker-compose.yml` (api env `GEOHUB_DATASOURCE_PRIVATE_HOSTS: ${GEOHUB_DATASOURCE_PRIVATE_HOSTS:-}`; CI `.env` sets it to `db,host.docker.internal`; api `extra_hosts: ["host.docker.internal:host-gateway"]`)

**Interfaces:**
- Consumes: Task 2 `resolve_checked`, Task 3 trait.
- Produces: settings `{host, port=5432, database, schema?, tls: "verify-full"|"off", ca_pem?}` (default `verify-full`; `off` — no TLS at all — is accepted only for an allowlisted private host; there is no encrypt-without-verify mode; the same rule applies to MySQL and SQL Server), secrets `{username, password}`.
  Resources: `schema` nodes → `table`/`view` (selectable). `describe` reads `information_schema.columns`, `geometry_columns` (+ `geography_columns`), primary key → `key_candidates` first. `fetch_page` uses keyset paging on the key (`WHERE key > $cursor ORDER BY key LIMIT page_size`), geometry via `ST_AsGeoJSON(ST_Transform(g, 4326))::json` (skip transform when SRID is 4326 or 0). Identifiers always quoted via a `quote_ident` helper; never interpolate user strings unquoted.
- Produces: `geom::canonical_key(v: &Value) -> Option<String>` (Review Focus 4: `7`, `"7"`, `7.0` → `"7"`; non-integral floats keep their decimal text; strings are trimmed; null/empty → `None`).
- Routes (Manage on the source, `datasource_limiter` keyed by user id, 429 when exceeded): `POST /api/assets/{id}/datasource/test` → `{ok, message}`; `GET .../resources?parent=`; `GET .../describe?resource=`; `GET .../preview?resource=&limit=` (limit ≤ 100) → `{fields, rows:[{key, geometry, properties}]}`.
- Pinning: re-resolve with `resolve_checked` immediately before `PgConnectOptions::connect` (spec call 1); connect by hostname so verify-full TLS works.

- [ ] **Step 1: Failing tests.** Unit: `canonical_key_spellings` (the three spellings → `"7"`, `"7.5"` stays, `""`/null → None), `quote_ident_escapes_quotes`. e2e block "postgres_source": the test connects with `sqlx::PgPool::connect(&env GEOHUB_E2E_DB_URL)`, creates schema `e2e_src_{run}` with table `hidran(id int primary key, nama text, geom geometry(Point,4326))` and 3 rows, then creates a postgres datasource with host `db`; asserts `test` ok, resources list contains the schema then the table, `describe` gives `key_candidates[0] == "id"` and `geometry.geometry_type == "Point"`, `preview` returns 3 rows with GeoJSON points; a source with host `10.255.255.1` (not allowlisted) → `test` returns 403 "not allowed"; creating a source with `tls: "off"` and a public host (`example.org`) → 400; the viewer → 403 on resources.
- [ ] **Step 2: Run** unit + e2e — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p geohub-api` and the e2e command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): PostgreSQL data source`.

### Task 5: MySQL and SQLite connectors

**Files:**
- Create: `apps/api/src/datasource/mysql.rs`, `apps/api/src/datasource/sqlite.rs`
- Modify: `apps/api/src/datasource/mod.rs`, `apps/api/Cargo.toml` (sqlx `mysql`, `sqlite`)

**Interfaces:**
- Consumes: Task 3 trait, Task 4 `canonical_key`, Task 2 guard (MySQL only).
- Produces: MySQL settings `{host, port=3306, database, tls, ca_pem?}` (TLS rule from Task 4), secrets `{username, password}`; geometry via `ST_AsGeoJSON(g)` (MySQL 8 emits lon/lat for SRID 4326 in GeoJSON); other SRIDs are returned in `Page.srid` and reprojected during staging. SQLite settings `{file}` — relative path, resolved under `ctx.sqlite_dir`, canonicalised and refused if outside (`..`, absolute, symlink escape), opened `mode=ro&immutable=1`; geometry only from a column whose values parse as GeoJSON or WKT (`geom::wkt_to_geojson`).
- Produces: `geom::wkt_to_geojson(wkt: &str) -> Option<Value>` (POINT, LINESTRING, POLYGON, MULTI*, with optional `SRID=n;` prefix stripped).

- [ ] **Step 1: Failing unit tests**: `wkt_point_polygon_multipolygon`, `sqlite_refuses_path_escape` (`../x.db`, `/etc/passwd`, symlink to outside), `sqlite_reads_table_and_wkt_geometry` (creates a temp dir with a db file: table `titik(id INTEGER PRIMARY KEY, nama TEXT, wkt TEXT)`, connector lists it, describe finds geometry field `wkt`, fetch_page returns GeoJSON), `mysql_type_mapping` (`tinyint(1)`→boolean, `bigint`→integer, `decimal(10,2)`→decimal, `datetime`→date, `json`→text), `mysql_query_quotes_identifiers`. Optional integration `mysql_live` runs only when `GEOHUB_TEST_MYSQL_URL` is set.
- [ ] **Step 2: Run** `cargo test -p geohub-api datasource` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p geohub-api` — Expected: PASS (`mysql_live` skipped without env).
- [ ] **Step 5: Commit** `feat(api): MySQL and SQLite data sources`.

### Task 6: SQL Server connector

**Files:**
- Create: `apps/api/src/datasource/mssql.rs`
- Modify: `apps/api/src/datasource/mod.rs`, `apps/api/Cargo.toml` (`tiberius` with `rustls` + `tds73`, `tokio-util` `compat`)

**Interfaces:**
- Consumes: Task 2 `resolve_checked` (connect `tokio::net::TcpStream` to the checked `SocketAddr` and hand it to tiberius — full pinning), Task 5 `wkt_to_geojson`, Task 4 `canonical_key`.
- Produces: settings `{host, port=1433, database, instance?, tls, ca_pem?}` (TLS rule from Task 4; never `trust_server_certificate`), secrets `{username, password}` (SQL auth). Resources: schemas → tables/views via `INFORMATION_SCHEMA`; geometry/geography columns from `sys.columns` type names; fetch with `OFFSET/FETCH` ordered by key, geometry via `col.STAsText()` + `col.STSrid`, converted with `wkt_to_geojson`; a non-4326 SRID is returned in `Page.srid`.
- [ ] **Step 1: Failing unit tests**: `mssql_type_mapping` (`bit`→boolean, `int`/`bigint`→integer, `decimal`/`float`/`money`→decimal, `datetime2`/`date`→date, `nvarchar`/`uniqueidentifier`→text), `mssql_paging_sql` (exact string for a schema `dbo`, table `Hydrant`, key `OBJECTID`, page 2 of 500), `mssql_refuses_trust_server_certificate_setting`. Optional `mssql_live` with `GEOHUB_TEST_MSSQL_URL`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p geohub-api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): SQL Server data source`.

### Task 7: REST API connector

**Files:**
- Create: `apps/api/src/datasource/rest.rs`, `apps/api/src/datasource/http.rs` (guarded fetch shared with ArcGIS)
- Modify: `apps/api/src/datasource/mod.rs`

**Interfaces:**
- Produces: `http::get_json(ctx: &ConnectorCtx, url: &Url, headers: &HeaderMap, query: &[(String,String)]) -> Result<Value, ConnectorError>` — resolves with `resolve_checked`, builds a per-request client with `.resolve(host, addr)` (OGC pattern), follows ≤ 3 redirects manually re-checking each target, rejects bodies > `ctx.max_page_bytes` (default 50 MB) with `Limit`, 30 s timeout.
- REST settings `{base_url, auth_type: none|bearer|basic|api_key, api_key_name?, api_key_in: header|query, headers?: {..}}`, secrets `{token?, username?, password?, api_key?}`. A **resource** is a JSON string id `{"path": "/hydrants", "query": {...}, "records_path": "data.items", "lon_field"?, "lat_field"?, "paging": {"type": "none"|"page"|"offset"|"next_link", "param"?, "size_param"?, "next_path"?}}` (URL-encoded in `?resource=`); `list_resources` returns `[]` (resources are entered by hand). GeoJSON FeatureCollections are detected and used directly. Nested objects are flattened with `.` separators (one level deep; deeper → JSON text).
- [ ] **Step 1: Failing unit tests** with an in-process axum stub on `127.0.0.1:0` and `NetPolicy::parse("127.0.0.0/8")`: `rest_records_path_and_flatten`, `rest_geojson_detected`, `rest_lon_lat_points`, `rest_page_paging_stops_on_empty`, `rest_next_link_paging`, `rest_bearer_header_sent` (stub asserts header), `rest_redirect_to_private_refused` (policy without loopback rule → stub on loopback refused; redirect from allowed host to `10.0.0.1` refused), `rest_oversized_body_limit`.
- [ ] **Step 2: Run** `cargo test -p geohub-api rest` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p geohub-api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): REST data source`.

### Task 8: ArcGIS REST connector

**Files:**
- Create: `apps/api/src/datasource/arcgis.rs`, `apps/api/tests/fixtures/arcgis/*.json` (hand-written minimal responses: `info.json`, `services.json`, `layer0.json`, `query_page1.json`, `query_page2.json`, `token.json`)
- Modify: `apps/api/src/datasource/mod.rs`

**Interfaces:**
- Consumes: Task 7 `http::get_json` (plus a `post_form` sibling for generateToken / OAuth).
- Produces: settings `{base_url (…/arcgis/rest/services or an item’s service URL), auth_type: none|generate_token|oauth2_client_credentials|api_key, token_url?, referer?, client_id?, token_expiration_min=60, decode_domains=true}`, secrets `{username?, password?, client_secret?, api_key?}`. Token cache in the connector instance with expiry; a 498/499 or `{"error":{"code":498}}` refreshes once. Resources: folders → services (FeatureServer/MapServer) → layers & tables (`selectable`, `geometry_type` from `esriGeometry*`). `describe`: OID field first in `key_candidates`, then GlobalID; esri types mapped (`esriFieldTypeOID/Integer/SmallInteger`→integer, `Double/Single`→decimal, `Date`→date, others→text). `fetch_page`: `where=1=1&outFields=*&outSR=4326&f=geojson&orderByFields=<oid>&resultOffset=<cursor>&resultRecordCount=<min(page_size, maxRecordCount)>`; when the server refuses `f=geojson`, request `f=json` and convert Esri geometry (`geom::esri_to_geojson`); coded-value domains decoded to labels when `decode_domains`; esri epoch-ms dates → ISO date.
- [ ] **Step 1: Failing unit tests** (stub serves the fixtures): `arcgis_browse_folders_services_layers`, `arcgis_describe_oid_key`, `arcgis_paging_two_pages`, `arcgis_generate_token_then_retry_on_498`, `arcgis_esri_json_fallback`, `arcgis_domain_decode`, `esri_polygon_rings_to_geojson` (unit, outer + hole).
- [ ] **Step 2: Run** `cargo test -p geohub-api arcgis` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p geohub-api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): ArcGIS REST data source`.

### Task 9: Sync engine, import route, read-only datasets

**Files:**
- Create: `apps/api/src/datasource/sync.rs`, `apps/api/src/routes/imports.rs`
- Modify: `apps/api/src/acl.rs`, `apps/api/src/routes/{features,schema,history,conflicts,files,assets,relations,datasources,mod}.rs`, `apps/api/tests/e2e.rs`

**Interfaces:**
- Consumes: Tasks 3–8 connectors, Task 1 tables, `features::refresh_extent`, `relations::is_table`.
- Produces:
  - `sync::feature_id(dataset_id: Uuid, key: &str) -> Uuid` = `Uuid::new_v5(&dataset_id, key.as_bytes())`.
  - `ImportConfig { source_id: Uuid, resource: String, key_field: String, geometry_field: Option<String>, fields: Option<Vec<String>>, schedule: "manual"|"15m"|"1h"|"6h"|"24h", configured_by: Uuid }` stored at `assets.config.import`.
  - `sync::run_import(state: &AppState, dataset_id: Uuid, run_id: Uuid) -> Result<RunSummary, AppError>`; `RunSummary { added: i32, updated: i32, deleted: i32, warnings: Vec<String> }`.
  - `acl::AssetHead.imported: bool` (from `config ? 'import'`); `acl::ensure_writable(head: &AssetHead) -> Result<(), AppError>` → `Conflict("this dataset is imported from a data source and is read-only")`; `dataset_access` sets `write_rows = RowScope::None` when imported.
- Algorithm of `run_import` (one dataset):
  1. Load the dataset, its `ImportConfig`, the source (`datasource::load`); check run-time authority (spec call 4 — Task 10 adds pause/notify; here just error).
  2. Page through `fetch_page` into `import_staging(run_id, feature_id(key), geom, props)` in batches of 1000; fail on: duplicate key ("key {k} appears more than once"), null key, row count > `import_max_rows`, elapsed > `import_timeout_secs`, mismatched geometry type (Review Focus 3).
  3. If staging is empty and the dataset has live rows → fail "source returned no rows" (Review Focus 1).
  4. One transaction: `SET LOCAL geohub.actor_label = 'Sumber data: <source title>'`; insert new ids; update rows whose `geom IS DISTINCT FROM` or `props <>` staged (and un-delete); `deleted = true` for live ids absent from staging; `updated_by = NULL`; schema merge (append new fields, keep removed ones; Review Focus 2); `refresh_extent`; delete staging rows; commit. Counts from `RETURNING`.
  5. Any failure before commit → dataset untouched; staging for the run deleted.
- Routes:
  - `POST /api/assets/{source}/datasource/import` body `{title, resource, key_field, geometry_field?, fields?, schedule, folder?}` → requires Manage on the source and `content:create`; creates the dataset (`geometry_type` from `describe`, `"none"` when no geometry, schema from fields), sets `config.import` with `configured_by = caller`, inserts `import_schedule`, queues a run and runs it inline-spawned; returns `{dataset_id, run_id}`.
  - `POST /api/assets/{id}/refresh` (Manage on dataset and source) → queues a run; 409 when one is queued/running (unique index).
  - `GET /api/assets/{id}/import-runs?limit=20` → `{ schedule: {schedule, next_run_at, failures, paused}, source: {id, title} | null, runs: [...] }` (`source` null when the data source was deleted).
  - A run whose data source no longer exists fails with "the data source was deleted" and pauses the schedule; the dataset keeps its rows (spec: deleted source).
  - `PUT /api/assets/{id}/import` body `{schedule?, fields?, title?}` — `resource`/`key_field` in the body → 400 "key field and resource cannot change; create a new import" (spec call 2); sets `configured_by = caller`.
  - `POST /api/assets/{id}/import/detach` (Manage) → removes `config.import` and `import_schedule` row; dataset becomes editable.
- Read-only guards: call `ensure_writable` first in `features::replace`, `features::push`, `history::restore`, `conflicts::apply`, `files::create_attachment`, and `schema::put` when a field name/type/nullable changes or a field is added/dropped (alias, order, hidden, domain stay allowed — spec call 6). Relations: `relations::create` refuses an imported dataset as **child** (400), allows it as parent.
- History API returns `actor_label` when `actor` is null.

- [ ] **Step 1: Failing tests.** Unit: `feature_id_is_stable_and_scoped` (same key → same id; other dataset → different id). e2e block "import" (using Task 4's PG fixture schema):
  ```rust
  // import hidran → dataset D; run ok; 3 features; ids == uuid_v5(D, "1"/"2"/"3")
  // source: UPDATE nama of id 2, DELETE id 3, INSERT id 4 → POST refresh → wait for ok
  // run counts: added 1, updated 1, deleted 1; feature 1 history has 1 version (unchanged), feature 2 has 2
  // history of feature 2 latest: actor == null, actor_label == "Sumber data: Src …"
  // refresh again with no change → added 0, updated 0, deleted 0, no new history versions
  // INSERT duplicate-key view source (resource = a view with a duplicated id) import → run error mentioning "more than once"; dataset unchanged
  // DELETE all source rows → refresh → error "source returned no rows"; 3 live rows remain
  // ALTER source: ADD COLUMN status text, DROP COLUMN nama → refresh ok; schema has both "status" and "nama"
  // writes refused with 409: push upsert, PUT features (replace), history restore, conflict apply, attachment create, schema PUT adding a field
  // schema PUT changing only an alias → 200
  // relation: imported D as parent of a new table → 200; as child → 400; child rows keyed to D ids survive a refresh
  // PUT /import {key_field:"nama"} → 400
  // second import D2 from a throwaway source; delete that source → D2 rows kept, refresh → error "data source was deleted", runs.source == null, schedule.paused
  // detach D → push upsert now 200
  ```
- [ ] **Step 2: Run** unit + e2e — Expected: FAIL.
- [ ] **Step 3: Implement** (tests poll `GET import-runs` up to 30 s for status `ok|error`).
- [ ] **Step 4: Run** `cargo test --workspace` and e2e — Expected: PASS, existing e2e tests unchanged.
- [ ] **Step 5: Commit** `feat(api): scheduled import sync engine and read-only datasets`.

### Task 10: Scheduler

**Files:**
- Create: `apps/api/src/datasource/scheduler.rs`
- Modify: `apps/api/src/main.rs` (spawn next to `spawn_housekeeping`), `apps/api/src/routes/imports.rs`, `apps/api/tests/e2e.rs`

**Interfaces:**
- Consumes: Task 9 `run_import`, tables from Task 1.
- Produces: `scheduler::spawn(state: AppState)`; `scheduler::claim_due(state: &AppState, limit: i64) -> Result<Vec<(Uuid /*dataset*/, Uuid /*run*/)>, AppError>` — one statement: select `import_schedule` rows `WHERE NOT paused AND next_run_at <= now()` `FOR UPDATE SKIP LOCKED LIMIT $1`, insert `import_runs(status='queued')` (unique index skips datasets already running), set `next_run_at = now() + interval`; `scheduler::finish(state, dataset_id, run_id, result: &Result<RunSummary, AppError>)` — ok → `failures = 0`; error → `failures + 1`, and at 5 → `paused = true` + notification to the owner (or org admins when `owner_id` is NULL) with link `/workspace/item/{id}`.
- Concurrency: a `tokio::sync::Semaphore(config.import_concurrency)`; each run wrapped in `tokio::time::timeout(import_timeout_secs)`; queued runs from `refresh` / import are picked up by the same loop (tick every `import_tick_secs`, and `refresh` also `notify_one()` a `tokio::sync::Notify` in `Inner` to start immediately).
- Run-time authority (spec call 4): before fetching, `configured_by` must exist, be active and hold Manage on dataset and source; else error "the person who set up this import no longer has access" → counts as failure; notification immediately (not waiting for 5).
- Startup: runs left `running` by a crashed process are marked `error` ("interrupted").
- Saving `PUT /import` un-pauses and resets `failures`.

- [ ] **Step 1: Failing e2e block "scheduler"** (CI and local compose set `GEOHUB_IMPORT_TICK_SECS=2`): import with schedule `15m`, set `next_run_at` in the past via the fixture DB connection, wait ≤ 10 s for a second `ok` run; two `refresh` calls back to back → second is 409 (Review Focus 5); revoke the worker's Manage share on the source after the worker configured an import → next run `error` with "no longer has access", `GET /import-runs` shows `schedule.paused == true`, and the dataset owner has a notification.
- [ ] **Step 2: Run** e2e — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test --workspace` and full e2e — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): import scheduler`.

### Task 11: Web UI

**Files:**
- Create: `apps/web/src/services/api/datasources.ts`, `apps/web/src/components/datasource/{ConfigForm,ResourceBrowser,ImportDialog,ImportPanel}.tsx`
- Modify: `apps/web/src/services/api.ts` (exports), `apps/web/src/types/portal/asset.ts`, `apps/web/src/pages/workspace/WorkspacePage.tsx` (Buat → Sumber data, shown when `can(user,'content:publish')`), `apps/web/src/pages/workspace/AssetDetailsPage.tsx` (datasource overview; imported dataset badge + Settings section `'import'`), Map Studio edit gating (where the Edit panel decides `canEdit`), `apps/web/src/pages/field/FieldPage.tsx` (no add/edit on imported layers), history view label, CSS files next to the touched components.

**Interfaces:**
- Consumes: Task 3/4/9/10 routes.
- Produces: `listKinds(): Promise<DataSourceKind[]>`, `createDataSource(input)`, `putSecrets(id, secrets)`, `testDataSource(id)`, `listResources(id, parent?)`, `describeResource(id, resource)`, `previewResource(id, resource, limit)`, `importResource(id, body)`, `refreshImport(id)`, `listImportRuns(id)`, `updateImport(id, body)`, `detachImport(id)`, `isImported(asset: PortalAsset): boolean` (`asset.config?.import != null`).
- UI copy (Indonesian first): "Sumber data", "Uji koneksi", "Jelajahi", "Pratinjau", "Impor sebagai dataset", "Kunci baris", "Jadwal pembaruan" (Manual / Tiap 15 menit / Tiap jam / Tiap 6 jam / Harian), "Perbarui sekarang", "Diimpor dari {sumber}", "Terakhir diperbarui", "Lepaskan dari sumber", "Tersimpan" (secret placeholder) + "Ganti", "Pembaruan dijeda setelah 5 kegagalan".
- ConfigForm renders `config_schema` with `show_if`; secret fields never prefilled; on edit, empty secret = keep.

- [ ] **Step 1: Typecheck baseline** `docker compose build web` — Expected: PASS before changes.
- [ ] **Step 2: Implement** services, components and page changes.
- [ ] **Step 3: Verify** `docker compose up -d --build web` (runs `npm run typecheck && npm run build`) — Expected: PASS.
- [ ] **Step 4: Browser check** (the user is signed in at `http://localhost:15173`): create a PostgreSQL source pointing at the e2e fixture schema (or a REST source pointing at a public GeoJSON URL), test, browse, preview, import, see the dataset with the badge and run history, press "Perbarui sekarang", confirm edit tools are hidden in Map Studio and Field, detach. Note anything not checked.
- [ ] **Step 5: Commit** `feat(web): data sources and imported datasets`.

### Task 12: Docs

**Files:**
- Modify: `README.md` (feature bullet "Data sources & scheduled import"), `docs/ARCHITECTURE.md` (module row, tables, scheduler, sync step), `SECURITY.md` (secrets at rest + `GEOHUB_SECRETS_KEY` rotation note, outbound network policy incl. the accepted DNS-rebinding window for sqlx Postgres/MySQL, `GEOHUB_DATASOURCE_PRIVATE_HOSTS`, SQLite dir), `.env.example` (all new vars with comments).

- [ ] **Step 1: Write** the docs in English.
- [ ] **Step 2: Verify** every env var named in docs exists in `config.rs` (`grep` each name) — Expected: all found.
- [ ] **Step 3: Commit** `docs: data sources and scheduled import`.
