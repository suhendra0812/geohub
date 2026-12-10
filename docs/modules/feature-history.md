# Feature history and sync conflicts

Since 0.2.0. Related: [datasets](datasets.md), [sync and Field](sync-field.md), [access control](access-control.md).

## Purpose

Answer three questions the latest-state `features` table cannot answer: who changed what and when, what a dataset looked like on a given date, and whose edit lost in a sync conflict.

## How it works

### Data (migration `0003_feature_history.sql`)

- `feature_history` holds a full snapshot (geometry and properties) of every create, update and delete: `feature_id`, `asset_id`, `version`, `op` (`create` | `update` | `delete`), `geom`, `props`, `actor`, `actor_label`, `at`. Unique on `(feature_id, version)`.
- The trigger `features_history` (AFTER INSERT OR UPDATE on `features`) writes it, so every write path is recorded, including future ones:
  - INSERT → `create`;
  - `deleted` false → true → `delete`, with the **old** content, so the delete row keeps the last state;
  - any other change of `geom`, `props` or `deleted` → `update` with the new content;
  - an UPDATE that changes none of them is not recorded.
- Actor is `updated_by`, time is `updated_at`. Imports leave the actor empty and set `actor_label` (`Sumber data: <title>`) through `SET LOCAL geohub.actor_label`.
- Existing features were backfilled with one `create` row each. `history_meta.started_at` marks when recording began; reads before that time are approximate and the UI says so.
- `sync_conflicts` stores sync edits that lost: `op`, `base_version`, `server_version`, the submitted content (only fields the sender may write), sender, and `resolved_at` / `resolution` (`applied` | `dismissed`).

### Write paths that had to change

- **Layer save** (`replace_all`, Map Studio) only marks missing rows deleted and only updates rows whose properties (`jsonb` equality) or geometry (`ST_OrderingEquals`) differ. Otherwise every save would record a spurious delete and update for every feature, and Field clients would re-download everything.
- **Schema edits** (`routes::schema`):
  - rename and drop rewrite `feature_history.props` the same way and set `geohub.skip_history`, so the latest snapshot still matches the row and old values never reappear under a reused name;
  - a type change is recorded as a new version per changed feature, with the schema editor as actor.
- **Sync push** inserts a `sync_conflicts` row on a version conflict. The protocol response is unchanged.

### API

| Endpoint | Permission | Result |
|---|---|---|
| `GET /api/assets/{id}/features/{fid}/history` | view | Versions, newest first, with actor (or `actor_label`) |
| `GET /api/assets/{id}/features?as_of=<RFC3339>` | view | The collection as it was at that time, plus `history_start` |
| `POST /api/assets/{id}/features/{fid}/restore` `{version}` | edit | Writes that version as a new version |
| `GET /api/assets/{id}/conflicts?status=open\|all` | manage | Submitted vs. server copy, sender |
| `POST /api/assets/{id}/conflicts/{cid}/apply` / `dismiss` | manage | Resolves the conflict |

Restore and conflict resolution are audited (`features.restored`, `conflict.applied`, `conflict.dismissed`).

### Policies on history

- Column masks apply to every snapshot.
- The row predicate is evaluated **against each snapshot**, not the current row. A feature that moved into a user's scope keeps its earlier out-of-scope versions hidden; one that moved out keeps the versions the user was allowed to see. Diffs are computed only between visible versions.
- `as_of` takes, per feature, the latest snapshot at or before T. A `delete` snapshot means the feature is absent at T.
- A feature with no visible version returns 404, like one that does not exist.

### UI

- *Detail aset → Data* (Asset details → Data):
  - a per-row history panel shows the changed fields (old → new), a geometry-changed note and *Kembalikan versi ini* (Restore this version);
  - *Lihat per tanggal* (View as of) shows the table read-only at a chosen time.
- *Pengaturan → Konflik sinkron* (Settings → Sync conflicts) lists open conflicts with an open-count badge, a side-by-side comparison and *Terapkan* / *Abaikan* (Apply / Dismiss).

## Decisions

- **A trigger, not code in every write path.** There are many write paths (sync, layer save, schema edit, restore, import). A trigger cannot be forgotten and runs in the same transaction. An append-only log replacing `features` was rejected: tiles, sync, export, policies and Field would all need rewriting.
- **Dropping a field also removes it from history.** Dropping a field means discarding its data, and column policies work by field name.
- **Restore** uses the selected version's content, drops keys not in the current schema, skips the base-version check and always lands on top of the latest version. A `delete` version cannot be restored; restoring a deleted feature revives it.
- **Conflict apply** writes the losing edit on top of the current server state, checked against the permissions of the manager who applies it.

## Limits

- No retention or pruning; all history is kept.
- No as-of tiles, and no as-of view in Map Studio or App Builder.
- History only for dataset features.

## Tests

`apps/api/tests/e2e.rs` (`feature_history`) covers: create/update/delete versions, `as_of` between steps, restore, a no-op layer save, rename/drop rewriting history, stored conflicts with apply and dismiss, and column and row policies on history (including versions from before a feature left scope).

## Code

- `apps/api/migrations/0003_feature_history.sql`
- `apps/api/src/routes/history.rs`, `apps/api/src/routes/conflicts.rs`, `apps/api/src/routes/features.rs` (`as_of`, `replace_all`, `apply_op`)
- `apps/web/src/components/asset/FeatureHistoryPanel.tsx`, `apps/web/src/components/asset/ConflictsPanel.tsx`
