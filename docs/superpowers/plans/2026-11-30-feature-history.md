# Feature History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record every change to a hosted feature, and use those records to support:
- per-feature history;
- reading a dataset as of a past time;
- restoring an old version;
- server-side review of sync conflicts.

Row and column policies apply to all of these.

**Architecture:**
- An `AFTER INSERT OR UPDATE` trigger on `features` writes a full snapshot into a new `feature_history` table.
- `features` stays the source of truth for tiles, sync, export and Field.
- New read paths alias history rows as `f`, so the existing `masked_props()` and `row_predicate()` helpers apply unchanged.
- Sync conflicts are inserted into `sync_conflicts` inside `apply_op`.

**Tech Stack:**
- API: Rust (axum 0.8, sqlx 0.9), PostgreSQL 17 + PostGIS 3.5.
- Web: React 18 + TypeScript (Vite).
- Tests: the e2e suite runs against a live docker stack.

**Spec:** `docs/superpowers/specs/2026-11-30-feature-history-design.md`

## Global Constraints

- Never commit `.env` or `.certs`. The repo stays private.
- Work on a feature branch (`feat/feature-history`), never directly on `main`.
- Migration `0003_feature_history.sql` only adds new objects. Do not alter `features` columns. Rollback = drop the trigger, the function and the two new tables.
- All UI copy uses `tx('<Indonesian>', '<English>')`.
- CI gates must pass:
  - `cargo fmt --all -- --check`;
  - `cargo clippy --all-targets -- -D warnings`;
  - `cargo test --workspace`;
  - web `npx tsc --noEmit` and `npm run build`;
  - e2e.
- Every new endpoint goes through `acl::dataset_access` (or `acl::require_permission` for manage-only endpoints). Row and column policies apply to every new read path.

## Commands used throughout

- **E2E (requires a rebuilt API):**
  ```
  docker compose up -d --build api && set -a && . ./.env && set +a && GEOHUB_E2E_URL=http://127.0.0.1:${API_PORT} GEOHUB_E2E_PASSWORD=$GEOHUB_ADMIN_PASSWORD cargo test -p geohub-api --test e2e -- --nocapture
  ```
  Run it from the repo root in bash. Redirect output to a file and read the tail.
- **Typecheck:**
  ```
  MSYS_NO_PATHCONV=1 docker run --rm -v "D:/Users/suhendra/Development/geohub/apps/web:/app" -w /app node:24-alpine npx tsc --noEmit
  ```
- **Web build check:** `docker compose up -d --build web`.

The e2e file has one large `end_to_end` test. New tests go into a **new `#[tokio::test] async fn feature_history()`** in `apps/api/tests/e2e.rs`. It reuses the `Api` helper and creates its own run-scoped users, team, dataset and policies, following the pattern in `end_to_end`.

## Review Focus

1. **Policies changed after an edit.** History and as_of are evaluated with the *current* policy against old snapshots. A user who just lost access to a row must not see that row's old versions. Covered by the Task 1 test `history_hides_versions_outside_scope`.
2. **Feature id from another dataset** in `/assets/{A}/features/{fid}/history` or `/restore`. Expect 404, never another dataset's rows. Covered in Task 1 and Task 4.
3. **`as_of` that is malformed or in the future.** Malformed → 400. Future → same as now. Covered in Task 3.
4. **Two edits in one transaction** produce distinct versions with the same `at`, and the unique `(feature_id, version)` constraint never trips. The `features_bump` trigger guarantees this. Task 2's replace test exercises it via `replace_all`.
5. **Applying a conflict whose feature was deleted since** → the feature is revived with the submitted content (upsert) or the apply is a no-op (delete). Covered in Task 5.

---

### Task 1: History table, trigger, backfill and the per-feature history endpoint

**Files:**
- Create: `apps/api/migrations/0003_feature_history.sql`
- Create: `apps/api/src/routes/history.rs`
- Modify: `apps/api/src/routes/mod.rs` (declare `pub mod history;`, add route)
- Modify: `apps/api/src/routes/features.rs` (make `masked_props` `pub(crate)`)
- Test: `apps/api/tests/e2e.rs` (new `feature_history` test)

