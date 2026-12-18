# GeoHub

A lightweight, fast web GIS platform — inspired by ArcGIS Online, with a
fine-grained security model, object storage, and an offline-capable PWA field
app.

| Component | Technology | Location |
|---|---|---|
| API | Rust 1.98 · axum 0.8 · sqlx 0.9 (Tokio) | [`apps/api`](apps/api) |
| Access policy engine | Pure Rust, no I/O, 23 unit tests | [`crates/policy`](crates/policy) |
| Web + PWA | React 18 · Vite 6 · MapLibre GL · Workbox | [`apps/web`](apps/web) |
| Database | PostgreSQL 17 + PostGIS 3.5 | `docker-compose.yml` |
| Object storage | S3-compatible (default: RustFS 1.0, Rust) | `docker-compose.yml` |

Only **4 containers** (db, storage, api, web). The API image is ~50 MB (distroless,
non-root, read-only filesystem). Vector tiles are built directly by PostGIS through
the API, so no separate tile server is needed.

## Nomenclature

GeoHub uses its own terms. Rough ArcGIS Online equivalents:

| GeoHub | ArcGIS Online | Notes |
|---|---|---|
| **Asset** | Item | One model for all content |
| `dataset` | Hosted Feature Layer | Vector data in the `features` table |
| `map` | Web Map | Map configuration (layers, basemap, view) |
| `service` | Map/Feature Service (external), shown as *Layanan Eksternal* | WMS/WFS |
| `tile` | Tile layer (*Tile Service*) | WMTS, XYZ, TMS |
| `datasource` | Connection to a database or external service, shown as *Database* | read-only |
| `file`, `app`, `form` | File, app, Survey | |
| **Workspace** | My Content | Single-level personal folders, like My Content |
| **Team** | Group | Member roles: `member` / `manager` |
| **Organization** | Organization | |
| Roles `viewer` · `member` · `publisher` · `admin` | Viewer · User · Publisher · Administrator | |
| **Map Studio** | Map Viewer | |
| **GeoHub Field** | Field Maps / Survey123 | Offline PWA |
| **App Builder** | Experience Builder / Dashboards | Web apps built from widgets, assets of type `app` |

The web UI is in Indonesian; UI labels in these docs are quoted as they appear, with an English gloss.

## Features

Current version: **0.7.0** (see [CHANGELOG.md](CHANGELOG.md) and [docs/MILESTONES.md](docs/MILESTONES.md)).

| Module | What it does |
|---|---|
| [Access control](docs/modules/access-control.md) | Roles with per-user privileges, sharing to users/teams with expiry, deny-by-default row & column policies enforced in REST, tiles, sync, history and OGC; API keys; lockout, rate limits, append-only audit ([SECURITY.md](SECURITY.md)) |
| [Assets & Workspace](docs/modules/assets-workspace.md) | One model for all content, full-text search, personal folders, asset details |
| [Datasets](docs/modules/datasets.md) | Hosted vector data in PostGIS, safe schema editor, MVT tiles, presigned files and attachments |
| [Sync & GeoHub Field](docs/modules/sync-field.md) | Offline PWA: GPS capture, schema-driven forms, photos, edit queue, per-feature conflict detection |
| [Map Studio](docs/modules/map-studio.md) | Map Viewer–style layer styling, pop-ups, labels, expressions, and per-feature editing |
| [App Builder](docs/modules/app-builder.md) | No-code apps and dashboards: 21 widgets, linked Map Studio maps, map layers as data sources |
| [Feature history](docs/modules/feature-history.md) | Every change recorded, view as of a date, restore, stored sync conflicts |
| [Tables & relations](docs/modules/relations.md) | Tables without geometry linked 1:N to spatial datasets, shown as one package, offline in Field |
| [Data sources](docs/modules/data-sources.md) | PostgreSQL, MySQL, SQLite, SQL Server, REST and ArcGIS imported as read-only mirrors on a schedule |
| [File import](docs/modules/file-import.md) | Shapefile, GeoPackage, KML/KMZ, CSV/Excel, DXF and GeoJSON uploaded into new datasets, with the layer, geometry type and CRS chosen on upload |
| [File export](docs/modules/file-export.md) | Datasets downloaded as Shapefile, GeoPackage, KML, CSV, Excel or DXF in a chosen CRS, holding only the rows and fields the user may read |
| [Hosted rasters](docs/modules/raster.md) | A GeoTIFF becomes a Cloud Optimized GeoTIFF that Map Studio reads from storage in the browser, under the asset's access |
| [Public home](docs/modules/public-home.md) | The root URL shows public content to visitors who are not signed in, with Sign in at the top right |
| [Development and production modes](docs/modules/runtime-modes.md) | `APP_ENV` opens private hosts and plain http for trying external services in development; production stays closed and https-only |
| [Single sign-on and two-step verification](docs/modules/sso-mfa.md) | Sign in through the organization's OpenID Connect provider (Keycloak, Entra ID), and protect password accounts with an authenticator-app code and recovery codes |
| [OGC & QGIS](docs/modules/ogc-qgis.md) | OGC proxy for WMS/WFS/WMTS; read-only OGC API Features at `/ogc`; QGIS plugin editing over sync |
| [Branding](docs/modules/branding.md) | Organization name, logo, favicon and home hero; light, dark and topographic themes |

