# Architecture

```
 Browser / PWA (React, MapLibre, Workbox, IndexedDB)
   │  same-origin /api/*                     │ presigned PUT/GET (direct)
   ▼                                         ▼
 web (nginx-unprivileged) ──/api──▶ api (Rust/axum) ──S3 SigV4──▶ storage (RustFS / any S3)
                                        │
                                        ▼
                               db (PostgreSQL 17 + PostGIS 3.5)
```

## Principles

1. **Lightweight**: 4 containers, one Rust binary (~50 MB image), no separate tile server, queue or cache. GeoJSON and MVT are assembled in PostgreSQL (`jsonb_build_object`, `ST_AsMVT`) and streamed as-is — the API does not re-parse them.
2. **One authorization path**: every data read goes through `acl::dataset_access` → `geohub_policy::data_access`, then the SQL predicate from `Filter::to_sql`.
3. **Large bytes bypass the API**: files and attachments use presigned URLs.
4. **Offline-first in the field**: changes are written locally first, then synced per op with optimistic versions.

## API (`apps/api`)

| Module | Responsibility |
|---|---|
| `config` | Configuration from env; rejects unsafe configuration in production |
| `auth` | Argon2id, JWT, refresh/API keys, `Auth`/`MaybeAuth` extractors, `ReqMeta` |
| `acl` | Bridge between the DB and `geohub-policy` (asset permissions, policies, SQL predicates) |
| `routes::assets` | Content, search, sharing, policies, favorites, access preview |
| `routes::features` | GeoJSON read/replace (including `as_of`), pull/push sync protocol |
| `routes::history` | Per-feature history and restore |
| `routes::conflicts` | Stored sync conflicts: list, apply, dismiss |
| `routes::schema` | Dataset field edits (rename, drop, retype) |
| `routes::relations` | Parent → child table relations, key validation, related counts, package actions |
| `routes::datasources`, `routes::imports` | Data source kinds, secrets, test/browse/preview; imported datasets: create, refresh, run history, settings, detach |
| `datasource::*` | One `Connector` per kind (`postgres`, `mysql`, `sqlite`, `mssql`, `rest`, `arcgis`), guarded HTTP (`http`), sync engine (`sync`), scheduler (`scheduler`) — no axum types, so it can move to a worker |
| `secrets`, `net` | AES-256-GCM sealing of data source credentials; shared outbound network guard (also used by the OGC proxy) |
| `routes::tiles` | MVT per asset |
| `routes::files` | Presigned upload/download, feature attachments |
| `routes::teams`, `routes::admin` | Teams, organizations, users, audit, activity, notifications |
| `routes::ogc` | Anti-SSRF OGC proxy |
| `routes::ogc_features` | OGC API Features Part 1 (read-only) at `/ogc` |
| `storage` | Sans-IO S3 client (`rusty-s3`) — signing only, HTTP via `reqwest` |

Migrations: `apps/api/migrations/*.sql` run automatically on start (`sqlx::migrate!`).

## Data model

