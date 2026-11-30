# Dataset feature history — design

Status: approved (2026-11-30).

## Intent

GeoHub currently stores only the latest state of each feature, plus
`version`, `seq` and a `deleted` flag. As soon as an attribute or geometry
changes, the old value is gone. As a result, three questions cannot be answered:
- who changed what, and when;
- what this data looked like on a given date;
- whose edit lost when a sync conflict happened.

The concept comes from gratis-gis, which records every change in an
append-only log. The implementation is written from scratch: gratis-gis is
AGPL-licensed, so none of its code is copied.

## Goals
1. **Per-feature history.** Every create, update and delete is recorded as a
   full snapshot (geometry and attributes), with actor, time and version.
2. **Read as of a date.** A dataset's features can be read as they were at
   time T.
3. **Restore an old version.** An old version can be restored as a new edit,
   so the current version is not lost.
4. **Sync conflicts kept on the server.** A losing edit can be reviewed,
   applied or dismissed by the dataset manager.
5. **Row and column policies still apply** on all these new read paths,
   exactly as on the existing read paths.

## Non-goals (for now)
- Replacing the `features` table with a log model. Tiles, sync, export,
  policies and Field keep reading `features`.
- As-of vector tiles, and an as-of view in Map Studio or App Builder. For now,
  as-of reads are only available through the API and the Data tab.
- Automatic history retention or pruning. All history is kept; retention
  settings can come later.
- History for non-dataset assets.

## Anti-goals
- **History must not leak data.** Columns hidden by a policy, or rows outside
  the user's read scope, must not be visible through history or as-of reads.
- **Existing write paths must not slow down noticeably.** The write paths in
  question: sync, layer save in Map Studio, and schema migration.

## Approaches considered
| | Approach | Pros | Cons |
|---|---|---|---|
| **A (chosen)** | A PostgreSQL trigger `AFTER INSERT OR UPDATE ON features` writes snapshots to a `feature_history` table. | Every write path is recorded automatically, including paths added later. No write code can "forget". Same transaction as the edit. | Part of the logic lives in SQL. The actor is taken from `updated_by`. |
| B | Rust code in every write path records history explicitly. | All logic in Rust. | There are 4+ write paths (sync, replace, schema migration, import); a new path is easy to miss. |
| C | An append-only log model like gratis-gis (`features` becomes a projection). | History becomes the source of truth. | Rewrites tiles, sync, policies, export and Field. Large risk for nearly the same result. |

The user already approved "history first" with a model that does not replace
`features`. A over B is my call: the trigger guarantees completeness.

## Design

### Data (migration `0003_feature_history.sql`)

**Table `feature_history`:**
- Columns:
  - `id BIGSERIAL PK`
  - `feature_id UUID`
  - `asset_id UUID REFERENCES assets ON DELETE CASCADE`
  - `version INT`
  - `op TEXT CHECK (op IN ('create','update','delete'))`
  - `geom GEOMETRY(Geometry,4326)`
  - `props JSONB`
  - `actor UUID REFERENCES users ON DELETE SET NULL`
  - `at TIMESTAMPTZ`
- Unique on `(feature_id, version)`.
- Indexes:
  - `(feature_id, version DESC)`
  - `(asset_id, at)`

**Trigger `features_history`** (AFTER INSERT OR UPDATE, FOR EACH ROW):
- INSERT → `create`.
- UPDATE with `deleted` false→true → `delete`. The snapshot uses the OLD
  values, so the delete row keeps the last content before deletion.
- Any other UPDATE, including reviving a deleted feature → `update`, with the
  NEW values.
- An UPDATE that changes none of `geom`, `props` or `deleted` → not recorded.
- Actor = `NEW.updated_by`, time = `NEW.updated_at`.
  - The existing `features_bump` trigger sets `updated_at = now()` and bumps
    `version` on every UPDATE. Several edits in one transaction still get
    distinct versions, even though their time is the same.
  - Every write path sets `updated_by`. The schema migration sets it too.

