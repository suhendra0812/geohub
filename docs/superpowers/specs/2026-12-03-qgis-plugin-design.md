# GeoHub for QGIS: plugin editing and read-only OGC API Features

Status: design, awaiting approval · 2026-12-03

## Intent

PT Jababeka is replacing ArcGIS with GeoHub. The architecture document
(`01-arsitektur-dan-technology-stack.md`, Phase 1) requires a configured
QGIS desktop as part of the platform, and the JI (Jababeka Infrastructure)
team will keep **editing data from QGIS** after migration. Their data still
lives in ArcGIS today and will be brought in through the existing ArcGIS REST
data-source connector.

Today QGIS cannot reach GeoHub at all: GeoHub only *consumes* OGC services
(`/api/ogc/proxy`), it does not publish any. The user chose the editing model
of the GratisGIS QGIS plugin (studied, not copied — see Constraints): layers
are viewed through OGC API Features, edited in a local GeoPackage clone, and
sent back with an explicit **Push edits** action.

GeoHub is a better fit for that model than GratisGIS itself: the server
already has a versioned offline-sync protocol (built for GeoHub Field) that
detects conflicts by version and stores the losing edit for review.
GratisGIS has no version token and guesses from timestamps.

## Goals

1. **View in QGIS without cloning.** Any dataset the user may read can be
   added to QGIS as an OGC API Features layer, read-only, with row/column
   policies applied exactly as in REST and vector tiles.
2. **Edit in QGIS.** A GeoHub QGIS plugin lets a user browse their content,
   clone a dataset into a local GeoPackage, edit with normal QGIS tools
   (saving as often as they like, closing QGIS, continuing tomorrow), and
   push the edits back.
3. **Every QGIS edit goes through the existing sync path**
   (`POST /api/assets/{id}/sync`), so row/column write policies, feature
   history, audit, conflict storage, relation-key checks and the read-only
   rule for imported datasets all apply with no new server-side write logic.
4. **Conflicts are never silent.** An edit made against a stale version is
   reported to the QGIS user and stored on the server in
   *Pengaturan → Konflik sinkron* for the dataset manager.
5. **Pull updates.** The user can refresh a clone with other people's changes
   without losing unpushed local edits.

## Non-goals (this project)

- WFS / WFS-T, WMS, WCS, WMTS publishing.
- OGC API Features Part 4 (transactions over OGC API). Editing goes through
  the plugin only.
- Publishing new datasets or whole QGIS projects from QGIS to GeoHub.
- Opening GeoHub maps (Map Studio styling) in QGIS, or saving QGIS styles to
  GeoHub.
- Attachments (photos/documents) in QGIS. The attachment API exists; a later
  iteration can add it.
- Editing related tables (1:N) from QGIS. They can be cloned read-only only if
  trivial; otherwise left out (see "Left to the builder").
- Schema changes (add/rename/drop fields) from QGIS. Schema is managed in
  GeoHub (*Detail aset → Data → Field*).
- OAuth / SSO. GeoHub has no OAuth server.

## Anti-goals (failure even if it works)

- Any write path from QGIS that bypasses `/sync` (and so bypasses policies,
  history or audit). Direct QGIS → PostGIS connections are out.
- Overwriting someone else's newer edit without the QGIS user being told.
- Losing local edits: on a failed push, a crash, a refresh, or QGIS closing.
- Leaking hidden columns or out-of-policy rows through OGC API Features,
  paging, `numberMatched`, extents, or error messages.
- Copying AGPL code from the GratisGIS plugin into this repository.

## Decisions made with the user

- Priority: QGIS editing for JI is the first Phase 1 project (before ArcGIS
  migration completeness, raster/COG and file import/export).
- The JI team edits from QGIS.
- Editing model: GratisGIS-style plugin (clone → edit → push), with
  OGC API Features for viewing. Chosen over WFS-T and over OGC API Features
  Part 4.
- **JI migration has a transition period.** Each JI layer is imported through
  the ArcGIS connector and stays a read-only mirror of ArcGIS (refreshed on a
  schedule) while editing continues in ArcGIS. On that layer's cut-over day
  it is detached (*Lepaskan dari sumber*, existing
  `POST /api/assets/{id}/import/detach`); from then on GeoHub is the master
  and the JI team edits it from QGIS. Cut-over is per layer. No two-way sync
  with ArcGIS.

### Consequences for this project