## Quick start

```sh
git clone <geohub-url> geohub
cd geohub
```

```sh
cp .env.example .env      # change every secret; set GEOHUB_ADMIN_PASSWORD (≥12 characters)
docker compose up -d --build
```

- Web: <http://localhost:5173> (log in with `GEOHUB_ADMIN_USERNAME` / `GEOHUB_ADMIN_PASSWORD`)
- Field app: <http://localhost:5173/field> → "Install app" in the phone browser
- API health: <http://localhost:5173/health>

The first admin and organization are created automatically **only** when the
database has no users yet. There are no built-in credentials in the image. Remove
`GEOHUB_ADMIN_PASSWORD` from `.env` after the first start.

### Local development

```sh
docker compose up -d db storage                       # PostGIS + RustFS
cd apps/api && cargo run                              # API on :8080 (reads .env / env vars)
cd apps/web && npm ci && npm run dev                  # Vite on :5173, proxies /api → :8080
```

API variables for a local run: `DATABASE_URL`, `JWT_SECRET`, `S3_ENDPOINT`,
`S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `GEOHUB_ADMIN_*` (see
[`apps/api/src/config.rs`](apps/api/src/config.rs)).

### Testing

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace                                 # unit tests (policy, auth, SSRF, rate limit)

# end-to-end against a running stack
GEOHUB_E2E_URL=http://127.0.0.1:8080 GEOHUB_E2E_PASSWORD=... cargo test -p geohub-api --test e2e
# optional: also run the checks that need direct database access
GEOHUB_E2E_DB_URL=postgres://geohub:...@127.0.0.1:5432/geohub

cd apps/web && npm run typecheck && npm run build
```

The E2E tests verify: login/refresh/logout, sharing to teams, row+column policies
(REST **and** vector tile content), offline sync (create/update/conflict/denial),
feature history (per-snapshot policies, `as_of`, restore, stored conflicts),
anonymous access, read-only API keys, presigned upload/download to object storage,
the SSRF guard, and the audit log.

### Public URL

**Production must set `GEOHUB_PUBLIC_URL`** (e.g. `https://gis.jababeka.com`). Without it the OGC API
(`/ogc`, including the OpenAPI `servers` URL) builds its links from the request's
`Host` and `X-Forwarded-Proto` headers, which a client controls; those responses
are sent `Cache-Control: private, no-cache` so they are never shared, but the
links are only trustworthy with a fixed public URL.

## Repository layout

```
apps/api        Rust API (axum) + SQL migrations + E2E tests
apps/web        React + Vite + PWA (Map Studio, Workspace, Field, App Builder, Admin)
crates/policy   Pure authorization model (roles, sharing, row/column policies → parameterized SQL)
docs/           Architecture, modules, milestones, versioning
scripts/        Maintenance scripts (version bump)
```

The QGIS plugin lives in a separate private repository, `geohub-qgis`, and is built and released there as a zip; this repository does not build or serve it.

The git history of `geohub-cms-backend` and `geohub-cms-frontend` is preserved
(imported with `git subtree` into `apps/api` and `apps/web`).

Further documentation: [docs/README.md](docs/README.md) (index) ·
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) ·
[CHANGELOG.md](CHANGELOG.md) · [docs/VERSIONING.md](docs/VERSIONING.md).