**Interfaces:**
- Produces:
  - **Table `feature_history`:**
    - `id BIGSERIAL PK`
    - `feature_id UUID NOT NULL`
    - `asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE`
    - `version INT NOT NULL`
    - `op TEXT NOT NULL CHECK (op IN ('create','update','delete'))`
    - `geom GEOMETRY(Geometry,4326)`
    - `props JSONB NOT NULL`
    - `actor UUID REFERENCES users(id) ON DELETE SET NULL`
    - `at TIMESTAMPTZ NOT NULL`
    - `UNIQUE (feature_id, version)`
    - Indexes: `(feature_id, version DESC)` and `(asset_id, at)`.
  - **Table `history_meta`:** one row, `started_at TIMESTAMPTZ NOT NULL DEFAULT now()`, inserted by the migration.
  - **Table `sync_conflicts`:** columns exactly as in the spec. Partial index `(asset_id) WHERE resolved_at IS NULL`. Created here so the migration is one file; it is used in Task 5.
  - **Trigger function `features_history()`**, `AFTER INSERT OR UPDATE ON features FOR EACH ROW`:
    - Returns early when `current_setting('geohub.skip_history', true) = 'on'`.
    - Returns early on UPDATE when `OLD.geom IS NOT DISTINCT FROM NEW.geom AND OLD.props = NEW.props AND OLD.deleted = NEW.deleted`.
    - INSERT → op `create`, with NEW values.
    - UPDATE with `NOT OLD.deleted AND NEW.deleted` → op `delete`, with **OLD** geom/props, NEW version, NEW updated_by, NEW updated_at.
    - Any other UPDATE → op `update`, with NEW values.
  - **Backfill:** `INSERT INTO feature_history … SELECT id, asset_id, version, 'create', geom, props, created_by, updated_at FROM features WHERE NOT deleted`.
  - `pub(crate) fn masked_props(fields_param: usize) -> String` (now visible from `history.rs`).
  - **`GET /api/assets/{id}/features/{fid}/history?before_version=<i32>`**, handled by `history::feature_history`:
    - Response `{ "feature_id", "history_start", "versions": [ { "version", "op", "at", "actor": { "id", "username" } | null, "geometry", "properties" } ] }`.
    - Newest first, at most 200 versions.
    - 404 when no version is visible.

- [ ] **Step 1: Write the failing test** `feature_history` (first block, `history_records_versions`)

Admin creates a dataset with one feature (`{"name":"A","district":"Cikarang","pop":1}`). Read it with `GET /features` to get `fid`. Then:
- push `upsert` (base_version 1, pop 2);
- push `delete` (base_version 2).

Assertions:
```rust
let (s, h) = admin.get(&format!("/api/assets/{ds}/features/{fid}/history")).await;
assert_eq!(s, StatusCode::OK, "{h}");
let v = h["versions"].as_array().unwrap();
assert_eq!(v.iter().map(|x| x["op"].as_str().unwrap()).collect::<Vec<_>>(), ["delete", "update", "create"]);
assert_eq!(v[0]["properties"]["pop"], 2, "delete snapshot keeps last content");
assert_eq!(v[1]["properties"]["pop"], 2);
assert_eq!(v[2]["properties"]["pop"], 1);
assert_eq!(v[0]["actor"]["username"], admin_user);
assert!(h["history_start"].is_string());
// a feature id from another dataset is not found
let (s, _) = admin.get(&format!("/api/assets/{other_ds}/features/{fid}/history")).await;
assert_eq!(s, StatusCode::NOT_FOUND);
```

- [ ] **Step 2: Add the second block, `history_hides_versions_outside_scope`**

Setup:
- A worker in a team has an `edit` share.
- Policy `row_filter district eq "Cikarang"`, `fields ["name","district"]`.
- Admin creates feature B with `district:"Bekasi", pop:5`, then updates it to `district:"Cikarang", pop:6` (the move *into* scope).

Assertions on the worker's view of B's history:
```rust
assert_eq!(versions.len(), 1, "pre-move Bekasi version hidden");
assert_eq!(versions[0]["properties"]["district"], "Cikarang");
assert!(versions[0]["properties"].get("pop").is_none(), "hidden column masked");
```

Then admin moves B back to `"Bekasi"`. The worker still sees exactly 1 version (the Cikarang one).

