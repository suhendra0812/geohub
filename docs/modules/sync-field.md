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
  - `asset_relations` covers the parent-before-child ordering.
- No web unit-test runner; Field is verified in the browser.

## Code

- `apps/api/src/routes/features.rs` (`push`, `pull`, `apply_op`)
- `apps/web/src/field/sync.ts`, `apps/web/src/field/db.ts`, `apps/web/src/pages/field/`
