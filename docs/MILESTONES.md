# Milestones

Each milestone is a minor version (see [VERSIONING.md](VERSIONING.md)). What changed in detail is in [CHANGELOG.md](../CHANGELOG.md).

| Version | Date | Milestone | Modules | Pull requests |
|---|---|---|---|---|
| 0.1.0 | 2026-11-27 | Platform core | [access control](modules/access-control.md), [assets & Catalogue](modules/assets-catalogue.md), [datasets](modules/datasets.md), [sync & Field](modules/sync-field.md), [Map Studio](modules/map-studio.md), [App Builder](modules/app-builder.md) | — (monorepo rewrite) |
| 0.2.0 | 2026-11-30 | Feature history & sync conflicts | [feature history](modules/feature-history.md) | #1 |
| 0.3.0 | 2026-12-02 | Tables & asset relations | [relations](modules/relations.md) | #2 |
| 0.4.0 | 2026-12-02 | Data sources & scheduled import | [data sources](modules/data-sources.md) | #3 |
| 0.5.0 | 2026-12-02 | Theme & organization branding | [branding](modules/branding.md) | #4, #5 |
| 0.6.0 | 2026-12-10 | OGC API Features & QGIS editing | [OGC & QGIS](modules/ogc-qgis.md) | #9 |
| 0.7.0 | 2026-12-10 | App Builder linked maps & map-layer sources | [App Builder](modules/app-builder.md) | #10, #11, #12 |
| 0.8.0 | 2026-12-11 | File import & export | [file import](modules/file-import.md), [file export](modules/file-export.md) | #15, #16 |
| 0.9.0 | 2026-12-16 | Hosted rasters & design system | [hosted rasters](modules/raster.md), [design system](design-system.md) | #18, #19, #20 |
| 0.10.0 | 2026-12-17 | Single sign-on, two-step verification & public home | [SSO and MFA](modules/sso-mfa.md), [public home](modules/public-home.md) | #22, #23 |
| 0.11.0 | 2026-12-18 | Runtime modes, SSO settings & asset creation menu | [runtime modes](modules/runtime-modes.md), [assets & Catalogue](modules/assets-catalogue.md), [data sources](modules/data-sources.md) | #26, #27, #28, #29 |
| 0.12.0 | 2026-12-21 | Catalogue and Map Studio redesign | [Map Studio](modules/map-studio.md), [assets & Catalogue](modules/assets-catalogue.md) | #31 |
| 0.13.0 | 2026-12-21 | Raster style & versioned images | [hosted rasters](modules/raster.md), [versioning](VERSIONING.md) | #34 |
| 0.14.0 | 2026-12-22 | GeoHub Field on maps & production deployment | [sync & Field](modules/sync-field.md), [Map Studio](modules/map-studio.md), [deployment](DEPLOYMENT.md) | #40, #49, #51, #52, #53, #54 |
| 0.15.0 | 2026-12-23 | Geometry editing & snapping | [sync & Field](modules/sync-field.md), [Map Studio](modules/map-studio.md), [runtime modes](modules/runtime-modes.md) | #56, #57, #58, #59, #60 |
| 0.16.0 | 2026-12-23 | Offline basemap & form drafts | [sync & Field](modules/sync-field.md) | #62, #63 |
| 0.17.0 | 2026-12-23 | Portal & Map Studio redesign | [design system](design-system.md), [branding](modules/branding.md), [assets & Catalogue](modules/assets-catalogue.md), [Map Studio](modules/map-studio.md) | #65, #66 |

## Before 0.1.0

GeoHub started as `geohub-cms`: separate backend and frontend repositories, from August to September 2026. They were merged into this monorepo on 2026-11-25 with their history kept (`git subtree`). The API was rewritten around the policy engine, object storage and MVT tiles. See [MIGRATION.md](MIGRATION.md).

## 0.1.0 — Platform core

- **API**: a Rust API with one authorization path and a pure policy crate. Also row and column policies, API keys, and an append-only audit log.
- **Storage**: object storage with presigned URLs and vector tiles built in PostGIS.
- **GeoHub Field**: an offline PWA using the versioned sync protocol.
- **Content**: Catalogue with personal folders, an asset details page and a dataset schema editor.
- **Apps**: Map Studio with Map Viewer–style layer properties and per-feature editing, and App Builder with templates and 21 widgets.

