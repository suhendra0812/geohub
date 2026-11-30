# Asset Relations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a spatial dataset (Hydrants) own 1:N child tables (Inspections) linked by parent feature id. Field officers add child records from the parent form (offline too), and office staff see parent and children as one package.

**Architecture:**
- A table is a plain `dataset` with `config.geometry_type = "none"`.
- A new `asset_relations` row links a parent and a child and names the child key field. That field holds the parent feature id and carries a `relation` marker in the child schema.
- One shared validation helper checks keys on every child write path.
- Related reads, counts, the `related_parents` listing hint and `include_related` cascades all run under the child's own access.

**Tech Stack:** Rust (axum 0.8, sqlx 0.9), PostgreSQL 17 + PostGIS 3.5, React 18 + TypeScript (Vite), IndexedDB (GeoHub Field).

**Spec:** `docs/superpowers/specs/2026-11-30-asset-relations-design.md`

## Global Constraints

- Never commit `.env` or `.certs`. The repo stays private.
- Work on branch `feat/asset-relations`, never directly on `main`.
- Migration `0004_asset_relations.sql` only adds objects. Existing datasets need no data change.
- Docs and PR text are in English. UI copy is Indonesian via `tx('<Indonesian>', '<English>')`.
- No gratis-gis code is copied (AGPL).
- CI gates:
  - `cargo fmt --all -- --check`
  - `cargo clippy --workspace --all-targets -- -D warnings`
  - `cargo test --workspace`
  - web `npx tsc --noEmit` and `npm run build`
  - e2e
- Every new endpoint goes through `acl::dataset_access` or `acl::require_permission`.
- Related records are always read and written with the **child's** access.

## Commands used throughout

- **E2E** (bash, repo root; rebuilds the API):
  ```
  docker compose up -d --build api && set -a && . ./.env && set +a && GEOHUB_E2E_URL=http://127.0.0.1:${API_PORT} GEOHUB_E2E_PASSWORD=$GEOHUB_ADMIN_PASSWORD cargo test -p geohub-api --test e2e -- --nocapture
  ```
  - Redirect output to a file and read the tail.
  - Space runs ≥60 s apart, because the login limiter allows 10 per IP per minute.
  - If e2e fails with "too many active API keys (max 20)", revoke the local "e2e" keys first.
- **Typecheck:**
  ```
  MSYS_NO_PATHCONV=1 docker run --rm -v "D:/Users/suhendra/Development/geohub/apps/web:/app" -w /app node:24-alpine npx tsc --noEmit
  ```
- **Web build:** `docker compose up -d --build web`. The app runs on <http://localhost:15173>.

New API tests go into a new `#[tokio::test] async fn asset_relations()` in `apps/api/tests/e2e.rs`. It reuses `Api`, `new_dataset()`, `push()` and `feature_id()` from the `feature_history` test. It creates run-scoped users, a team and datasets, and deletes them at the end.

## Review Focus

1. **Key value that is not a UUID** (`"HYD-001"`, `123`, `""`). Expect `denied` with the standard message, never a 500. *Task 2, block `bad_keys_denied`.*
2. **Parent and child in different organizations, or the child is not a dataset at all** (a map asset id). Expect 400, with no relation and no field created. *Task 1, block `relation_rules`.*
3. **Layer save (`PUT /features`) on a child table with one bad key among many rows.** Expect the whole save to be rejected with 400 naming the first bad row; nothing is written. *Task 2, block `layer_save_checks_keys`.*
4. **The policy hides the key and the user pushes a child without the key.** Expect the write to be `denied` when the key is not nullable. When it is nullable, expect `ok` with the stored key untouched on update (hidden columns keep their old value). *Task 2, block `hidden_key`.*
5. **Field: an offline parent is deleted again before sync while a child still points to it.** The parent op collapses to nothing (created and deleted offline). The child must not be sent blindly; it must show in Issues as waiting. *Task 7, step 5 browser check.*

---

### Task 1: Table datasets, `asset_relations`, relation CRUD and the schema lock

**Files:**
- Create: `apps/api/migrations/0004_asset_relations.sql`
- Create: `apps/api/src/routes/relations.rs`
- Modify: `apps/api/src/routes/mod.rs` (declare `pub mod relations;`, add routes)
- Modify: `apps/api/src/routes/schema.rs` (`FieldDef` gains `relation`; `put` refuses changes to marked fields)
- Modify: `apps/api/src/routes/assets.rs` (`create` validates `geometry_type`)
- Test: `apps/api/tests/e2e.rs` (new `asset_relations` test)