**Backfill.** One `create` row for every existing live feature:
- actor = `created_by`;
- time = `updated_at`;
- version = the current version.

So as-of reads are correct from now on. There is no history before the
migration, and the UI says so.

**Table `sync_conflicts`:**
- Columns:
  - `id UUID PK`
  - `asset_id`
  - `feature_id`
  - `op ('upsert'|'delete')`
  - `base_version`
  - `server_version`
  - `submitted JSONB` (the submitted geometry and attributes, only fields the
    sender may write)
  - `user_id`
  - `created_at`
  - `resolved_at`, `resolved_by`, `resolution ('applied'|'dismissed')`
- Index `(asset_id) WHERE resolved_at IS NULL`.

### Adjusted write paths
- **`replace_all` (layer save in Map Studio).** Today every row is first
  marked deleted, then upserted again. With the trigger, every save would
  produce a spurious delete+update for every feature. Change it to:
  - only rows missing from the incoming collection are marked deleted;
  - unchanged rows are not UPDATEd (`WHERE` geom/props differ).

  The comparison:
  - attributes by `jsonb` equality, which ignores key order;
  - geometry with `ST_Equals` plus a same-type check. *(Changed to
    `ST_OrderingEquals` during review: `ST_Equals` missed reversed and
    densified lines.)*

  The first save may still record changes because of 7-decimal rounding;
  after that it is stable *(my call)*.

  A good side effect: `version`/`seq` no longer bump for no reason, so Field
  clients do not re-download everything.
- **Schema migration (`schema.rs`).**
  - Renaming a field also renames the key in `feature_history.props`.
  - Dropping a field also removes that key from history *(decided by the
    user, 2026-11-30)*. Reason: dropping a field means discarding its data,
    and column policies work by field name. Old values under a reused name
    must not reappear.
  - For rename and drop, the migration sets
    `SET LOCAL geohub.skip_history = 'on'` and the trigger skips it. History
    has already been changed the same way, so the latest snapshot still
    matches the `features` row.
  - **Type conversion does not skip history** *(my call)*: every feature
    whose value changes gets one `update` version. The actor is the user who
    changed the schema; the `UPDATE` in `schema.rs` sets `updated_by` too.
    That way the latest snapshot always matches `features`, and version
    diffs and restore show no spurious differences. Old versions keep their
    old values as they were.
  - Renaming to an existing name is already rejected by the existing schema
    validation. The same validation covers history.
- **Sync push (`apply_op`).** On a conflict, insert a row into
  `sync_conflicts`, then return the `conflict` response as today. The
  protocol does not change.

### New API

Every endpoint below goes through `acl::dataset_access` and uses the existing
row predicate and column mask.

| Endpoint | Permission | Content |
|---|---|---|
| `GET /api/assets/{id}/features/{fid}/history` | view | List of versions, newest first: `version`, `op`, `at`, actor (`id`, `username`), `geometry`, `properties`. |
| `GET /api/assets/{id}/features?as_of=<RFC3339>` | view | FeatureCollection as it was at time T, with the same `bbox`/`limit` parameters. |
| `POST /api/assets/{id}/features/{fid}/restore` `{version}` | edit | Restores that version as a new edit through the same `apply_op` path. |
| `GET /api/assets/{id}/conflicts?status=open\|all` | manage | List of conflicts: submitted version, current server version, sender. |
| `POST /api/assets/{id}/conflicts/{cid}/apply` | manage | Applies the losing version as a new edit; `resolution='applied'`. |
| `POST /api/assets/{id}/conflicts/{cid}/dismiss` | manage | `resolution='dismissed'`. |

**Policy rules for history and as-of reads:**
- **Column mask.** `properties` are filtered the same way as `masked_props`.
- **Row predicate.** The read predicate is evaluated against **each
  snapshot** (the history `props`/`geom`). Versions that do not pass are not
  shown. For `delete` rows the predicate is evaluated against their last
  content. Principle: a user only sees versions they are actually allowed to
  see.
