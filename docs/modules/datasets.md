# Datasets, schema, tiles and files

Since 0.1.0. Related: [feature history](feature-history.md), [relations](relations.md) (tables), [data sources](data-sources.md) (imported datasets), [sync and Field](sync-field.md).

## Purpose

Store vector data hosted in GeoHub, let managers shape its schema safely, and serve it as GeoJSON, vector tiles and files under the same policies.

## How it works

### Features

- **The `features` table** stores every hosted dataset: `(id, asset_id, geom 4326, props jsonb, version, seq, deleted)`.
  - `version` is bumped on every change by the `features_bump` trigger.
  - `seq` is a global change cursor used by sync.
  - Deletes are tombstones, so offline clients delete too.
- **Reads** (`GET /api/assets/{id}/features`) take one query. PostgreSQL assembles the GeoJSON and the API streams it as is. A request returns at most 50,000 features; use tiles for larger data.
- **Layer save** (`PUT …/features`, Map Studio) updates only the rows that changed.

### Schema editor (`routes::schema`)

*Detail aset → Data → Field* lets a manager add, rename, retype, require, describe, set defaults for, and constrain each field (choice list or range).

Renames and drops also rewrite stored data, history and row/column policies in one transaction. Three risky changes are rejected with an explanation:
- dropping a field used by a policy filter;
- a type change that cannot convert the stored values;
- requiring a field that still has empty values.

GeoHub Field uses the choice lists, ranges and defaults in its forms.

### Vector tiles (`routes::tiles`)

- `GET /api/tiles/{asset}/{z}/{x}/{y}.pbf` is built by `ST_AsMVT` under the caller's policies, so no separate tile server is needed.
- It uses a partial GIST index (`WHERE NOT deleted`) and allows at most 100,000 features per tile.
- `Cache-Control: public` is sent only for public data without policies.

### Files and attachments (`routes::files`, `storage`)

- File bytes never pass through the API:
  - uploads and downloads go directly between the browser and S3-compatible storage through presigned URLs (`…/upload`, `…/upload/complete`, `…/download`);
  - the API only authorizes the request and verifies the result.
- Feature attachments (photos, audio) follow the same flow (`…/features/{fid}/attachments`, `/api/attachments/{aid}`).
- Each organization has a storage quota.
- `storage` is a sans-IO S3 client (`rusty-s3`): it only signs requests, and `reqwest` sends them.

## Decisions

- **One `features` table** for all datasets, with JSONB properties. Schema changes need no DDL, and one GIST index serves every dataset.
- **GeoJSON and MVT are built in the database.** The API does not parse geometry, which keeps the binary small and fast.

## Limits

- Vector data only. There is no raster or COG hosting yet.
- Files are imported through [file import](file-import.md) and exported through [file export](file-export.md).

## Tests

`apps/api/tests/e2e.rs` (`end_to_end`) covers:
- policies in REST and tile content;
- offline sync;
- folders;
- presigned upload and download;
- the OGC proxy SSRF guard;
- schema management (rename with data and policies, domains, guards).

## Code

- `apps/api/migrations/0001_init.sql`
- `apps/api/src/routes/features.rs`, `schema.rs`, `tiles.rs`, `files.rs`, `apps/api/src/storage.rs`
- `apps/web/src/components/SchemaEditor.tsx`, `apps/web/src/components/AttributeTable.tsx`, `apps/web/src/pages/catalogue/AddVectorAssetPage.tsx`