**Interfaces:**
- Produces:
  - **Table `asset_relations`:** columns exactly as in the spec.
    - Constraints: `UNIQUE (child_id, child_key)`, `CHECK (parent_id <> child_id)`.
    - Index on `parent_id`.
  - **`FieldDef.relation: Option<Uuid>`** — serde `#[serde(default, skip_serializing_if = "Option::is_none")]`, serialized as `"relation"`.
  - **`pub(crate) fn is_table(config: &Value) -> bool`** in `relations.rs`: true when `config.geometry_type == "none"`.
  - **`pub(crate) struct Relation`**: `id`, `parent_id`, `child_id`, `name`, `child_key` (all `Uuid`/`String`), with `sqlx::FromRow`.
  - **`pub(crate) async fn child_relations(db, child_id) -> Result<Vec<Relation>>`** and **`parent_relations(db, parent_id) -> Result<Vec<Relation>>`**.
  - **`GET /api/assets/{id}/relations`** → `[{ id, name, role: "parent"|"child", child_key, other: { id, title, geometry_type } }]`.
    - A relation is omitted when the caller cannot view the other asset.
    - A relation is also omitted when the caller's child `FieldScope` hides `child_key`.
  - **`POST /api/assets/{id}/relations`** `{ child_id, name, child_key? }` → the relation JSON, with status 201.
  - **`DELETE /api/assets/{id}/relations/{rid}`** → 204.
  - Audit events `relation.created` and `relation.deleted`, with `{ parent_id, child_id, child_key }`.

- [ ] **Step 1: Write the failing test blocks `table_datasets` and `relation_rules`**

`table_datasets`:
- Admin creates a dataset with `config: { kind: "table", geometry_type: "none", schema: [{name:"kondisi",dataType:"text"}] }` → 201.
- Creating one with `geometry_type: "banana"` → 400.

`relation_rules`:
- Setup: admin has a hydrant dataset H (points, from `new_dataset`) and a table T.
- `POST /api/assets/{H}/relations {child_id: T, name: "Inspeksi"}` → 201. Assert:
  ```rust
  assert_eq!(rel["child_key"], format!("{}_id", slug_of_h_title));
  let (_, schema) = admin.get(&format!("/api/assets/{t}/schema")).await;
  let key = schema["fields"].as_array().unwrap().iter().find(|f| f["name"] == rel["child_key"]).unwrap();
  assert_eq!(key["relation"], rel["id"]);
  assert_eq!(key["dataType"], "text");
  ```
- `GET /api/assets/{H}/relations` has one `role:"parent"` entry. `GET /api/assets/{T}/relations` has one `role:"child"` entry with `other.id == H`.
- Rejected cases:
  - a relation with T as parent → 400;
  - a relation whose child is a spatial dataset → 400;
  - child = a `map` asset → 400;
  - parent == child → 400;
  - same `child_key` again → 409;
  - a worker with only `edit` on T → 403;
  - a dataset in another org → 404 (it is not visible).
- Schema lock: renaming, retyping or dropping the key field via `PUT /api/assets/{T}/schema` → 400, and the message contains `"relation"`.
- `DELETE /api/assets/{H}/relations/{rid}` → 204. The key field still exists with no `relation` marker, and renaming it now succeeds.
- Deleting asset T removes the relation row: `GET /api/assets/{H}/relations` is empty.

- [ ] **Step 2: Run to verify it fails.** Run the E2E command. Expected: FAIL at `relations` with 404 or 405. `end_to_end` and `feature_history` still pass.

- [ ] **Step 3: Write `0004_asset_relations.sql`** with the table, its constraints and the index.

Asset deletion leaves a dangling marker in the other side's schema, so clean it up with a trigger, `asset_relations_unmark`. It runs `AFTER DELETE ON asset_relations FOR EACH ROW` and removes the `relation` key from the matching field in `assets.config->'schema'` of `OLD.child_id`. That covers relation delete and both FK cascades in one place. Ruling: a trigger, because a cascade delete never runs API code.

- [ ] **Step 4: Implement `relations.rs` and the `schema.rs` lock**

