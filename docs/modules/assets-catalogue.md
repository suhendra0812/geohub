# Assets and Catalogue

Since 0.1.0. Related: [access control](access-control.md), [datasets](datasets.md).

## Purpose

One model for all content (maps, datasets, apps, files, services, data sources), with search, sharing, and personal organization similar to ArcGIS Online *My Content*.

## How it works

- **`assets`** is one table for every type: `map`, `dataset`, `service`, `tile`, `file`, `app`, `form` and `datasource`.
  - `config` (JSONB, at most 1 MB) holds the type's definition: dataset schema, map configuration, OGC settings, app layout.
  - Other columns: `extent`, `storage_key`, `folder_id`.
  - `search` is a tsvector maintained by a trigger.
- **Listing** (`GET /api/assets`):
  - full-text search through `websearch_to_tsquery`, with type, tag and bbox filters;
  - one query with `count(*) OVER ()` for paging;
  - also covers favorites and view counts.

  `config.import` cannot be set through this API; only the import routes set it.
- **Sharing and visibility**: `GET/PUT /api/assets/{id}/shares`, visibility on the asset, and `GET /api/assets/{id}/access` for an access preview. Rules are in [access control](access-control.md).
- **Folders** (`0002_folders.sql`): single-level personal folders. Each item sits in at most one of its owner's folders; `NULL` means the root. *Buat Baru → Folder baru* (or the button in the folder panel of *Aset saya*) creates one.
  - Items move with *Pilih* (Select), which shows checkboxes, and a dialog, or by dragging onto a folder (`POST /api/assets/move`).
  - Deleting a folder returns its items to the root.
  - Moving an item and viewing it do not change its "modified" date.
- **Asset details** (`/catalogue/item/:id`, *Kelola → Detail aset* / Manage → Asset details):
  - *Ringkasan* (Overview): map preview (only for datasets with geometry and processed rasters), description, layer list, metadata and the OGC URL;
  - *Data* for datasets and forms: attribute table and fields;
  - *Pengaturan* (Settings): general, sharing, data security (policies), relations, sync conflicts, import, files, delete.
- **Browsing**: scopes (all, mine, shared, favorites) and asset types are in a sidebar; the type is in the URL (`/catalogue?type=app`). The type filter uses `GET /api/assets?facet=`, the type as shown: `service` includes ArcGIS and REST data sources, `datasource` is databases only. Below 1024px they become tabs and a list. A click selects an item and shows its summary (`AssetDrawer.tsx`): beside the list from 1280px, over it below that. A double click or *Open* opens the item (`lib/assetRoute.ts`).
- **Add content**: one *Buat Baru* (Create) menu, grouped as Peta & aplikasi (Map Studio, App Builder), Dataset baru (vector dataset, table), Impor file, Raster, Database, Layanan eksternal (ArcGIS REST, OGC WMS/WFS, API), Layanan tile (WMTS, XYZ Tiles, TMS) and Unggah file. Every new-asset page ends with the same card (title, description, folder, access). Database and external-service connections are read-only for now: nothing is copied.
- **Tile Service** items are raster tiles read live. WMTS uses its capabilities document; XYZ and TMS take a `{z}/{x}/{y}` URL template (`TMS` flips the Y axis), with tile size and zoom limits. They are saved as `tile` items with `config.kind = "ogc"` and `service_type` `WMTS`, `XYZ` or `TMS`. Earlier WMTS items stay `service` items and keep working. Vector tile URLs are not supported yet.

## Decisions

- **A single `assets` table** instead of one table per type. Search, sharing, folders and audit work the same for every type, and new types (such as `datasource`) need no new plumbing.

## Limits

- Folders are one level deep and personal; there are no shared folders.

## Code

- `apps/api/src/routes/assets.rs`, `apps/api/src/routes/folders.rs`
- `apps/web/src/pages/catalogue/`, `apps/web/src/components/catalogue/`, `apps/web/src/components/asset/AssetPanels.tsx`