## 0.2.0 — Feature history & sync conflicts

- **History**: every feature change is recorded by a trigger. Features can be read as of a date, and an old version can be restored as a new one.
- **Sync conflicts**: losing sync edits are kept for the dataset manager to apply or dismiss.

## 0.3.0 — Tables & asset relations

- **Tables**: datasets without geometry.
- **Relations**: 1:N relations from a spatial parent to child tables, with key checks on every write path.
- **One package**: a parent and its tables show as one unit in Catalogue, sharing and delete.
- **Field**: related records work offline, and children wait for their parent to sync.

## 0.4.0 — Data sources & scheduled import

- **Connectors**: PostgreSQL, MySQL, SQLite, SQL Server, REST and ArcGIS REST, with credentials sealed at rest and a shared outbound network guard.
- **Imports**: imported datasets are read-only mirrors with stable ids, transactional refreshes, a scheduler with leases, and a detach action.

## 0.5.0 — Theme & organization branding

- **Theme**: a topographic-sheet visual theme.
- **Branding**: app name, logo, favicon and home hero per organization.
- **Fix**: only active API keys count toward the 20-key limit.

## 0.6.0 — OGC API Features & QGIS editing

- **OGC API Features**: Part 1, read-only at `/ogc`, under the same policies as REST.
- **QGIS plugin** (separate repository `geohub-qgis`): view datasets over OGC, and clone, edit and push over `/sync`.
- **Web**: a *Connect QGIS* (Connect QGIS) block, the OGC URL on dataset overviews, and an ArcGIS cut-over runbook.

## 0.7.0 — App Builder linked maps & map-layer sources

- **Linked map**: the Map widget can be linked to a saved Map Studio map, which renders identically.
- **Layer sources**: saved map layers can be widget data sources, and a new app can start from a map.
- **ArcGIS form**: simplified to the portal URL plus authentication fields.
- **QGIS plugin**: no longer built into or served by the web image.
- **CI**: E2E tests run serially.
- **Docs**: reorganized per module and milestone, plus versioning.

## 0.8.0 — File import & export

- **File import**: zipped Shapefile, GeoPackage, KML/KMZ, CSV, Excel, DXF and GeoJSON uploaded into new datasets or tables, with the layer, geometry type and CRS chosen on upload.
- **File export**: datasets downloaded as Shapefile, GeoPackage, KML, CSV, Excel or DXF in a chosen CRS, holding only the rows and fields the user may read.
- **`geohub-ingest`**: a sandboxed child process (terrio, no GDAL) that reads and writes the files.

## 0.9.0 — Hosted rasters & design system

- **Hosted rasters**: a GeoTIFF becomes a Cloud Optimized GeoTIFF in EPSG:3857 that Map Studio reads in the browser under the asset's access.
- **Design system**: shared tokens and controls for the web app.

## 0.10.0 — Single sign-on, two-step verification & public home

- **Single sign-on**: sign in through one OpenID Connect provider (Keycloak, Entra ID), verified on the server with PKCE.
- **Two-step verification**: an authenticator-app code with recovery codes for password accounts; an admin can reset it.
- **Public home**: visitors who are not signed in see public content at the root URL, with Sign in at the top right.

## 0.11.0 — Runtime modes, SSO settings & asset creation menu

- **Runtime modes**: `APP_ENV` development opens private hosts and plain http; production (the default) refuses plain http and needs an https public URL.
- **Single sign-on settings**: configure the identity provider in Administration instead of the environment.
- **Create menu**: *Create asset* and *Create app* are separate; asset types are grouped (Create new, Import file, Raster, Database, External services, Tile Service, Upload file) and every new-asset page shares one layout. Database and external services are read-only for now.
- **Tile Service**: WMTS, XYZ and TMS tile-URL layers.
- **Fixes**: SQL Server preview no longer crashes the API, and views or tables without a key can be previewed.
- **Version** shown at the bottom of the home page.