- `create` checks, in this order:
  1. `require_permission(Manage)` on both assets. An invisible asset → 404.
  2. Both are `dataset`.
  3. Same `org_id`.
  4. The parent is not a table.
  5. The child is a table.
  6. Parent ≠ child.
  7. `child_key` is valid per `valid_new_name` and not already in the child schema (otherwise 409).
- The default key is the parent title slug: lowercase ASCII, with non-alphanumerics collapsed to `_`, trimmed, max 40 chars, plus `_id`. Fallback `parent_id`.
- In one transaction: insert the relation and append the field `{ name, alias: name of relation, dataType: "text", nullable: true, relation: <id> }` to the child `config.schema`.
- `schema::put` returns 400 `"<field> is the key of relation <name>; remove the relation first"` for any rename, retype or drop of a field whose stored definition has `relation`.
- `assets::create` and `assets::update` accept `geometry_type` ∈ {absent, `"none"`, `Point`, `LineString`, `Polygon`, and their `Multi*` forms}. Anything else → 400.

- [ ] **Step 5: Run to verify it passes.** Run the E2E command, then clippy and fmt. Expected: all three e2e tests pass; clippy and fmt are clean.

- [ ] **Step 6: Commit** `feat(api): table datasets and asset relations`

---

### Task 2: Child key validation on every write path

**Files:**
- Modify: `apps/api/src/routes/relations.rs` (validation helper)
- Modify: `apps/api/src/routes/features.rs` (`apply_op`, `replace_all`, `replace`)
- Modify: `apps/api/src/routes/assets.rs` (the two `replace_all` call sites)
- Test: `apps/api/tests/e2e.rs`

**Interfaces:**
- Consumes: `Relation`, `child_relations`, `is_table` (Task 1).
- Produces:
  - **`pub(crate) async fn check_keys(state: &AppState, tx: &mut Transaction<'_, Postgres>, p: Option<&Principal>, child_id: Uuid, rows: &[(Uuid, &Map<String, Value>)]) -> Result<Option<String>>`**
    - Returns `None` when every row passes, otherwise the denial message for the first failing row.
    - **Per relation of the child:**
      - Look up the stored key for each row: the latest `feature_history` snapshot's `props->>child_key`, or none if the row has no history.
      - A row whose submitted key equals the stored one is skipped.
      - A missing or null key passes when the field is `nullable`; otherwise it fails.
      - A non-UUID string fails.
      - Otherwise the key must match a live parent feature that passes the parent read predicate (`dataset_access(parent)` + `row_predicate`), checked in one set-based query per relation.
    - **Message:** `"<child_key> does not point to a <parent title> feature you can see"`.
    - **Hidden key:** if the caller's child `FieldScope` does not allow `child_key` and the submitted props contain it → the same message.
  - **`replace_all` signature becomes** `replace_all(state: &AppState, tx, asset_id, fc, p: &Principal) -> Result<u64>`.
    - It calls `check_keys` with `Some(p)`; failure → `AppError::bad(message)`.
    - It rejects any non-null geometry when `is_table`.
  - **`apply_op`:**
    - For an `Upsert` on a table with a non-null geometry → `error` with `"this dataset is a table and has no geometry"`.
    - Then `check_keys` (after `filter_fields`, before the version check) → `denied` with the message.
    - Restore and conflict apply inherit this through `apply_op`.

- [ ] **Step 1: Write the failing test blocks**

Setup: H with hydrants h1 (`district: Cikarang`) and h2 (`district: Bekasi`), plus table T with relation key `k`.

- **`good_key_ok`:**
  - Push a T upsert with `{k: h1, kondisi: "baik"}` → `ok`.
  - Push a T upsert with a geometry → `error` with the table message.
- **`bad_keys_denied`:**
  - Keys `"HYD-001"`, `123`, `""`, a random UUID, a feature id from another dataset, and h1 after h1 is deleted → each `denied` with the identical message (assert string equality across all of them).
- **`scope_on_parent`:**
  - The worker can edit T but has a policy on H with `district eq "Cikarang"`.
  - Push with `k: h2` → `denied`. Push with `k: h1` → `ok`.
- **`parent_first`:**
  - Generate a new UUID `hn`. Push a T row with `k: hn` → `denied`.
  - Push an H upsert creating `hn`, then the same T op → `ok`.
