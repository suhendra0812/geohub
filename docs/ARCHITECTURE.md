# Architecture

```
 Browser / PWA (React, MapLibre, Workbox, IndexedDB)      QGIS (geohub-qgis plugin)
   │  proxy: /api/*, /ogc/*, the rest → web (static)           │ presigned PUT/GET (direct)
   ▼                                         ▼
 proxy (Caddy) ──/api, /ogc──▶ api (Rust/axum) ──S3 SigV4──▶ storage (RustFS / any S3)
                                        │        └──▶ external data sources, OGC services (guarded by `net`)
                                        ▼
                               db (PostgreSQL 17 + PostGIS 3.5)
```

This page is the overview. Each module has its own page under [modules/](README.md#modules).

## Principles

1. **Lightweight.**
   - 4 containers. The API image holds the API binary and the `geohub-ingest` file reader and writer. The API container is read-only, with a tmpfs for file imports and the disk-backed `export-tmp` volume for file exports.
   - No separate tile server, queue or cache.
   - GeoJSON and MVT are assembled in PostgreSQL (`jsonb_build_object`, `ST_AsMVT`) and streamed as is; the API does not re-parse them.
2. **One authorization path.** Every data read goes through `acl::dataset_access` → `geohub_policy::data_access`, then the SQL predicate from `Filter::to_sql`. See [access control](modules/access-control.md).
3. **Large bytes bypass the API.** Files and attachments use presigned URLs.
4. **Offline-first in the field.** Changes are written locally first, then synced per op with optimistic versions. See [sync and Field](modules/sync-field.md).

## API (`apps/api`)

| Module | Responsibility | Page |
|---|---|---|
| `config` | Configuration from env; rejects unsafe configuration in production | |
| `auth`, `acl`, `audit`, `ratelimit` | Identity, API keys, asset permissions, policies, audit, rate limits | [access control](modules/access-control.md) |
| `routes::assets`, `routes::folders` | Content, search, sharing, policies, favorites, folders | [assets and Catalogue](modules/assets-catalogue.md) |
| `routes::features`, `routes::schema`, `routes::tiles`, `routes::files`, `storage` | Feature reads/writes, sync protocol, schema edits, MVT, presigned files | [datasets](modules/datasets.md), [sync and Field](modules/sync-field.md) |
| `routes::history`, `routes::conflicts` | Feature history, restore, stored sync conflicts | [feature history](modules/feature-history.md) |
| `routes::relations` | Parent → child table relations | [relations](modules/relations.md) |
| `routes::datasources`, `routes::imports`, `datasource::*`, `secrets`, `net` | Data sources, imports, scheduler, sealed credentials, outbound network guard | [data sources](modules/data-sources.md) |
| `routes::fileimports`, `fileimport::*` | File uploads, inspect and import jobs, the `geohub-ingest` child process | [file import](modules/file-import.md) |
| `routes::fileexports`, `fileexport::*` | Export jobs: a policy-filtered snapshot streamed into `geohub-ingest write`, uploads and downloads | [file export](modules/file-export.md) |
| `routes::rasters` | Raster assets: `geohub-ingest raster` to a COG in EPSG:3857, and the range proxy the map reads | [hosted rasters](modules/raster.md) |
| `routes::mfa`, `mfa`, `routes::oidc`, `oidc` | Authenticator-app codes and recovery codes; sign-in through an OpenID Connect provider | [single sign-on and two-step verification](modules/sso-mfa.md) |
| `routes::ogc`, `routes::ogc_features` | OGC proxy; OGC API Features at `/ogc` | [OGC and QGIS](modules/ogc-qgis.md) |
| `routes::branding` | Organization branding | [branding](modules/branding.md) |
| `routes::teams`, `routes::admin` | Teams, organization, users, audit, activity, notifications | [access control](modules/access-control.md) |

`crates/policy` is the pure authorization model (roles, sharing, row/column policies → parameterized SQL) and has no I/O.

Migrations (`apps/api/migrations/*.sql`) run automatically on start (`sqlx::migrate!`).

## Data model

| Table | Holds | Page |
|---|---|---|
| `assets` | Every content type; `config` JSONB, `extent`, `storage_key`, `folder_id`, `search` tsvector | [assets](modules/assets-catalogue.md) |
| `features` | `(id, asset_id, geom 4326, props jsonb, version, seq, deleted)` for all hosted datasets and tables | [datasets](modules/datasets.md) |
| `feature_history`, `history_meta`, `sync_conflicts` | Snapshots per change; conflicting sync edits | [feature history](modules/feature-history.md) |
| `asset_relations` | Parent dataset → child table links | [relations](modules/relations.md) |
| `datasource_secrets`, `import_runs`, `import_schedule`, `import_staging` | Sealed credentials; import runs and schedule | [data sources](modules/data-sources.md) |
| `file_imports` | Uploaded files and their inspect or import job (kept 24 hours) | [file import](modules/file-import.md) |
| `file_exports` | Export jobs, their files and the access fingerprint (kept 24 hours) | [file export](modules/file-export.md) |
| `recovery_codes`, `user_identities` | One-time recovery codes (hashed) and the provider accounts linked to users; the TOTP secret is sealed in `users` | [single sign-on and two-step verification](modules/sso-mfa.md) |
| `asset_shares`, `asset_policies` | Sharing and row/column policies | [access control](modules/access-control.md) |
| `sessions`, `api_keys`, `audit_log` | Credentials (hashes only); append-only audit | [access control](modules/access-control.md) |
| `attachments`, `folders` | Feature files in object storage; personal folders | [datasets](modules/datasets.md), [assets](modules/assets-catalogue.md) |

## Web (`apps/web`)

- The portal shell (~95 KB JS) loads first. Map Studio, Field, Admin and App Builder are lazy-loaded, and MapLibre plus the editor (≈590 KB gzip) download only on map routes.
- The access token is held in memory, with an automatic single-flight refresh on 401.
- A Workbox service worker precaches the app shell and caches basemaps (CacheFirst, 30 days). It does **not** cache `/api`.

## Performance notes

- **Asset listing**: one query with `count(*) OVER ()`, plus a GIN full-text index.
- **Feature reads**: one query, with the JSON assembled in the database, and at most 50k features per request.
- **Tiles**: a partial GIST index (`WHERE NOT deleted`), at most 100k features per tile, and `Cache-Control: public` only for public data without policies.
- **Rust release build**: thin LTO, `codegen-units=1`, `panic=abort`, strip.