- **Why per snapshot.** The current row need not pass the predicate.
  - A feature moved **into** the user's scope: its older out-of-scope
    versions stay hidden, because those snapshots do not pass.
  - A feature moved **out of** scope: older versions the user was allowed to
    see stay visible, but versions after the move do not.
  - Old → new diffs are computed only between visible versions, so the
    content of hidden versions does not leak through a diff.
  - The predicate used is always the current policy.
- **As-of reads (`as_of`).** For each feature, take the latest snapshot with
  `at <= T`.
  - If that snapshot is a `delete`, the feature is treated as **absent** at T.
  - The row predicate and column mask are evaluated against that snapshot.
  - The response carries `history_start`, the time of the history migration.
    For T before that time the result is only approximate: features last
    changed before T are correct, while those changed after T do not appear.
    The UI shows that warning.
  - `limit`/`bbox` behave as in a normal read.
- **Feature not found.** If no version passes, the response is 404, the same
  as a feature that does not exist.
- **Restore and apply** use the `apply_op` write checks, including the rule
  that the result must stay within rows the caller may write. If rejected,
  the response is `denied` with a message.
- **Restore content** *(my call)*:
  - What is restored is the selected version's attributes and geometry.
  - Keys not in the current schema are dropped. Other values are used as-is.
  - A `delete` version cannot be selected.
  - Restoring a feature that is currently deleted revives it with that
    version's content.
  - No base-version check: a restore always becomes a new version on top of
    the latest one.
- **Conflict apply** *(my call)*:
  - The losing edit is applied as a new version on top of the current server
    state, without a version check.
  - The write checks that apply are those of the **manager applying it**,
    since they are the one acting.
  - A `delete` conflict on a feature that is already deleted counts as
    applied.
  - The conflict list holds at most 200 per page.
- **History goes into the audit log.** Restores and conflict resolutions are
  written to the audit log (`features.restored`, `conflict.applied`,
  `conflict.dismissed`).

### Web UI

**Asset details → Data (table):**
- A "History" row menu opens a side panel:
  - a timeline of versions (time, user, kind);
  - the fields changed compared with the previous version, old → new value;
  - a "geometry changed" note when the geometry changed;
  - a "Restore this version" button for those with edit permission.
- A "View as of" control (date-time picker):
  - the table shows `as_of` data, read-only;
  - a "Showing data as of …" banner with a back-to-now button;
  - if the chosen date is before history began, a note
    "History available since <migration date>" appears.

**Asset details → Settings → "Sync conflicts"** (managers only, and only for
datasets):
- list of open conflicts;
- a comparison of the submitted version with the server version;
- Apply or Dismiss buttons;
- an open-conflict count badge in the sub-navigation.

UI text uses `tx(id, en)`.

### Testing
- **e2e** (`apps/api/tests/e2e.rs`):
  - create → update → delete produces 3 versions with the right content;
  - `as_of` between the steps returns the matching content;
  - restore creates a new version;
  - a layer save without changes adds no history;
  - renaming and dropping a field also updates history;
  - a sync conflict is recorded and can be applied or dismissed.
- **Policy e2e:**
  - a user with a column policy does not see hidden fields in history or
    `as_of`;
  - a user with a row policy does not see versions outside their scope,
    including old versions from before the feature was moved out of scope.
- Web typecheck and build run as in CI today.

## Constraints
- Do not commit `.env`/`.certs`. The repo stays private.
- Work happens on a separate branch, not directly on `main`.
- The migration only adds new objects and does not change `features`
  columns. Rollback = drop the trigger and the new tables.

## Left to the builder
- The exact JSON shape of the history and conflicts responses, following the
  style of existing responses.
- Display details of the history panel and the conflict comparison,
  following the `asset-details.css` style.
- The `limit` for per-feature history. Suggestion: the 200 newest versions,
  with `before_version` paging.