- **`kept_on_parent_delete`:**
  - Delete h1 (H push delete). The T row from `good_key_ok` still reads back.
  - Update its `kondisi` with `k` unchanged → `ok`.
  - Delete that T row, then restore it via `/restore` (version 1) → 200.
- **`nullable_key`:**
  - Set `k` nullable false via a schema PUT (only `nullable` changes, which the lock allows).
  - Push without `k` → `denied`. Set it nullable true again.
- **`hidden_key`:**
  - The worker's T policy has `fields ["kondisi"]` (hides `k`).
  - Push `{k: h1, …}` → `denied`. Push `{kondisi: "x"}` for an existing row → `ok`, and admin reads `k` unchanged.
- **`layer_save_checks_keys`:**
  - Admin `PUT /api/assets/{T}/features` with 3 rows, one with a random key → 400 whose message contains `k`. `GET` shows the previous rows unchanged.
  - A PUT with a geometry → 400.

- [ ] **Step 2: Run to verify it fails.** Expected: FAIL at `bad_keys_denied` (currently `ok`).

- [ ] **Step 3: Implement** `check_keys`, the `apply_op`/`replace_all` changes, and update the three `replace_all` callers to pass `&state` and `&p`.

- [ ] **Step 4: Run to verify it passes** — E2E command, clippy, fmt. Expected: PASS, and the existing `feature_history` assertions still pass.

- [ ] **Step 5: Commit** `feat(api): validate relation keys on every child write`

---

### Task 3: Related reads, counts and `related_parents`

**Files:**
- Modify: `apps/api/src/routes/features.rs` (`ReadQuery`, `read`)
- Modify: `apps/api/src/routes/relations.rs` (`counts`)
- Modify: `apps/api/src/routes/assets.rs` (`AssetOut.related_parents`, `ASSET_COLUMNS`)
- Modify: `apps/api/src/routes/mod.rs`
- Test: `apps/api/tests/e2e.rs`

**Interfaces:**
- Produces:
  - **`GET /api/assets/{child}/features?related={rid}&parent_fid={fid}`**
    - Both parameters are required together; one without the other → 400.
    - The relation must have `child_id == {child}` (else 404) and the key must be visible to the caller (else 404).
    - Adds `AND f.props->>child_key = $fid` to the normal read. Same response shape. Not combinable with `as_of` (400).
  - **`GET /api/assets/{parent}/relations/{rid}/counts`** → `{ "<parent fid>": n }`.
    - Needs view on the parent **and** the child, and a visible key; otherwise 404.
    - Counts live child rows under the child read predicate, limited to parent fids that pass the parent read predicate.
  - **`AssetOut.related_parents: Vec<Uuid>`** — always present (an empty array for non-tables).
    - Contains the parents of a table that the viewer can see, via the same visibility SQL `list` already uses.
    - Ruling: computed in `ASSET_COLUMNS` with a correlated subquery, so `list`, `get` and `fetch_out` all get it.

- [ ] **Step 1: Write the failing test block `related_reads`**

- Admin creates 2 inspections for h1 and 1 for h2.
- `?related=rid&parent_fid=h1` → 2 features; counts → `{h1: 2, h2: 1}`.
- The worker has a T policy `kondisi eq "baik"`. Their counts and related read only include `baik` rows.
- A user with view on H and no share on T:
  - `GET /api/assets/{H}/relations` → empty;
  - counts → 404;
  - listing assets → T absent.
- A user with view on T and no access to H: T's listing `related_parents` is `[]`.
- Admin: T's `related_parents == [H]`.
- `?related=rid` without `parent_fid` → 400.

- [ ] **Step 2: Run to verify it fails.** Expected: FAIL; `related` is ignored, so 3 features come back.

- [ ] **Step 3: Implement.** The counts route is `.route("/api/assets/{id}/relations/{rid}/counts", get(relations::counts))`.

- [ ] **Step 4: Run to verify it passes** — E2E, clippy, fmt.

- [ ] **Step 5: Commit** `feat(api): related records, counts and related_parents`

---

### Task 4: `include_related` on share, visibility and delete

**Files:**
- Modify: `apps/api/src/routes/assets.rs` (`ShareIn`, `put_share`, `delete_share`, `AssetIn`/`update`, `delete`)
- Test: `apps/api/tests/e2e.rs`

