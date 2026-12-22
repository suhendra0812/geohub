# Sync protocol and GeoHub Field

Since 0.1.0; related tables since 0.3.0. Related: [feature history](feature-history.md) (stored conflicts), [relations](relations.md), [OGC and QGIS](ogc-qgis.md) (the QGIS plugin uses the same protocol).

## Purpose

Let field officers collect and edit data offline on a phone, and send the edits back without silently overwriting anyone. The same protocol serves every offline client: GeoHub Field and the QGIS plugin.

## How it works

### Protocol (`routes::features`)

1. **Download**:
   - `GET /api/assets/{id}` for the schema;
   - then `GET /api/assets/{id}/sync?since=0`, paged with `has_more`.

   The pull response carries `can_write`, the readable `fields`, and `cursor`.
2. **Push**: `POST /api/assets/{id}/sync {ops:[{op, id, base_version, geometry, properties}]}`.
   - `op` is `upsert` or `delete`, and the client generates the feature id, so ids exist offline.
   - At most `MAX_SYNC_OPS` (1000) ops per request.
   - Each op runs in its own transaction and returns `ok` (new version), `conflict` (with the server copy), `denied` or `error`.
   - Properties are merged on live rows, so a client may send only the changed fields.
3. **Pull**: `GET …/sync?since={cursor}` returns changes, including tombstones. `features.seq` is a global sequence bumped on every change and is the cursor.

The server never overwrites a newer version: an op with a stale `base_version` is a conflict. It also stores the losing edit in `sync_conflicts` for the dataset manager. Row and column write policies, relation-key checks and the read-only rule for imported datasets all apply per op.

### GeoHub Field (`/field`, PWA)

- Installable. Datasets are downloaded to IndexedDB. Points, lines and polygons are captured with GPS through forms generated from the dataset schema: choice lists, ranges, defaults and required fields.
- Edits are written locally first and queued. Consecutive edits to the same feature are merged.
- `syncAll()` pushes the queue, then pulls.
- Photos and audio are uploaded after their feature exists on the server (presigned PUT, then `complete`).
- Conflicts keep the server copy and appear in the *Masalah* (Issues) tab. Nothing is dropped without the officer discarding it.
- The service worker caches the app shell and basemaps (not `/api`), so the map works offline in areas visited before.

### Field deployments

A deployment is an asset of type `field` that points to a map (`config = {version: 1, mapId}`). It has its own title, sharing, link (`/field/<id>`) and QR code, so one map can serve several teams.

- Creating it, or pointing it to another map, needs a map the author can view. The API gives the same error for a map that does not exist and one the author cannot see.
- **It gives no access.** Officers need the deployment, its map and the datasets in it. The *Sharing* settings of a deployment check this for each person and team, related tables included, and can add the missing shares: *view*, or *edit* for layers marked *Editable in Field*. An existing share is never lowered or shortened. The check does not test a team against data policies; it says so where a dataset has them.
- It is never public, because Field needs a sign-in. When it is open to the organization, members can only view its layers: visibility never gives edit.
- The deployment page shows each layer as *editable*, *read-only* or *online only* (services, tiles and rasters).
- GeoHub Field does not list deployments yet; it still works per dataset.

### Related tables

- Downloading a parent dataset also downloads each related table the officer can view. The tables are refreshed on every sync, and are reached through the parent form instead of their own list entry.
- The parent form lists each relation as "<name> (n)", opens records, and has *+ <name>* to add one with the key prefilled and hidden.
- Push order is spatial datasets first, then tables (`pushOrder`).
- A child op whose parent feature still has a queued or rejected op stays queued. It is shown as *waiting for <parent>* in Issues (`waitingParent`), and is sent once the parent syncs or is dismissed.

## Decisions

- **One op per transaction** with a per-op result. A batch never fails as a whole, so a partial network failure is resumable.
- **Optimistic versions, not timestamps,** to detect conflicts.
- **Children wait for their parent** instead of being denied and dropped. An inspection made for a hydrant created offline must never be lost.

## Limits

- No automatic merge of conflicting edits; a person chooses.
- Attachments sync only from Field. The QGIS plugin does not handle them.

## Tests

- `apps/api/tests/e2e.rs`:
  - `end_to_end` covers create/update/conflict/denial;
  - `feature_history` covers stored conflicts;
  - `asset_relations` covers the parent-before-child ordering;
  - `field_deployments` (inside `file_export_access`) covers the map check, and that a shared deployment does not open its map.
- No web unit-test runner; Field is verified in the browser.

## Code

- `apps/api/src/routes/features.rs` (`push`, `pull`, `apply_op`)
- `apps/web/src/field/sync.ts`, `apps/web/src/field/db.ts`, `apps/web/src/pages/field/`
- Deployments: `apps/api/src/routes/assets.rs` (`check_field_config`), `apps/web/src/services/api/fieldDeployments.ts`, `apps/web/src/lib/fieldLayers.ts`, `apps/web/src/components/asset/Field*.tsx`