- `assets` — one table for every content type; `config` JSONB for definitions (dataset schema, map configuration, OGC), `extent`, `storage_key`, `search` (tsvector via trigger).
- `features` — `(id, asset_id, geom 4326, props jsonb, version, seq, deleted)`. `seq` is a global sequence bumped on every change (trigger) and used as the sync cursor. Deletion is a tombstone so offline clients delete too.
- `feature_history` — a full snapshot of every feature create/update/delete, written by the `features_history` trigger (AFTER INSERT/UPDATE on `features`), so every write path is recorded. A `delete` snapshot keeps the last content before deletion. Per-feature history and `as_of` reads use the same row predicate and column mask, evaluated against each snapshot. Field renames/drops rewrite history too (`SET LOCAL geohub.skip_history`); a type change is recorded as a new version. `history_meta.started_at` marks when recording began.
- `sync_conflicts` — sync edits that lost (stale base version), kept for the dataset manager to review: apply as a new version, or dismiss.
- Tables are `dataset` assets with `config.geometry_type = "none"`; every dataset mechanism (policies, sync, history, schema editor) applies to them unchanged, and writes with a geometry are rejected.
- `asset_relations` — 1:N links from a spatial parent dataset to a child table: `child_key` names the child field holding the parent feature id. That field carries `"relation": "<id>"` in the child schema and is locked against rename, retype and drop. `relations::check_keys` validates keys on every child write path (sync, layer save, restore, conflict apply): a new or changed key must point to a live parent feature the writer can read. A key equal to the latest history snapshot is unchanged, so records of a deleted parent stay editable. Deleting a parent feature keeps its children; deleting either dataset removes the relation (trigger `asset_relations_unmark` clears the marker).
- Data sources are `datasource` assets whose `config` is `{ kind, settings }` without secrets; credentials are one AES-256-GCM-sealed JSON object in `datasource_secrets`. An imported dataset carries `config.import` (`source_id`, `resource`, `key_field`, `geometry_field`, `fields`, `schedule`, `configured_by`).
- Import runs (`datasource::sync`): every page of the resource is staged in `import_staging` (duplicate or empty keys, row/time limits and geometry type are checked first), then one transaction soft-deletes missing rows and upserts only changed ones with ids `UUIDv5(dataset id, canonical key)`. The history trigger stores `actor_label = "Sumber data: <title>"` (from `SET LOCAL geohub.actor_label`). A source that returns no rows never empties a dataset. `import_runs` records each run (one queued/running run per dataset, enforced by a unique index); `import_schedule` holds `next_run_at`, consecutive `failures` and `paused`.
- The scheduler (`datasource::scheduler`) runs in every API process: each tick (`GEOHUB_IMPORT_TICK_SECS`) it reclaims runs whose heartbeat lease expired (2 minutes; a running import beats every 20 s), queues due schedules and claims queued runs with `FOR UPDATE SKIP LOCKED`, up to `GEOHUB_IMPORT_CONCURRENCY` at once; a refresh wakes it at once. Each run re-checks that `configured_by` still manages the dataset and the source; lost access or a deleted source pauses the schedule at once, other errors after 5 in a row, and the owner (or the org admins) is notified.
- Imported datasets are read-only: `acl::dataset_access` reports no write access and every write path (sync, layer save, restore, conflict apply, attachments, schema name/type changes) returns 409 via `acl::ensure_writable`.
- `asset_shares`, `asset_policies` — fine-grained authorization.
- `sessions`, `api_keys` — credentials (hashes only).
- `audit_log` — append-only.
- `attachments` — metadata for per-feature files in object storage.

## Sync protocol (GeoHub Field)

1. **Download**: `GET /api/assets/{id}` (schema), then `GET /api/assets/{id}/sync?since=0` (paged, `has_more`).
2. **Local edit**: written to IndexedDB + a queue; consecutive edits to the same feature are merged.
3. **Push**: `POST /api/assets/{id}/sync {ops:[{op, id, base_version, geometry, properties}]}` — each op in its own transaction → `ok | conflict(+server) | denied | error`.
4. **Pull**: `GET …/sync?since={cursor}` — changes including tombstones; the cursor is stored per dataset.
5. **Attachments**: uploaded once their feature exists on the server (presigned PUT → `complete`).
6. **Related tables**: downloading a parent also downloads its child tables (refreshed on every sync). Pushes go spatial datasets first, then tables. A child op whose parent feature still has a queued op or a rejected one stays queued and shows as *waiting* in Issues; it is never dropped without the user discarding it.

Conflicts are never silently overwritten: the server copy is kept and shown in the *Masalah* (Issues) tab. The server also stores the losing edit in `sync_conflicts`, so the dataset manager can apply it later from *Detail aset → Pengaturan → Konflik sinkron* (Asset details → Settings → Sync conflicts).

## OGC API Features and the QGIS plugin

`routes::ogc_features` serves OGC API Features Part 1 read-only under `/ogc` (landing page, `/ogc/conformance`, the OpenAPI description at `/ogc/api`, `/ogc/collections`, `/ogc/collections/{id}`, `/items` and `/items/{fid}`). It reads through the same permission and row/column policy layer as REST, so a caller sees only what its role, sharing and API key allow; non-spatial tables are not exposed as collections. The QGIS 4 plugin (separate repository `geohub-qgis-plugin`) uses it to view datasets and authenticates with `Authorization: Bearer ghk_…`. Editing does not use OGC: the plugin clones a dataset into a local GeoPackage and pushes changes through the existing `GET/POST /api/assets/{id}/sync` protocol, so versions, conflicts and policies behave as for GeoHub Field.

## Web (`apps/web`)

- The portal shell (~95 KB JS) loads first; Map Studio, Field, Admin, etc. are lazy-loaded. MapLibre and the editor (≈590 KB gzip) are downloaded only on map routes.
- Access token in memory; automatic single-flight refresh on 401.
- Service worker (Workbox): precaches the app shell and caches basemaps (CacheFirst, 30 days) so the map still shows offline in areas visited before; it does **not** cache `/api`.

## Performance — notes

- Asset listing: one query with `count(*) OVER ()`, GIN full-text index.
- Feature reads: one query, JSON assembled in the DB, 50k per request limit (use tiles for large data).
- Tiles: partial GIST index (`WHERE NOT deleted`), 100k features per tile limit, `Cache-Control: public` only for public data without policies.
- Rust release: thin LTO, `codegen-units=1`, `panic=abort`, strip.