**Interfaces:**
- Consumes: `parent_relations` (Task 1).
- Produces:
  - **`put_share`:** `ShareIn.include_related: bool` (serde default false). Response gains `"related": { "applied": [ids], "skipped": [{ id, title }] }`.
  - **`delete_share`:** `?include_related=true`; the response has the same `related` member.
  - **`update`:** `AssetIn.include_related: Option<bool>`. It applies only to an `access` change, and the response `AssetDetail` gains an optional `related`.
  - **`delete`:** `?include_related=true` deletes child tables the caller manages, in the same transaction; it skips and reports the rest.
  - **Rules:**
    - Children are those of `parent_relations(id)`.
    - A child is skipped when the caller lacks `manage`, or when the share or visibility is not allowed for that child (the same checks as a direct call).
    - Everything happens in one transaction with the parent change.
    - One audit event per touched child, with `"via": <parent id>`.

- [ ] **Step 1: Write the failing test block `package_cascade`**

Setup: H with two tables T1 (admin owns) and T2 (owned by a publisher, admin has no manage share — create it as that publisher).
- Share H to a team with `include_related: true`:
  - `related.applied == [T1]` and `related.skipped[0].id == T2`;
  - a team member can view T1.
- Delete that share with `include_related=true` → the member loses T1.
- Change H `access: "org"` with `include_related: true` → T1 access is `org`.
- Delete H with `include_related=true` → T1 is gone (404); T2 still exists, and its relation is gone because of the cascade.
- Delete without the flag (new H2 with T3) → T3 survives.

- [ ] **Step 2: Run to verify it fails.** Expected: FAIL; `related` is missing from the response.

- [ ] **Step 3: Implement.** Factor each existing share, visibility and delete body into a helper taking `&mut Transaction` so the parent and children share it.

- [ ] **Step 4: Run to verify it passes** — E2E, clippy, fmt.

- [ ] **Step 5: Commit** `feat(api): apply shares, visibility and delete to related tables`

---

### Task 5: Web — tables, relation settings and hiding tables from map pickers

**Files:**
- Create: `apps/web/src/services/api/relations.ts` (exported from `services/api.ts`)
- Create: `apps/web/src/components/asset/RelationsPanel.tsx`
- Modify: `apps/web/src/services/api/assets.ts` (`mapAsset`: `relatedParents`, `geometryType`; `putShare`, `deleteShare`, `updateAsset`, `deleteAsset` accept `includeRelated`)
- Modify: `apps/web/src/types/portal/asset.ts` (`PortalAsset.relatedParents: string[]`, `isTable(asset)`)
- Modify: `apps/web/src/pages/workspace/WorkspacePage.tsx` (the *Baru → Tabel* create action)
- Modify: `apps/web/src/pages/workspace/AssetDetailsPage.tsx` (Settings section `'relations'`)
- Modify: `apps/web/src/components/Sidebar.tsx`, `apps/web/src/appbuilder/controls.tsx` (filter out tables)
- Modify: `apps/web/src/styles/asset-details.css`

**Interfaces:**
- Consumes: the Task 1–4 endpoints.
- Produces:
  ```ts
  export interface AssetRelation { id: string; name: string; role: 'parent' | 'child'; child_key: string; other: { id: string; title: string; geometry_type: string | null } }
  export const listRelations = (asset: string) => request<AssetRelation[]>(...)
  export const createRelation = (asset: string, body: { child_id: string; name: string; child_key?: string }) => send('POST', ...)
  export const deleteRelation = (asset: string, rid: string) => send('DELETE', ...)
  export const relationCounts = (parent: string, rid: string) => request<Record<string, number>>(...)
  export const fetchRelated = (child: string, rid: string, parentFid: string) => request<GeoJSON.FeatureCollection>(...)
  export const isTable = (a: PortalAsset) => a.type === 'dataset' && a.config?.geometry_type === 'none'
  ```

- [ ] **Step 1: Implement the services and types above.**

- [ ] **Step 2: Workspace *Baru → Tabel*.**
  - Prompts for a title, creates `{ type: 'dataset', config: { kind: 'table', geometry_type: 'none', schema: [] } }`, then navigates to `/workspace/item/{id}?tab=data`.
  - Labels: `tx('Tabel', 'Table')`, with the description `tx('Data tanpa geometri, misalnya catatan inspeksi', 'Data without geometry, e.g. inspection records')`.

