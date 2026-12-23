# Sync protocol and GeoHub Field

Since 0.1.0; related tables since 0.3.0; maps instead of datasets since 0.14.0. Related: [feature history](feature-history.md) (stored conflicts), [relations](relations.md), [OGC and QGIS](ogc-qgis.md) (the QGIS plugin uses the same protocol).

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

- Installable. Officers download a [field deployment](#field-deployments): its map and the datasets in it, kept in IndexedDB.
- The map is drawn as configured in Map Studio: layer order, symbols, labels, pop-ups, filters, calculated fields, field aliases and field order, basemap and starting view. Layer visibility can be changed on the device and is remembered there; the saved map does not change.
- Features can be added and edited on layers marked *Editable in Field*, when the officer may edit the dataset. Other layers are read-only. Forms are generated from the dataset schema: choice lists, ranges, defaults and required fields.
- The add button opens the form over the lower half of the map (beside it on a wide screen). Points are placed where the pin is, in the middle of the free part of the map, or at the GPS fix itself while the map follows GPS. Tapping the map brings that spot under the pin.
- *Edit geometry* makes the points of an existing feature movable, on every part and ring. Until then its shape cannot be changed by accident. The geometry is sent only when it changed.
- `_gps_accuracy_m` is stored when a point feature was placed by GPS, and cleared when it is moved by hand.
- The form shows the coordinates (latitude, longitude), length or area. They are calculated on the WGS84 ellipsoid on the device and agree with PostGIS `geography` at the size of field features.
- The pin and dragged points snap to the features of every visible layer (see [Snapping](map-studio.md#snapping)); a GPS position does not. It can be turned off in the settings.
- Account and settings (theme, language, side of the map buttons, snapping, sign out) are on the start page, behind the avatar. The side of the buttons and snapping are remembered per device.
- The phone's back button closes the top panel. One history entry stands for all open panels (`FieldSheet.tsx`).
- Services, tiles and rasters are shown only when online. GeoJSON stored in the map works offline, read-only.
- Edits are written locally first and queued. Consecutive edits to the same feature are merged.
- `syncAll()` pushes the queue, then pulls. `syncAll(id)` (*Sync* in the menu of a map) does this for the datasets of one deployment, related tables included.
- *Reload map* in the menu of a map reads its configuration, basemap style and every row again (`since=0`), and drops rows the server no longer returns, for example after a row policy was narrowed: a normal sync only sees changed rows. Unsent edits stay, and the old copy stays usable if the connection is lost halfway.
- *Not sent* (`/field?view=unsent`, with `&map=<id>` for one map) lists the queued edits and attachments (`field/unsent.ts`). An entry links to `/field/<id>?feature=<dataset>:<feature>`, which opens the feature on the map.
- Favorites are those of the catalogue. A choice made offline is kept on the device and sent with the next sync.
- Photos and audio are uploaded after their feature exists on the server (presigned PUT, then `complete`).
- Conflicts keep the server copy and appear under *Masalah sinkron* (Sync issues). Nothing is dropped without the officer discarding it.
- An edit or attachment the server refuses (row outside the officer's policy, share withdrawn, item deleted, server fault) stays queued, is shown in Issues and is tried again on every sync until the officer discards it. The other datasets still sync.
- A save sends only the changed fields, based on the version the officer had opened. If someone else's change arrived while the form was open, the result is a conflict, not an overwrite.
- The edit, its queue entry and its Issues card are written in one transaction, so a closed or crashed app never leaves half of them.
- Field can start without a session (offline, or a dead connection). Syncing gets one first: signed out, the API answers *not found* for every private item, which must not be read as "access withdrawn".
- Datasets are stored once per device, so deployments that share a dataset share its copy and its queue.
- Removing a deployment deletes the datasets no other deployment uses. One with unsent edits is deleted after they are sent.
- A deployment that was withdrawn or deleted stays on the device, read-only, and its queue is still sent.
- An interrupted download continues where it stopped (*Resume*).
- Datasets downloaded by the version that worked per dataset are listed under *Old data*: unsent edits are still sent, and the copy can only be removed.
- The service worker caches the app shell and basemaps (not `/api`), so the map works offline in areas visited before. An [offline basemap](#offline-basemap) is kept apart from that cache.

### Field deployments

A deployment (*Peta Field* in the Indonesian UI) is an asset of type `field` that points to a map (`config = {version: 1, mapId}`). It has its own title, sharing, link (`/field/<id>`) and QR code, so one map can serve several teams.

- Creating it, or pointing it to another map, needs a map the author can view. The API gives the same error for a map that does not exist and one the author cannot see.
- **It gives no access.** Officers need the deployment, its map and the datasets in it. The *Sharing* settings of a deployment check this for each person and team, related tables included, and can add the missing shares: *view*, or *edit* for layers marked *Editable in Field*. An existing share is never lowered or shortened. The check does not test a team against data policies; it says so where a dataset has them.
- It is never public, because Field needs a sign-in. When it is open to the organization, members can only view its layers: visibility never gives edit.
- The deployment page shows each layer as *editable*, *read-only* or *online only* (services, tiles and rasters).

### Offline basemap

- *Offline basemap* in the menu of a map downloads the basemap of one area to the device (`field/basemap.ts`, `BasemapSheet.tsx`). The frame on the map is the area; it starts at the data of the map.
- Only OpenFreeMap basemaps are downloaded. Its [terms](https://openfreemap.org/tos/) allow offline use up to 3,000 tiles and 50 MB per download, with 4 requests at a time. OpenStreetMap's tile server forbids it, and the terms of the others do not clearly allow it: maps with those basemaps use OpenFreeMap Liberty inside the area while there is no connection.
- The size shown before is an estimate. Every area includes about 3 MB of fonts, symbols and world tiles; a dense city has several times as much per tile. A download that would pass 50 MB stops after its first 60 local tiles.
- A stopped or interrupted download can be resumed. A new area replaces the old one once it is complete.
- Tiles are kept in an IndexedDB database of their own, apart from the cache of viewed tiles, and are removed with their map. The style points at them through the `geohub-basemap://` protocol, which goes to the internet for tiles outside the area.
- *Reload map* does not download the basemap again.

### Unsaved forms

- While a form is filled in, its values, photos and changed shape are kept on the device (`field/forms.ts`, `useSavedForm.ts`), also when the app goes to the background. Saving or discarding the form removes them.
- The list of maps marks a map with unsaved forms, and the map offers *Continue* or *Discard*, newest first. A record of a related table opens again under its parent.
- An edit continues from the version it started with, so a change made by someone else in the meantime is still a conflict.
- They live in an IndexedDB database of their own, are never sent, and are removed with their map.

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
- A dataset with more than 50,000 features is not downloaded; its layer is marked *too large for offline*. A related table above that size is not shown.
- Everyone who signs in on a device shares its data, queue and unsaved forms; edits are sent as the person signed in at that moment.
- A deleted feature or a related record in *Not sent* does not open a map: it has no place on one.
- Without a downloaded area, the basemap works offline only where it was viewed online before. Satellite imagery cannot be downloaded.
- Attachments sync only from Field. The QGIS plugin does not handle them.

## Tests

- `apps/api/tests/e2e.rs`:
  - `end_to_end` covers create/update/conflict/denial;
  - `feature_history` covers stored conflicts;
  - `asset_relations` covers the parent-before-child ordering;
  - `field_deployments` (inside `file_export_access`) covers the map check, and that a shared deployment does not open its map.
- `apps/web/src/field/*.test.ts` (`npm test`, in CI) run the real sync code against a stand-in for the API (`src/test/fieldServer.ts`): merging and sending edits, conflicts, refused edits, parents before children, attachments, sync and reload of one map, favorites, *Not sent*, unsaved forms and offline basemaps. The stand-in copies the API's rules by hand, so change it with `routes::features`.
- Screens are checked in the browser.

## Code

- `apps/api/src/routes/features.rs` (`push`, `pull`, `apply_op`)
- `apps/web/src/field/sync.ts`, `apps/web/src/field/deployments.ts`, `apps/web/src/field/db.ts`, `apps/web/src/pages/field/`
- Deployments: `apps/api/src/routes/assets.rs` (`check_field_config`), `apps/web/src/services/api/fieldDeployments.ts`, `apps/web/src/lib/fieldLayers.ts`, `apps/web/src/components/asset/Field*.tsx`