Then admin deletes the Cikarang-only policy and adds one with `row_filter district eq "Nowhere"`. The worker's history request now returns 404.

- [ ] **Step 3: Run to verify it fails**

Run: the E2E command.
Expected: FAIL in `feature_history` with status 404 or 405 on the history route. `end_to_end` still passes.

- [ ] **Step 4: Write `0003_feature_history.sql`** with the objects listed under Produces. The trigger function is plpgsql and returns NULL (AFTER trigger).

- [ ] **Step 5: Implement `history::feature_history`**

```rust
pub async fn feature_history(
    State(state): State<AppState>,
    MaybeAuth(p): MaybeAuth,
    Path((id, fid)): Path<(Uuid, Uuid)>,
    Query(q): Query<HistoryQuery>,
) -> Result<Json<Value>>
```
- `HistoryQuery { before_version: Option<i32> }`.
- Call `acl::dataset_access`. If `!access.can_read()`, return 404.
- Query `feature_history f LEFT JOIN users u ON u.id = f.actor`, with `WHERE f.asset_id = $1 AND f.feature_id = $2 AND ($3::int IS NULL OR f.version < $3)`.
- Use `row_predicate(&access.read_rows, p.as_ref(), "f.props", "f.geom", 5)` and `masked_props(4)`. Order by `version DESC`, `LIMIT 200`.
- Empty result → `AppError::NotFound`.
- `history_start` comes from `SELECT started_at FROM history_meta`.
- Register `.route("/api/assets/{id}/features/{fid}/history", get(history::feature_history))`.

- [ ] **Step 6: Run to verify it passes**

Run: the E2E command, then `cargo clippy --all-targets -- -D warnings` and `cargo fmt --all -- --check`.
Expected: both e2e tests pass; clippy and fmt are clean.

- [ ] **Step 7: Commit**

```bash
git add apps/api/migrations/0003_feature_history.sql apps/api/src/routes/history.rs apps/api/src/routes/mod.rs apps/api/src/routes/features.rs apps/api/tests/e2e.rs
git commit -m "feat(api): feature history table, trigger and per-feature history endpoint"
```

---

### Task 2: Quiet writes — `replace_all` only touches changed rows; schema migrations keep history consistent

**Files:**
- Modify: `apps/api/src/routes/features.rs` (`replace_all`)
- Modify: `apps/api/src/routes/schema.rs` (`put`, drop/rename/retype blocks around lines 374–440)
- Test: `apps/api/tests/e2e.rs` (`feature_history`)

**Interfaces:**
- Consumes: the `feature_history` table and the `features_history()` trigger from Task 1, which honours `geohub.skip_history`.
- Produces: no new API. Behaviour after this task:
  - Saving an identical layer adds zero history rows.
  - A rename or drop rewrites history keys and adds no versions.
  - A retype adds one `update` version per changed feature, with `actor` = the schema editor.

- [ ] **Step 1: Write failing test block `replace_and_schema_keep_history_consistent`**

Setup: admin `PUT /features` with 2 features (ids C, D). Record each feature's history length.

Steps and assertions:
1. PUT the same collection again (the GeoJSON exactly as returned by `GET /features`). History lengths are unchanged, and `version` from `GET /features` is unchanged.
2. PUT the collection with D removed. D's history gains one `delete` row; C is unchanged.
3. Schema: rename `pop` → `population`, drop `district`. Run it as a schema PUT that matches the existing e2e pattern. Then:
   - C's history lengths are unchanged;
   - every version of C has `population` and has no `pop` or `district`.
4. Retype `population` text→decimal, where C stored `"7"` as a string. C gains exactly one `update` version, with `actor.username == admin_user` and `properties.population == 7`.

- [ ] **Step 2: Run to verify it fails**

Run: the E2E command.
Expected: FAIL at step 1 (history length grows, because replace currently tombstones every row and re-upserts it).

- [ ] **Step 3: Rewrite `replace_all(tx, asset_id, fc, user) -> Result<u64>`**