## 0.12.0 — Catalogue and Map Studio redesign

- **Catalogue**: ArcGIS REST and API data sources are labelled *Service*, and dataset, database and service have their own icons.
- **Map Studio data**: everything comes from the Catalogue (scope, type, sort, search); the Import tab and the built-in samples are gone.
- **Layout**: a menu beside the logo, the map name in the top bar, a bottom dock and one panel at a time on phones, a grid toolbox.
- **Per layer type**: rasters and tile services show only *Source* and no *Table* button.
- **Save map**: choose a folder.

## 0.13.0 — Raster style & versioned images

- **Raster style**: a single-band raster can use a color ramp (range, continuous or discrete, inverted); any hosted raster has brightness, contrast, saturation, hue and resampling.
- **Map Studio**: the toolbox is closed until opened; the Catalogue scope is a dropdown (All, My assets, Shared with me).
- **Docker images** are tagged with the release version and `latest`, with a version label.
- **Release workflow** no longer fails when the Release already exists.

## 0.14.0 — GeoHub Field on maps & production deployment

- **GeoHub Field** works on maps from Map Studio instead of datasets, with their symbols, labels, pop-ups, filters and basemap. Offline editing stays.
- **Field deployments**: *Deploy to Field* offers a map to Field as an item with its own sharing; *Editable in Field* chooses the layers officers can edit.
- **No lost edits**: refused edits stay on the device, and a stale form is reported as a conflict instead of overwriting.
- **Map Studio** opens a saved map at its saved position, and saving it again keeps WFS features and the description.
- **Deployment**: Caddy replaces nginx and serves HTTPS for staging and production; release images are published to GHCR.

## 0.15.0 — Geometry editing & snapping

- **GeoHub Field geometry**: the points of an existing feature can be moved, added and removed offline, with undo; coordinates, length and area are shown.
- **GeoHub Field layout**: the map fills the screen, with an account and settings page, a legend and a compass.
- **Snapping** to the corners and edges of visible layers, in Map Studio and in Field.
- **Unsent changes** can be read as a list, and each map on the device has a menu: reload, sync, favorite, remove.
- **Map Studio**: map tools and *Deploy to Field* sit beside *Save*, and the home button goes back to the saved view.
- **Environment label**: everything that is not production is marked beside the logo and in the tab title.

## 0.16.0 — Offline basemap & form drafts

- **Offline basemap**: an officer downloads the basemap of a chosen area to the device, up to 50 MB per map, and can resume an interrupted download.
- **Form drafts**: a form that was not saved in GeoHub Field is kept on the device, with its photos and geometry, when the app closes.
- **Years** are shown without a thousands separator.
- **Automated web tests** run on every pull request.

## 0.17.0 — Portal & Map Studio redesign

- **New look** in both themes, with an accent color each organization can choose.
- **Portal**: navigation in the middle of the top bar, search with `Ctrl K`, and a Catalogue with a sidebar and a summary beside the list.
- **Creating an asset** goes in steps that end with a review, from one *Create* menu.
- **Map Studio**: the map fills the window and the panels float over it; an automatic basemap follows the theme.
- **Lists and tables** are shown in pages of 10 everywhere.
- **One word per concept** in the whole app, listed in [NOMENCLATURE.md](NOMENCLATURE.md).
- **Database**: migration 0016 adds the accent color to the organization's branding.

## Next

These are candidates, not commitments.

In progress outside the code:
- QGIS plugin: manual acceptance in QGIS 4.4, which is the plugin's release condition.

Follow-ups to [hosted rasters](modules/raster.md): raster layers in App Builder's Map widget and a color ramp chooser remain.

Follow-ups to [single sign-on and two-step verification](modules/sso-mfa.md): forced MFA by role, WebAuthn and per-organization providers remain.

Feature candidates, in priority order:
1. **WFS 2.0 output**, for ArcGIS Pro and older systems that cannot read OGC API Features. It must use the same policy layer as `/ogc`.
2. **Map printing, embed codes and signed webhooks**. Webhooks would let other systems react to new Field submissions.
3. Later: **3D Tiles, BIM (IFC) and LiDAR (COPC)**, for facility and building management.
