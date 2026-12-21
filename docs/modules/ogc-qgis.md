# OGC services and QGIS

The OGC proxy exists since 0.1.0. OGC API Features and QGIS editing since 0.6.0. Related: [sync and Field](sync-field.md), [data sources](data-sources.md), [MIGRATION.md](../MIGRATION.md) (cutting an ArcGIS layer over).

## Purpose

- **Consume** external WMS/WFS/WMTS services in maps, through a proxy guarded against SSRF.
- **Publish** datasets to desktop GIS: QGIS users view any dataset they may read as an OGC API Features layer, and edit through the GeoHub QGIS plugin without bypassing policies, history or conflict detection.

## How it works

### OGC proxy (`routes::ogc`)

`/api/ogc/proxy` fetches remote OGC capabilities, tiles and features for *Tambah layer OGC* (Add OGC layer):
- it uses the shared outbound guard in `net`, and is limited to `OGC_PROXY_ALLOWLIST` when that is set;
- it is rate-limited to 120/min.

See [SECURITY.md §6](../../SECURITY.md#6-ogc-proxy-anti-ssrf).

### OGC API Features Part 1, read-only (`routes::ogc_features`)

| Path | Content |
|---|---|
| `GET /ogc` | Landing page; `service-desc` links to `/ogc/api` |
| `GET /ogc/conformance` | Core, GeoJSON, OAS 3.0 |
| `GET /ogc/api` | OpenAPI 3.0 description with server-relative paths (QGIS 4 requires it) |
| `GET /ogc/collections`, `/ogc/collections/{id}` | One collection per **spatial** dataset the caller can read; `id` = asset UUID |
| `GET /ogc/collections/{id}/items` | GeoJSON; `limit` (default 1000, max 10 000), `offset` with a `next` link, `bbox` (CRS84) |
| `GET /ogc/collections/{id}/items/{fid}` | One feature; 404 when outside policy, the same as missing |

- Reads go through `acl::dataset_access`, the row predicate and the column mask, exactly like REST and tiles. Out-of-policy rows are indistinguishable from missing rows.
- A row-restricted caller gets an extent computed under its predicate, never the full `assets.extent`.
- Output is CRS84 and JSON only. Tables without geometry are not collections.
- Auth uses the usual extractors, so QGIS sends a personal API key as `Authorization: Bearer ghk_…`. Anonymous callers see public datasets only.
- Rate limit: 600/min per user or IP.
- Links are built from `GEOHUB_PUBLIC_URL`, falling back to the request's `Host` and `X-Forwarded-Proto`. Responses are `Cache-Control: private, no-cache`. **Production must set `GEOHUB_PUBLIC_URL`.**
- The web container proxies `/ogc` to the API, like `/api`.

### QGIS plugin contract

The plugin lives in the separate private repository `geohub-qgis` (QGIS 4, Python, PyQt through `qgis.PyQt`). It is released there as a zip and installed with *Install from ZIP*. This repository neither builds nor serves it. The plugin uses only existing endpoints:

| Plugin step | Endpoint |
|---|---|
| Connect: who is signed in | `GET /api/me` |
| Browse own, shared and organization content | `GET /api/assets`, `GET /api/folders` |
| View a dataset | `/ogc/collections/{id}/items` as a native QGIS OAPIF layer |
| Schema | `config.schema` from `GET /api/assets/{id}`, limited to the pull's `fields` |
| Clone, then *Get latest* | `GET /api/assets/{id}/sync?since=…` |
| Push edits | `POST /api/assets/{id}/sync`, ≤ 1000 ops per batch |

- The clone is a GeoPackage with one layer per geometry family, plus baseline and meta tables.
- Pending changes are computed by comparing each row with the baseline, so they survive saving, closing QGIS and moving the file.
- `can_write` from the pull is the authority for editing. It covers read-only API keys and imported datasets; a detached dataset becomes editable on the next *Get latest*.

### UI

- *Pengaturan → Keamanan akun* (Settings → Account security) has a *Hubungkan QGIS* (Connect QGIS) block with the portal URL, install steps, and a link to create an API key.
- A dataset's *Ringkasan* (Overview) shows its OGC collection URL with a copy button.

## Decisions

- **Editing through the plugin and `/sync`, viewing through OGC API Features.**
  - WFS-T was rejected: GML and XML filter work, and QGIS's built-in save gives no place for version checks.
  - OGC API Features Part 4 is still a draft, and QGIS does not send a version on save, so stale overwrites would go undetected.
  - Direct PostGIS access was rejected because it bypasses every control.
- **No new server write logic.** QGIS writes through the same path as Field, so policies, history, audit, conflicts, relation keys and the read-only import rule all apply.
- **Clean-room plugin.** The editing model follows the GratisGIS plugin's concept. Its code is AGPL-3.0, and none of it is copied.
- **Distribution outside the web image** (since 0.7.0). The plugin has its own release cycle.

## Limits

- No WFS/WMS publishing.
- No OGC API transactions.
- No CRS other than CRS84.
- No schema changes, attachments or related-table editing from QGIS.
- No publishing of new datasets from QGIS.

## Tests

- `apps/api/tests/e2e.rs` (`ogc_features`) covers:
  - collections only for readable spatial datasets;
  - row and column policies on items;
  - `bbox`, paging and `next`;
  - 404 outside policy;
  - anonymous access;
  - read-only keys;
  - the restricted extent;
  - list extents.
- The plugin's own tests live in `geohub-qgis`. Manual acceptance in QGIS 4.4 is a release condition for the plugin.

## Code

- `apps/api/src/routes/ogc.rs`, `apps/api/src/routes/ogc_features.rs`
- `apps/web/src/components/OgcImportPanel.tsx`, `apps/web/src/pages/catalogue/AddOgcAssetPage.tsx`, `apps/web/src/pages/settings/SecurityPage.tsx`
