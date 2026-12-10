# Assets and Workspace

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
- **Folders** (`0002_folders.sql`): single-level personal folders. Each item sits in at most one of its owner's folders; `NULL` means the root.
  - Items move with checkboxes and a dialog, or by dragging onto a folder (`POST /api/assets/move`).
  - Deleting a folder returns its items to the root.
  - Moving an item and viewing it do not change its "modified" date.
- **Asset details** (`/workspace/item/:id`, *Kelola → Detail aset* / Manage → Asset details):
  - *Ringkasan* (Overview): map preview, description, layer list, metadata and the OGC URL;
  - *Data* for datasets and forms: attribute table and fields;
  - *Pengaturan* (Settings): general, sharing, data security (policies), relations, sync conflicts, import, files, delete.
- **Add content**: *Buat* (Create) offers a dataset from GeoJSON, a table, an OGC service and a data source.

## Decisions

- **A single `assets` table** instead of one table per type. Search, sharing, folders and audit work the same for every type, and new types (such as `datasource`) need no new plumbing.

## Limits

- Folders are one level deep and personal; there are no shared folders.

## Code

- `apps/api/src/routes/assets.rs`, `apps/api/src/routes/folders.rs`
- `apps/web/src/pages/workspace/`, `apps/web/src/components/workspace/`, `apps/web/src/components/asset/AssetPanels.tsx`
