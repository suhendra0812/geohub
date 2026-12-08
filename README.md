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
| `service` | Map/Feature Service (external) | WMS/WFS/WMTS |
| `tile`, `file`, `app`, `form` | Tile layer, file, app, Survey | |
| **Workspace** | My Content | Single-level personal folders, like My Content |
| **Team** | Group | Member roles: `member` / `manager` |
| **Organization** | Organization | |
| Roles `viewer` · `member` · `publisher` · `admin` | Viewer · User · Publisher · Administrator | |
| **Map Studio** | Map Viewer | |
| **GeoHub Field** | Field Maps / Survey123 | Offline PWA |
| **App Builder** | Experience Builder / Dashboards | Web apps built from widgets, assets of type `app` |

The web UI is in Indonesian; UI labels below are quoted as they appear, with an English gloss.

## Features

- **Content**: asset CRUD, full-text search (`websearch_to_tsquery`), type/tag/bbox filters, favorites, view counts.
- **Hosted data**: all vector features in one PostGIS table (GIST index), versioned, with a global change cursor for sync.
- **Fine-grained security** (see [SECURITY.md](SECURITY.md)):
  - roles + per-user privileges (individual grant/revoke);
  - per-asset sharing to users/teams with `view`/`edit`/`manage` permission and an **expiry date**;
  - **row & column policies** on datasets (deny-by-default), enforced in REST, vector tiles, export and sync;
  - Argon2id, 15-minute access token + per-device rotating refresh token (HttpOnly cookie), instant session revocation;
  - personal API keys (optionally read-only, expiring, only the hash stored);
  - account lockout after repeated failed logins, rate limiting, append-only audit log.