- The plugin must handle imported datasets gracefully: they can be viewed
  and cloned, but the clone opens read-only with the reason shown
  ("Diimpor dari sumber data — bisa diedit setelah dilepas dari sumber").
  `GET /api/assets/{id}` already tells whether an asset is imported; use it
  for the message (the pull's `can_write` is the authority).
- After a layer is detached, an existing read-only clone does not become
  editable silently: *Get latest* re-reads `can_write`, and if it turned true
  the plugin offers to enable editing on the clone.
- Add a short cut-over runbook to `docs/MIGRATION.md`: final refresh → stop
  edits in ArcGIS for that layer → *Perbarui sekarang* → check counts →
  *Lepaskan dari sumber* → users re-run *Get latest* / clone in QGIS.

## Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| **A. WFS 1.1/2.0 + WFS-T** | Most mature QGIS editing; but GML/Filter XML work, and QGIS's built-in save gives no clean place for version checks or a conflict dialog. | Not chosen. |
| **B. OGC API Features + Part 4** | Modern JSON API; QGIS can edit since 3.32, but Part 4 is still an OGC draft and QGIS was not shown to send a version on save, so stale overwrites go undetected. | Kept for **read-only viewing**; not used for editing. |
| **C. QGIS → PostGIS directly** | Fastest; bypasses every GeoHub control, and the single JSONB `features` table looks wrong in QGIS. | Rejected (anti-goal). |
| **D. Plugin: clone → edit → push over `/sync`** (GratisGIS concept) | New component to build and distribute (Python plugin); reuses the server's versioned sync and conflict store exactly as GeoHub Field does. | **Chosen**, combined with B read-only. |

## Design

### Part 1 — Server: read-only OGC API Features

New router under `/ogc` (outside `/api`, conventional for OGC clients):

| Path | Content |
|---|---|
| `GET /ogc` | Landing page (links to `conformance`, `collections`, `api`). |
| `GET /ogc/conformance` | Core, GeoJSON, OAS30, Features Part 1 only. |
| `GET /ogc/api` | Minimal OpenAPI 3.0 document, linked from the landing page as `service-desc` (QGIS 4.4 OAPIF requires it). |
| `GET /ogc/collections` | One collection per **spatial dataset the caller can read** (tables without geometry are excluded). `id` = asset UUID, `title` = asset title, `extent.spatial.bbox` from `assets.extent`, CRS84. |
| `GET /ogc/collections/{id}` | Single collection. |
| `GET /ogc/collections/{id}/items` | GeoJSON FeatureCollection. Params: `limit` (default 1000, max 10 000), `offset` paging with `next` link, `bbox` (CRS84). `numberReturned` always; `numberMatched` only if it is computed under the same row predicate. |
| `GET /ogc/collections/{id}/items/{fid}` | Single feature (404 if out of policy — identical to not existing). |

- Reuse the existing query building from `features::read` (`row_predicate`,
  `masked_props`, `acl::dataset_access`). The OGC handlers are a thin
  formatting layer; they add no new access logic.
- Feature `properties` exclude system fields; the feature `id` is the GeoHub
  feature UUID. Output CRS is CRS84 only (data is stored in EPSG:4326); no
  `crs` parameter in this project.
- Auth: the existing `Auth`/`MaybeAuth` extractors. QGIS sends the personal
  API key as `Authorization: Bearer ghk_…` (configured in QGIS Auth Manager as
  an "API Header" auth). Anonymous callers see public datasets only, exactly
  like today's REST.
- Content negotiation: JSON only (`application/json`,
  `application/geo+json`). No HTML pages.
- `/ogc` is proxied by the web container like `/api` (nginx config).

### Part 2 — Plugin: GeoHub for QGIS

Separate private repo `geohub-qgis-plugin` (cloned next to `geohub`; moved out of `apps/qgis-plugin/` on 2026-12-08) (Python 3.12, PyQt6 via `qgis.PyQt`, **QGIS 4.x**
only — the JI team uses QGIS 4; QGIS 3 support is not declared now, but the code stays portable to QGIS 3.40 so it can be enabled later). Written from scratch.

**Connection**
- *GeoHub → Connect*: portal URL + personal API key. The key is stored in the
  QGIS Auth Manager (encrypted), never in project files or the GeoPackage.
- On connect, call `GET /api/me` to show who is signed in and to detect a
  read-only key (editing UI disabled for read-only keys).

**Browse**
- A QGIS Browser provider "GeoHub" with *Workspace* (own content, folders),
  *Shared with me*, and *Organization* nodes, using `GET /api/assets`
  (filters already exist) and `GET /api/folders`. Only `dataset` assets are
  listed; tables without geometry appear but can only be cloned, not viewed
  via OGC.
- Double-click / *Add to map* adds the dataset as a native QGIS **OAPIF**
  layer pointing at `/ogc` with the same auth config (read-only viewing).
- Context menu *Clone for editing…*.

**Clone**
- Pull all changes with `GET /api/assets/{id}/sync?since=0` (follow
  `has_more` / `cursor`) and the schema with `GET /api/assets/{id}/schema`.
- Write a GeoPackage in a user-chosen folder (default: a `GeoHub` folder in
  the QGIS profile) containing:
  - **one feature layer per geometry family present** (point / line /
    polygon, promoted to multi-types), because GeoHub datasets do not declare
    a single geometry type; a dataset with one family produces one layer;
  - fields typed from the schema (`text`→String, `integer`→Int64,
    `decimal`→Double, `boolean`→Bool, `date`→Date/DateTime), plus hidden
    system columns `geohub_id` (UUID) and `geohub_version` (int);
  - QGIS form config from the schema: alias, not-null, default, coded-value
    domain → Value Map widget, range → Range widget; system columns hidden
    and read-only; for hidden-by-policy fields nothing is written (they were
    never received);
  - a `geohub_baseline` table: `geohub_id`, `version`, `hash` of the
    GeoPackage representation of geometry+attributes at clone/pull time;
  - a `geohub_meta` table: portal URL, asset id, title, cursor, `can_write`,
    readable `fields`, clone time.
- The layer(s) are added to the project in a group named after the dataset.
- If `can_write` is false, the layer is opened read-only and labelled so.

**Edit**
- Normal QGIS editing; *Save Layer Edits* saves to the GeoPackage only.
- New features get `geohub_id` = new UUID v4 via a default-value expression
  (`uuid('WithoutBraces')`), so the client-generated id required by `/sync`
  exists from the moment of creation.
- Pending changes are computed, not tracked: compare each row's current hash
  to `geohub_baseline` → updated; row with no baseline → created; baseline
  with no row → deleted. This survives saving, closing QGIS and moving the
  file. Unsaved edits in the QGIS edit buffer must be saved (or the user is
  asked to) before pushing.

**Push** (*GeoHub → Push edits*, also on the layer context menu)
- Shows a summary (n created / updated / deleted) and sends
  `POST /api/assets/{id}/sync` in batches of ≤ 1 000 ops (server limit
  `MAX_SYNC_OPS`):
  - created/updated → `upsert` with `base_version` = baseline version (none
    for creates), full geometry, and the changed properties only (server
    merges properties on live rows);
  - deleted → `delete` with `base_version`.
- Per-op result handling (the server reports each op separately):
  - `ok` → update baseline (`version` from result, new hash) and
    `geohub_version` on the row;
  - `conflict` → the server has stored the conflict for the dataset manager.
    The plugin keeps the local row as-is (still pending), and lists it in a
    **Conflicts** dialog showing *mine* vs *server* (from the returned server
    copy). The user picks per feature: **Keep server** (overwrite local row
    with the server copy and rebase baseline) or **Keep mine** (rebase
    baseline to the server version, so the next push is an intentional
    overwrite on top of the current version);
  - `denied` / `error` → shown with the server message; the row stays pending.
- A push is resumable: if the network fails mid-way, rows already accepted
  have their baselines updated; the rest remain pending.

**Pull** (*GeoHub → Get latest*)
- `GET /sync?since=<cursor>`; for each incoming change:
  - row not locally modified → replace row and baseline;
  - row locally modified and server version moved → mark as conflict and
    show it in the same Conflicts dialog (nothing is overwritten
    automatically);
  - tombstone → delete local row and baseline unless locally modified (then
    conflict).
- Store the new cursor.

**Distribution**
- Build a plugin zip in CI and publish it in a **private QGIS plugin
  repository** (a `plugins.xml` + zip) served by GeoHub's web container at
  `/qgis/plugins.xml`, so Jababeka users add one repository URL in QGIS.
  Not submitted to plugins.qgis.org in this project.

### Part 3 — Web

- *Pengaturan akun → Kunci API* (account settings → API keys): add a short
  "Hubungkan QGIS" (Connect QGIS) help block with the portal URL, the plugin
  repository URL, and a link to create a key.
- Asset details for datasets: show the OGC API Features URL
  (`…/ogc/collections/{id}`) with a copy button.

## Constraints

- Server: Rust/axum/sqlx as in `apps/api`; must pass `cargo fmt`,
  `cargo clippy -D warnings`, `cargo test`. No new server write logic for
  features — writes only through `features::push`.
- Security: every OGC response goes through `acl::dataset_access`; hidden
  columns never appear in properties or queryables; out-of-policy rows are
  indistinguishable from non-existent rows. Rate limiting and audit as for
  `/api`.
- Plugin: **QGIS 4.x only** (Qt6/PyQt6; `qgisMinimumVersion=4.0`, `qgisMaximumVersion=4.99`), Python 3 standard library + what QGIS
  ships (no extra pip dependencies), Windows first (JI users) but no
  Windows-only code.
- Licensing: the GratisGIS plugin is AGPL-3.0-or-later. Its concept was
  studied; **no code, tests or text may be copied**.
- Docs and code comments in English; GeoHub web UI strings in Indonesian
  (with English translation file entries). Plugin UI strings: Indonesian.
- Existing API keys auth (`Authorization: Bearer ghk_…`) is reused; read-only
  keys must be unable to push (already enforced server-side).

## Testing

- Server E2E (extend `apps/api/tests/e2e`): OGC collections list only
  readable spatial datasets; `items` honours row and column policies (same
  fixtures as the existing REST/tile policy tests), bbox, paging and `next`;
  `items/{fid}` 404 outside policy; anonymous sees only public; read-only key
  can read OGC.
- Plugin unit tests (pytest, no QGIS needed) for the pure parts: change
  detection from baseline, push-plan building and batching, result handling
  (ok / conflict / denied / error), pull merge rules.
- Manual acceptance in QGIS 4.4 (OSGeo4W) on Windows against a local stack: connect,
  browse, view OGC layer, clone, edit (create/update/delete, multi-geometry
  dataset), push, provoke a conflict from GeoHub Field / Map Studio, resolve
  both ways, pull, close and reopen QGIS with pending edits.

## Calls made after the builder check (author's calls — correct if wrong)

These override the Design section where they differ.

1. **Read-only key detection.** `GET /api/me` does not expose a key's
   read-only flag. The plugin uses `can_write` from the sync pull response
   (it already reflects read-only keys) and disables editing per clone.
   `/api/me` is used only to show who is connected.
2. **Schema source.** `GET /api/assets/{id}/schema` needs Manage permission
   and returns samples from all rows, so the plugin does **not** use it. It
   reads `config.schema` from `GET /api/assets/{id}` (available to anyone who
   can view the asset) and keeps only fields listed in the pull response's
   `fields`.
3. **Properties not in the schema** (or datasets with no schema): cloned as
   **read-only text** fields so users can still see them; never pushed.
4. **Geometry type round-trip.** Clone layers use multi-types. A hidden column
   `geohub_geomtype` stores each row's original GeoJSON type; on push a
   single-part Multi* geometry is converted back to the single type if the row
   was single (new features take the type of their layer's dominant stored
   type). Rows with NULL geometry go to an attribute-only layer
   "(tanpa geometri)". GeometryCollection rows are not cloned; the clone
   dialog reports how many were skipped and they are never touched by push.
5. **Rows that leave the user's read scope.** Pull cannot report them without
   leaking (the server does not know what the client holds). Accepted and
   documented: if a push of such a row returns `denied`, the plugin offers
   *Hapus dari salinan lokal* (remove from local copy). A *Clone ulang*
   (re-clone) action rebuilds the GeoPackage from scratch, carrying pending
   edits over by `geohub_id`. No server change.
6. **Collection extent.** If the caller's read scope is unrestricted, use
   `assets.extent`. If any row rule applies, compute `ST_Extent` under the
   row predicate for that request (only for `/collections/{id}` and the
   `/collections` list entries that are restricted). Never return the full
   extent to a restricted caller.
7. **Dates.** Schema type `date` maps to QGIS **DateTime** if any stored value
   of that field carries a time part, else **Date**. The plugin writes values
   back in the same ISO 8601 form it read (date-only `YYYY-MM-DD`, or full
   RFC 3339 with offset).
8. **Rate limiting.** `/api` has no global limiter; add a per-route limiter
   for `/ogc/*` in the same style as the OGC proxy (`ogc.rs`).
9. **Auth extractor names.** Use `Auth` and `MaybeAuth` (there is no
   `OptionalAuth`); `MaybeAuth` rejecting bad credentials is fine.
10. **Plugin distribution.** The web image gets the plugin through a compose
    `additional_contexts` entry (`qgisplugin=../geohub-qgis-plugin`, a sibling checkout) and a build stage
    that zips it. `plugins.xml` is rendered at container start from a template
    with a new `GEOHUB_PUBLIC_URL` env var (nginx's templates mechanism), so
    no deployment-specific URL is baked into the image. CI builds the zip and
    uploads it as an artifact too.

## Left to the builder

- Exact Python module layout of the plugin and the browser-provider
  implementation details.
- Hash function and canonicalisation of the GeoPackage representation.
- (settled) `/ogc/api` is served — QGIS 4.4 requires it.
- Whether related tables are clonable read-only in this project (only if it
  needs no server change).