- [ ] **Step 3: `RelationsPanel({ asset })`.**
  - Section id `'relations'`, label `tx('Relasi', 'Relations')`, icon `Link2`, shown when `manage && isData(asset)`.
  - Lists both directions.
  - *+ Relasi* (parent side only, hidden for tables) picks a child from `searchAssets({ type: 'dataset' })` filtered with `isTable` and `permission === 'manage'`, plus a name and an optional key name.
  - Remove asks to confirm with `tx('Data inspeksi tetap disimpan; field kunci menjadi field biasa.', 'Records are kept; the key becomes an ordinary field.')`, with the relation name substituted for "inspeksi".
  - Show server errors as-is.

- [ ] **Step 4: Filter tables out** of the Sidebar add-layer list and the App Builder dataset picker with `!isTable(a)`. In the policy editor (Settings → security), when a rule's `fields` list leaves out a field whose schema entry has `relation`, show `tx('Aturan ini menyembunyikan field kunci relasi; pengguna yang cocok tidak akan melihat relasi ini.', 'This rule hides a relation key; matching users will not see this relation.')`.

- [ ] **Step 5: Typecheck.** Expected: exit 0.

- [ ] **Step 6: Verify in the app** (web build, browser pane, local admin):
  1. Create table "Inspeksi Uji" and add the fields `kondisi` (text) and `tanggal` (date).
  2. On a hydrant-like point dataset, go to Settings → Relasi and add Inspeksi Uji. The key field appears in the table's Field list as locked.
  3. Map Studio's add-layer list does not show Inspeksi Uji.

- [ ] **Step 7: Commit** `feat(web): table datasets and relation settings`

---

### Task 6: Web — shown as one package

**Files:**
- Create: `apps/web/src/components/asset/RelatedRecordsPanel.tsx`
- Modify: `apps/web/src/pages/workspace/WorkspacePage.tsx` (grouping, search hint)
- Modify: `apps/web/src/pages/workspace/AssetDetailsPage.tsx` (tab `'related'`, parent Data column, child key link, child Overview "Bagian dari", share and delete checkboxes)
- Modify: `apps/web/src/styles/asset-details.css`

**Interfaces:**
- Consumes: `listRelations`, `relationCounts`, `fetchRelated`, `relatedParents`, the `includeRelated` options (Task 5).
- Produces: `RelatedRecordsPanel(props: { child: string; relation: AssetRelation; parentFid: string; onClose: () => void })`.

- [ ] **Step 1: Workspace grouping.**
  - In the folder/list view, a table whose `relatedParents` contains an id present in the current page is rendered folded under each such parent, with a `tx('Tabel terkait', 'Related table')` chip and an expand toggle on the parent row.
  - Otherwise, it renders top-level.
  - With a search query or a type filter active, there is no grouping. Tables show `tx('Terkait dengan', 'Related to') + ' ' + parent title`.

- [ ] **Step 2: Asset details.**
  - Tab `'related'` (`tx('Tabel terkait', 'Related tables')`, icon `Link2`) shows on datasets with ≥1 parent relation. It lists each child title, its count (sum of `relationCounts`), and a link to its Data tab.
  - The child's Overview shows `tx('Bagian dari', 'Part of') + ' <parent title>'` with links, one per parent.

- [ ] **Step 3: Parent Data table.**
  - One column per parent relation shows `<name> (n)` from `relationCounts`; a click opens `RelatedRecordsPanel` beside the table, the same way the history panel opens.
  - On a child table, the key column renders the first 8 characters of the id, linking to `/workspace/item/{parent}?tab=data`.

- [ ] **Step 4: Package actions.**
  - The share dialog and the visibility control on a parent show a checkbox, `tx('Terapkan juga ke tabel terkait', 'Also apply to related tables') + ' (n)'`, ticked by default. When the response's `related.skipped` is non-empty, show `tx('Dilewati (tidak punya akses kelola):', 'Skipped (no manage access):')` + titles.
  - The parent's delete confirm shows `tx('Hapus juga tabel terkait', 'Also delete related tables') + ' (n)'`, unticked by default.

- [ ] **Step 5: Typecheck**, then **verify in the app**:
  1. The Workspace shows Inspeksi Uji folded under its parent.
  2. A parent Data row shows `Inspeksi (n)` and the panel lists records.
  3. Sharing the parent to a team with the box ticked makes the table visible to a team member (check with a second local user, or through the API).