Keep the signature. Same CTE `prepared` as today, then three statements:
- `UPDATE features SET deleted=TRUE, geom=NULL, props='{}', updated_by=$3 WHERE asset_id=$1 AND NOT deleted AND id NOT IN (SELECT id FROM prepared)`;
- an upsert whose `DO UPDATE … WHERE features.asset_id = EXCLUDED.asset_id AND (features.deleted OR features.props <> EXCLUDED.props OR NOT (features.geom IS NOT DISTINCT FROM EXCLUDED.geom OR (features.geom IS NOT NULL AND EXCLUDED.geom IS NOT NULL AND GeometryType(features.geom) = GeometryType(EXCLUDED.geom) AND ST_Equals(features.geom, EXCLUDED.geom))))`;
- then `refresh_extent`.

Input ids that are not valid UUIDs get fresh ids, as today. The return value is the number of features in the input. Ruling: this matches today's meaning, "count".

- [ ] **Step 4: Update `schema.rs`**

- Right after `state.db.begin()`, run `SET LOCAL geohub.skip_history = 'on'`.
- For each drop, also run `UPDATE feature_history SET props = props - $2 WHERE asset_id = $1 AND props ? $2`.
- For each rename (both phases), run the same `props` rewrite on `feature_history`.
- Before the retype loop, run `SET LOCAL geohub.skip_history = 'off'`.
- Add `updated_by = $3` (the caller's user id) to the retype `UPDATE features` statement.

- [ ] **Step 5: Run to verify it passes**

Run: the E2E command, plus clippy and fmt.
Expected: PASS. The existing `end_to_end` schema assertions still pass.

- [ ] **Step 6: Commit** `feat(api): replace and schema edits keep feature history consistent`

---

### Task 3: Read as of a time

**Files:**
- Modify: `apps/api/src/routes/features.rs` (`ReadQuery`, `read`)
- Test: `apps/api/tests/e2e.rs` (`feature_history`)

**Interfaces:**
- Consumes:
  - `feature_history` from Task 1;
  - the `history_meta.started_at` value.
- Produces:
  - `GET /api/assets/{id}/features?as_of=<RFC3339>[&bbox&limit]` returns a FeatureCollection whose features carry `id` and `version`.
  - The top-level member `"history_start": "<RFC3339>"` appears only when `as_of` is given.
  - A malformed `as_of` → 400 `"as_of must be an RFC 3339 timestamp"`.

- [ ] **Step 1: Write failing test block `as_of_reads_past_state`**

Setup and timestamps:
- Create feature E with pop 1.
- Record `t1` = `Utc::now()` taken after a 1.1 s pause (`tokio::time::sleep`).
- Update E to pop 2.
- Record `t2` the same way.
- Delete E.

Assertions:
- `as_of=t1` → E present with pop 1.
- `as_of=t2` → E present with pop 2.
- `as_of=now` → E absent.
- `as_of=2999-01-01T00:00:00Z` → the same set as without `as_of`.
- `as_of=not-a-date` → 400.
- Worker under the Task 1 policy: `as_of=t1` hides the masked column and hides rows outside scope.

- [ ] **Step 2: Run to verify it fails**

Expected: FAIL, because `as_of` is ignored and E is absent at t1.

- [ ] **Step 3: Implement**

- `ReadQuery` gains `as_of: Option<String>`. Parse it with `chrono::DateTime::parse_from_rfc3339`; on error, return `AppError::bad(...)`.
- When it is present, the inner `FROM` becomes:
  `(SELECT DISTINCT ON (h.feature_id) h.feature_id AS id, h.version, h.op, h.geom, h.props FROM feature_history h WHERE h.asset_id = $1 AND h.at <= $8 ORDER BY h.feature_id, h.version DESC) f WHERE f.op <> 'delete'`.
- Bbox, predicate (numbered from 9), mask and limit stay as in `read`, with `ORDER BY f.id`.
- Wrap the result with `history_start`.
- Without `as_of`, the code path is byte-for-byte today's.
- Add the `chrono` dependency to `apps/api/Cargo.toml` only if it is not already there.

- [ ] **Step 4: Run to verify it passes** — the E2E command, plus clippy and fmt. Expected: PASS.

- [ ] **Step 5: Commit** `feat(api): read dataset features as of a past time`

---

### Task 4: Restore a version

**Files:**
- Modify: `apps/api/src/routes/history.rs` (add `restore`)
- Modify: `apps/api/src/routes/features.rs` (expose `apply_op` and the `Op` enum as `pub(crate)`)
- Modify: `apps/api/src/routes/mod.rs` (route)
- Test: `apps/api/tests/e2e.rs`

**Interfaces:**
- Consumes:
  - `pub(crate) async fn apply_op(state: &AppState, p: &Principal, asset_id: Uuid, access: &DataAccess, op: Op) -> Result<OpResult>`;
  - `Op::Upsert { id, base_version: None, geometry, properties }`;
  - the asset schema, read from `assets.config -> 'schema'` (the same source `schema.rs` uses).
- Produces: `POST /api/assets/{id}/features/{fid}/restore` with body `{ "version": i32 }`.
  - Response: the `OpResult` JSON (`{id, status, version?, message?}`).
  - HTTP 200 when status is `ok`, 403 for `denied`, 404 for an unknown or invisible version.
  - 400 when the target version is a `delete` (`"a delete version cannot be restored"`).
  - Audit event `features.restored` with `{feature_id, version}`.

- [ ] **Step 1: Write failing test block `restore_creates_new_version`**

Using feature F (pop 1 → 2 → deleted):
```rust
let (s, r) = admin.post(&format!("/api/assets/{ds}/features/{f}/restore"), json!({ "version": 1 })).await;
assert_eq!(s, StatusCode::OK, "{r}");
// feature is alive again with pop 1, history has a new 'update' on top
let (_, h) = admin.get(&format!("/api/assets/{ds}/features/{f}/history")).await;
assert_eq!(h["versions"][0]["op"], "update");
assert_eq!(h["versions"][0]["properties"]["pop"], 1);
```

Also:
- restoring the `delete` version returns 400;
- `/restore` with F's id under another dataset returns 404;
- the viewer (view-only) gets 403.

- [ ] **Step 2: Run to verify it fails** — Expected: 404 or 405 on the route.

- [ ] **Step 3: Implement `history::restore`**

1. Call `dataset_access`, then `can_write()`; otherwise 403.
2. Load the version, with the read row predicate applied; if it is not visible, 404.
3. Filter its props to the current schema's field names. When the schema is empty, keep all keys.
4. Call `apply_op` with `base_version: None`, then `refresh_extent`.
5. Record the audit event.

- [ ] **Step 4: Run to verify it passes** — the E2E command, plus clippy and fmt.

- [ ] **Step 5: Commit** `feat(api): restore a feature to an earlier version`

---

### Task 5: Store sync conflicts and let managers apply or dismiss them

**Files:**
- Modify: `apps/api/src/routes/features.rs` (`apply_op` conflict branch, `PushReq` / `push` pass the caller)
- Create: `apps/api/src/routes/conflicts.rs`
- Modify: `apps/api/src/routes/mod.rs`
- Test: `apps/api/tests/e2e.rs`

**Interfaces:**
- Consumes: `sync_conflicts` (Task 1), `apply_op` and `Op` (Task 4).
- Produces:
  - In `apply_op`'s conflict branch: `INSERT INTO sync_conflicts (id, asset_id, feature_id, op, base_version, server_version, submitted, user_id)`.
    - `submitted = {"geometry":…, "properties":…}`, with properties already filtered by `filter_fields`.
    - `null` for a delete.
    - This happens in the same transaction, which is then committed (today the branch returns without committing; change it to commit).
  - `GET /api/assets/{id}/conflicts?status=open|all` (manage).
    - Response: `[ { "id", "feature_id", "op", "base_version", "server_version", "submitted", "user": {id, username}, "created_at", "resolved_at", "resolution", "current": <Feature JSON or null> } ]`.
    - Newest first, limit 200, default `open`.
  - `POST /api/assets/{id}/conflicts/{cid}/apply` (manage).
    - Upsert → `apply_op(Op::Upsert{base_version: None, …})`, run as the caller.
    - Delete → `apply_op(Op::Delete{base_version: None})`, which is already a no-op `ok` if the feature is deleted.
    - On `ok`: `resolution='applied'`, `resolved_by`, `resolved_at`. Response: the `OpResult`.
    - 409 if already resolved.
  - `POST /api/assets/{id}/conflicts/{cid}/dismiss` (manage) → `resolution='dismissed'`. 409 if already resolved.
  - Audit events `conflict.applied` and `conflict.dismissed`.

- [ ] **Step 1: Write failing test block `sync_conflicts_are_kept`**

Setup:
- The worker pushes an upsert on G with a stale `base_version` → `conflict`.
- Admin lists open conflicts → 1 entry, with `submitted.properties` and `user.username == worker_name`.

Assertions:
- The worker listing conflicts gets 403 or 404 (manage required).
- Admin applies it → status `ok`. G now has the submitted props, and the open list is empty.
- Applying again → 409.
- A second conflict is dismissed and then appears only with `status=all` and `resolution == "dismissed"`.
- **Review Focus 5:** create a third conflict, admin deletes G, then applies → G is alive with the submitted content.

- [ ] **Step 2: Run to verify it fails** — Expected: FAIL; the list route is 404 or 405.

- [ ] **Step 3: Implement** the insert in `apply_op` and the `conflicts.rs` handlers. Use `acl::require_permission(&state, Some(&p), id, Permission::Manage)` for all three handlers. Apply loads `dataset_access` for the caller so `apply_op` gets the caller's access.

- [ ] **Step 4: Run to verify it passes** — the E2E command, plus clippy and fmt. Also check that `end_to_end`'s existing sync-conflict assertions still pass.

- [ ] **Step 5: Commit** `feat(api): keep sync conflicts for review; apply or dismiss`

---

### Task 6: Web — history panel and "view as of" in the Data tab

**Files:**
- Create: `apps/web/src/services/api/history.ts`
- Create: `apps/web/src/components/asset/FeatureHistoryPanel.tsx`
- Modify: `apps/web/src/pages/workspace/AssetDetailsPage.tsx` (`FeatureTable`, around line 452)
- Modify: `apps/web/src/styles/asset-details.css`

**Interfaces:**
- Consumes: the API endpoints from Tasks 1, 3 and 4.
- Produces:
  ```ts
  export interface FeatureVersion { version: number; op: 'create' | 'update' | 'delete'; at: string; actor: { id: string; username: string } | null; geometry: GeoJSON.Geometry | null; properties: Record<string, unknown> }
  export const fetchFeatureHistory = (asset: string, fid: string, beforeVersion?: number) => request<{ feature_id: string; history_start: string; versions: FeatureVersion[] }>(...)
  export const fetchFeaturesAsOf = (asset: string, asOf: string, limit?: number) => request<GeoJSON.FeatureCollection & { history_start?: string }>(...)
  export const restoreFeature = (asset: string, fid: string, version: number) => send('POST', ...)
  export function diffVersions(newer: FeatureVersion, older: FeatureVersion | undefined): { changed: { field: string; from: unknown; to: unknown }[]; geometryChanged: boolean }
  ```
  - `diffVersions` compares properties with `JSON.stringify` per key over the union of keys.
  - Geometry comparison is by `JSON.stringify`.
  - With `older` undefined, every field counts as changed from `undefined`.

- [ ] **Step 1: Implement `history.ts`** using the existing `request`/`send` helpers from `services/api` (the same import used by `assets.ts`).

- [ ] **Step 2: Implement `FeatureHistoryPanel`**

```tsx
export function FeatureHistoryPanel(props: { asset: PortalAsset; featureId: string; canEdit: boolean; onClose: () => void; onRestored: () => void })
```
- A side panel with a timeline. Each item shows the localized `at`, `actor.username` (or `tx('Sistem','System')`), and an op badge: `tx('Dibuat','Created')`, `tx('Diubah','Updated')`, `tx('Dihapus','Deleted')`.
- Each item lists changed fields as `alias: old → new`, with a `tx('Geometri berubah','Geometry changed')` line when the geometry changed.
- When `canEdit` is true, non-delete items show a `tx('Kembalikan versi ini','Restore this version')` button. It asks to confirm, calls `restoreFeature`, then `onRestored()`.
- A footer note: `tx('Riwayat tersedia sejak','History available since') + ' ' + history_start`.
- A "load older" button pages with `before_version`.

- [ ] **Step 3: Wire into `FeatureTable`**

- Each row gets a history icon button that opens the panel for `f.id`. `canEdit` = asset permission is edit or manage.
- Add a `tx('Lihat per tanggal','View as of')` `<input type="datetime-local">` in the table toolbar.
  - When it is set, rows come from `fetchFeaturesAsOf` and a banner shows `tx('Menampilkan data per','Showing data as of') + …` with a `tx('Kembali ke sekarang','Back to now')` button.
  - When the chosen time is before `history_start`, the banner adds `tx('Perkiraan: riwayat baru dicatat sejak','Approximate: history recorded only since') + history_start`.
  - In as-of mode the history button stays available; restore is hidden.
- After a restore, refetch the rows.

- [ ] **Step 4: Typecheck** — run the typecheck command. Expected: exit 0, no output.

- [ ] **Step 5: Verify in the app**

Run `docker compose up -d --build web` and use the browser pane:
1. Open a dataset's Detail aset → Data.
2. Edit a feature in Map Studio, then return and open Riwayat. Expected: 2 versions with a diff.
3. Restore version 1. Expected: the table shows the old value.
4. Set "Lihat per tanggal" to before the edit. Expected: the old value and the banner.

- [ ] **Step 6: Commit** `feat(web): feature history panel and view-as-of in asset data tab`

---

### Task 7: Web — "Konflik sinkron" settings section

**Files:**
- Create: `apps/web/src/components/asset/ConflictsPanel.tsx`
- Modify: `apps/web/src/services/api/history.ts` (conflict calls)
- Modify: `apps/web/src/pages/workspace/AssetDetailsPage.tsx` (`SettingsView` sections, around line 633)
- Modify: `apps/web/src/styles/asset-details.css`

**Interfaces:**
- Consumes: the Task 5 endpoints.
- Produces:
  ```ts
  export interface SyncConflict { id: string; feature_id: string; op: 'upsert' | 'delete'; base_version: number | null; server_version: number | null; submitted: { geometry: GeoJSON.Geometry | null; properties: Record<string, unknown> } | null; user: { id: string; username: string } | null; created_at: string; resolved_at: string | null; resolution: 'applied' | 'dismissed' | null; current: GeoJSON.Feature | null }
  export const listConflicts = (asset: string, status: 'open' | 'all' = 'open') => request<SyncConflict[]>(...)
  export const applyConflict = (asset: string, cid: string) => send('POST', ...)
  export const dismissConflict = (asset: string, cid: string) => send('POST', ...)
  ```
  - New settings section id `'conflicts'`, label `tx('Konflik sinkron','Sync conflicts')`, icon `GitMerge`, shown when `manage && isData(asset)`.
  - The nav item shows an open-count badge.

- [ ] **Step 1: Implement the API calls and `ConflictsPanel({ asset })`**

- A list with a toggle `tx('Terbuka','Open')` / `tx('Semua','All')`.
- Each card shows the sender, time and feature id (first 8 characters), plus a two-column field comparison: `tx('Dikirim','Submitted')` vs `tx('Di server','On server')`, with differing cells highlighted.
- Buttons: `tx('Terapkan','Apply')` (confirm first) and `tx('Abaikan','Dismiss')`.
- Empty state: `tx('Tidak ada konflik terbuka','No open conflicts')`.

- [ ] **Step 2: Add the section to `SettingsView`**, with the badge from `listConflicts(asset.id).length`.

- [ ] **Step 3: Typecheck** — Expected: exit 0.

- [ ] **Step 4: Verify in the app**

Using two sessions (admin, plus a worker in the Field app or the API):
1. Create a stale-version upsert.
2. Expected: Settings → Konflik sinkron shows 1 entry with the comparison.
3. Apply it. Expected: the list empties and the data changes.

- [ ] **Step 5: Commit** `feat(web): sync conflicts review in asset settings`

---

### Task 8: Docs and full CI pass

**Files:**
- Modify: `README.md` (feature list: mention Riwayat, Lihat per tanggal, Konflik sinkron)
- Modify: `docs/ARCHITECTURE.md` (one paragraph on `feature_history` and the trigger, if the file has a data section)

- [ ] **Step 1: Update the docs** in the existing style. One bullet each. (The docs were later translated to English.)

- [ ] **Step 2: Full local CI**

Run `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --workspace`, the E2E command, and the typecheck.
Expected: all green.

- [ ] **Step 3: Commit** `docs: feature history, as-of view and sync conflicts`