- **Object storage**: upload/download directly between the browser and S3 via presigned URLs; the API only authorizes and verifies. Per-organization storage quota. Photo/audio attachments per feature.
- **Vector tiles**: `GET /api/tiles/{asset}/{z}/{x}/{y}.pbf` (ST_AsMVT) under the same policies.
- **GeoHub Field (PWA)**: installable, download datasets for offline use (IndexedDB), capture points/lines/polygons with GPS, forms generated from the dataset schema, photos, edit queue, automatic sync, per-feature conflict detection.
- **Map Studio**: an ArcGIS Map Viewer–style map editor — each layer has Filter, Style (single / category / color or size ramp), templated Pop-ups, Labels, Fields (alias, format, order), Expressions (computed fields) and Source; the attribute table opens from a layer and docks below the map. **Edit** panel (right bar): create features from templates (one per style category), draw on the map and fill in the attribute form (alias, required, choice list, range, default values from the dataset schema); click a feature on the map to change its attributes and geometry or delete it. Hosted datasets are saved per feature through the versioned sync API (row/column policies apply, other people's changes are not overwritten).
- **App Builder**: build web apps and dashboards without code on a drag & drop grid (react-grid-layout) with separate desktop and phone layouts. Templates: Blank Canvas, Map Viewer, Showcase Map, KPI Dashboard, Operations Dashboard, Data Editor, Data Explorer, Analytic Report. 21 widgets: map, legend, layer list, basemap gallery, search, bookmarks, coordinates, table, details, list, filter, editor, export, chart (13 kinds, Apache ECharts), KPI, gauge, text, image, embed, button, divider. Filters, selection and map extent are linked across widgets; all data still goes through the dataset's permissions and row/column policies. Public apps open without login at `/apps/view/{id}`.
- **Asset details** (`/workspace/item/:id`, *Kelola → Detail aset* / Manage → Asset details): *Ringkasan* (Overview: map preview, description, layer list, metadata), *Data* for datasets/forms (attribute table with search, sort and paging; field list), and *Pengaturan* (Settings: general info, sharing, data security, files, delete).
- **Dataset schema**: *Detail aset → Data → Field* to add, rename, retype, require, describe, set defaults for, and constrain (choice list / range) each field. Renames and drops also update stored data and row/column policies in one transaction; risky changes (dropping a field used by a policy filter, a type change that cannot convert, requiring a field that still has empty values) are rejected with an explanation. GeoHub Field uses these choice lists, ranges and defaults in its forms.
- **Feature history**: every create/update/delete of a dataset feature is recorded in full (actor, time, version). *Detail aset → Data*: a per-row history button shows the timeline with the changed fields and a *Kembalikan versi ini* (Restore this version) button (saved as a new version); *Lihat per tanggal* (View as of) shows the table as it was at a given time (`GET /api/assets/{id}/features?as_of=…`). Row/column policies apply to every version.
- **Sync conflicts**: GeoHub Field edits that lost because the server data had already changed are kept on the server; the dataset manager reviews them in *Pengaturan → Konflik sinkron* (Settings → Sync conflicts; submitted vs. on server) and then *Terapkan* (Apply) or *Abaikan* (Dismiss).
- **Tables & relations**: a *table* is a dataset without geometry (*Buat → Tabel* / Create → Table). On a spatial dataset, *Pengaturan → Relasi* (Settings → Relations) links it to child tables 1:N, e.g. hydrants → inspections. Each child record stores its parent feature id in a locked key field, and the server checks it on every write. Parent and tables show as one package: tables fold under their parent in Workspace, the parent has a *Tabel terkait* (Related tables) tab and an "Inspeksi (n)" column, and sharing, visibility and delete can be applied to the related tables too. Related records always use the table's own permissions and policies. In GeoHub Field, the parent's form lists its records and adds new ones offline; children wait until their parent has synced.
- **Data sources & scheduled import**: save a connection to PostgreSQL/PostGIS, MySQL/MariaDB, SQLite, SQL Server, a REST API (JSON or GeoJSON) or an ArcGIS REST service as its own item (*Buat → Sumber data* / Create → Data source; publishers and admins). Credentials are stored encrypted and never shown again. Browse the source, preview a table, endpoint or layer, and import it as a dataset — spatial when it has geometry, a table when it does not. Imported datasets are read-only mirrors refreshed manually (*Perbarui sekarang*) or on a schedule (every 15 minutes to daily); each row keeps a stable id derived from its source key, so history and relations survive refreshes, and a refresh is applied in one transaction (a failed or empty fetch never changes the dataset). Related tables of an imported dataset stay editable, and *Lepaskan dari sumber* (Detach) turns it into an ordinary dataset.
- **Workspace & folders**: your own content can be grouped into single-level personal folders (like ArcGIS Online My Content). Move items with checkboxes + a dialog or by dragging onto a folder; deleting a folder returns its contents to the root folder. Moving folders does not change the "modified" date.
- **QGIS**: a QGIS 4 plugin (separate repository) views datasets through OGC API Features Part 1 (read-only, `/ogc`) and edits them through the sync API (clone, edit, push). The web image serves the plugin repository at `/qgis/plugins.xml`; *Pengaturan → Keamanan akun* shows the connection steps and a dataset overview shows its OGC URL.
- **OGC**: import WMS/WFS/WMTS through a proxy hardened against SSRF.
- **Branding**: admins set the app name, logo and home-page hero (title, description, background image) in *Organisasi → Branding*, with a live preview. The sign-in page, header, browser tab and GeoHub Field use it; empty fields fall back to GeoHub. Images (PNG, JPEG, WebP or SVG; logo up to 512 KB, hero up to 1.5 MB) are checked by content, stored in the database and served from `GET /api/branding/{org}/{logo|hero}`; `GET /api/branding` is public so the sign-in page can show the brand.

## Quick start

The web image also packages the QGIS plugin, so clone the plugin repository
**next to** this one (`../geohub-qgis-plugin`; private, needs access):

```sh
git clone <geohub-url> geohub
git clone git@github.com:suhendra0812/geohub-qgis-plugin.git geohub-qgis-plugin
cd geohub
```

If the sibling folder is missing, `docker compose build web` fails with an
"additional context ... not found" error. The image packages whatever is
checked out in that folder (branch, uncommitted edits included), so check out
the plugin release you mean to ship before building.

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

### Distribution (QGIS plugin repository)

With `GEOHUB_PUBLIC_URL` set (e.g. `https://gis.jababeka.com`), the web image
serves a QGIS plugin repository at `/qgis/plugins.xml` plus the plugin zip at
`/qgis/geohub_qgis-<version>.zip`. In QGIS: *Plugins → Settings → Add repository*
with `<GEOHUB_PUBLIC_URL>/qgis/plugins.xml`. Without `GEOHUB_PUBLIC_URL` no index
is written and `/qgis/plugins.xml` returns 404.

**Production must set `GEOHUB_PUBLIC_URL`.** Without it the OGC API
(`/ogc`, including the OpenAPI `servers` URL) builds its links from the request's
`Host` and `X-Forwarded-Proto` headers, which a client controls; those responses
are sent `Cache-Control: private, no-cache` so they are never shared, but the
links are only trustworthy with a fixed public URL.

Check (set `WEB_PORT` to your web port, default 5173):

```sh
P=${WEB_PORT:-5173}
docker compose build web && GEOHUB_PUBLIC_URL=http://localhost:$P docker compose up -d web
curl -fsS localhost:$P/qgis/plugins.xml | grep -q "download_url>http://localhost:$P/qgis/geohub_qgis-0.1.0.zip" \
  && curl -fsSI localhost:$P/qgis/geohub_qgis-0.1.0.zip | grep -q '200' && echo OK
```

## Repository layout

```
apps/api        Rust API (axum) + SQL migrations + E2E tests
apps/web        React + Vite + PWA (Map Studio, Workspace, Field, Admin)
crates/policy   Pure authorization model (roles, sharing, row/column policies → parameterized SQL)
docs/           Architecture & design notes
```

The QGIS plugin lives in a separate private repository, `geohub-qgis-plugin`, cloned next to `geohub` (the web image builds it from `../geohub-qgis-plugin`).

The git history of `geohub-cms-backend` and `geohub-cms-frontend` is preserved
(imported with `git subtree` into `apps/api` and `apps/web`).

Further documentation: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
[SECURITY.md](SECURITY.md) · [docs/MIGRATION.md](docs/MIGRATION.md).