- [ ] **Step 6: Commit** `feat(web): show parent and related tables as one package`

---

### Task 7: GeoHub Field — related records offline

**Files:**
- Modify: `apps/web/src/field/db.ts` (`DatasetMeta.relations`, `DatasetMeta.isTable`, `ConflictRecord.status` gains `'waiting'`)
- Modify: `apps/web/src/field/sync.ts` (`download`, `removeDownload`, `syncAll`, `push`)
- Modify: `apps/web/src/pages/field/FieldPage.tsx` (dataset list, `FeatureForm` related sections, child form, Issues)

**Interfaces:**
- Consumes: `listRelations` (Task 5) and the existing `saveFeature`, `attach` and `newId`.
- Produces:
  - `DatasetMeta.relations: { id: string; name: string; childId: string; childKey: string; canWrite: boolean }[]` (parent role only).
  - `DatasetMeta.isTable: boolean`.
  - `export function pushOrder(metas: DatasetMeta[], queuedIds: Set<string>): string[]` — non-table ids first, then tables, each group in its existing order.
  - `export async function waitingParent(op: QueuedOp, metas: DatasetMeta[]): Promise<string | null>` — returns the parent feature id the op waits for when its key points to a feature that still has a queued op (or a `ConflictRecord`) in the parent dataset; otherwise null.

- [ ] **Step 1: Download.**
  - `download(parent)` also downloads every relation child the user can view (one `download(child)` each, recorded with `isTable: true`).
  - `removeDownload(parent)` removes children that no other downloaded parent references.
  - The dataset list hides `isTable` metas.

- [ ] **Step 2: Parent form sections.**
  - For each relation, show `<name> (n)` and the latest 5 child records newest first, each summarised by the first two non-key schema fields. A tap opens the child form (read-only unless `canWrite`).
  - When `canWrite`, show `+ <name> baru` (`tx('baru', 'new')`), which opens the child form with `props[childKey] = parent id`; the key input is hidden.
  - Use the existing `FeatureForm` with `dataset = child meta` and `geometry: null`; it has no map capture.
  - Attachments use `attach(childId, recordId, …)`.

- [ ] **Step 3: Sync order and waiting children.**
  - `syncAll` iterates `pushOrder(...)`.
  - In `push(child)`, ops for which `waitingParent` returns non-null are not sent. They stay queued, and a `ConflictRecord` `{ key: 'wait:' + op.id, status: 'waiting', message: tx('Menunggu', 'Waiting for') + ' ' + parentName }` is written.
  - Clear that record once the op is sent.
  - Issues shows waiting items with a `tx('Buang', 'Discard')` action that deletes the queued op, after a confirm.
  - Never delete a waiting op automatically.

- [ ] **Step 4: Typecheck.** Expected: exit 0.

- [ ] **Step 5: Verify in the app** (browser pane, mobile preset, DevTools offline via `navigator.onLine` emulation or by stopping the API container):
  1. Download the hydrant dataset; the related table is downloaded too and not listed separately.
  2. Offline: create a hydrant, then add an inspection from its form.
  3. Go online and sync. Both arrive, and the server read shows the key equals the new hydrant id.
  4. **Review Focus 5:** offline, create a hydrant, add an inspection, then delete the hydrant. Sync: the inspection stays in Issues as waiting (or as denied with the standard message) and is not lost.
  5. Restart the API container before going back online so the e2e state is clean.

- [ ] **Step 6: Commit** `feat(field): related records in the parent form, offline`

---

### Task 8: Docs and full CI pass

**Files:**
- Modify: `README.md` (feature bullets: tables, relations, package view; mention Field)
- Modify: `docs/ARCHITECTURE.md` (data model: `asset_relations` and table datasets; sync section: push order and waiting children; module table: `routes::relations`)
- Modify: `SECURITY.md` (§4: related records use the child's access; a hidden key removes the relation for that user)

- [ ] **Step 1: Update the docs** in English, one bullet or sentence each.

- [ ] **Step 2: Full local CI:** fmt, clippy, `cargo test --workspace`, E2E, typecheck, web build. Expected: all green.

- [ ] **Step 3: Commit** `docs: asset relations`
