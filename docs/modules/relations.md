# Tables and asset relations

Since 0.3.0. Related: [datasets](datasets.md), [sync and Field](sync-field.md), [feature history](feature-history.md).

## Purpose

Keep repeated records (e.g. inspections) as their own rows linked to a spatial feature (e.g. a hydrant). Field officers see and add a hydrant's inspections offline; office staff see each hydrant's inspections.

## How it works

### Tables

A table is an ordinary `dataset` with `config.geometry_type = "none"` (*Buat aset → Buat baru → Tabel* / Create asset → Create new → Table). Policies, sync, history and the schema editor apply unchanged. Every write path (sync push, layer save, restore, conflict apply) rejects a geometry on a table. Map Studio and App Builder layer pickers leave tables out.

### Relations (migration `0004_asset_relations.sql`)

- `asset_relations`: `org_id`, `parent_id`, `child_id`, `name` (UI label), `child_key`; unique on `(child_id, child_key)`; parent ≠ child.
- Rules on create:
  - both datasets are in the caller's organization and the caller has **manage** on both;
  - the parent is spatial and the child is a table, so relations are one level deep and cycles cannot occur.
- Creating a relation adds the key field to the child schema in the same transaction: `text`, marked `"relation": "<id>"`. The schema editor refuses to rename, retype or drop it while the relation exists.
- Deleting a parent **feature** keeps its children; restoring the parent through history reconnects them. Deleting either dataset, or the relation, removes the relation and clears the key marker (trigger `asset_relations_unmark`); child data stays.

### Key validation

`relations::check_keys` runs on every child write path (sync, layer save, restore, conflict apply) when the key is new or changed:

- `null` is allowed only if the key field is nullable;
- otherwise the key must be a live feature of the parent that the **writer can read**;
- every failure returns the same `denied` message, so the check cannot be used to probe parent features.

The "stored" key is taken from the latest history snapshot. Records of a deleted parent therefore stay editable, and can be revived.

A column policy that hides the key from a user removes the relation for that user: it is not listed, related reads and counts return 404, and writes that set the key are denied.

### API

| Endpoint | Permission |
|---|---|
| `GET /api/assets/{id}/relations` | view; omits relations whose other side the caller cannot view |
| `POST /api/assets/{id}/relations` `{child_id, name, child_key?}` | manage on both |
| `DELETE /api/assets/{id}/relations/{rid}` | manage on parent |
| `GET /api/assets/{child}/features?related={rid}&parent_fid={fid}` | view on child; child policies apply |
| `GET /api/assets/{parent}/relations/{rid}/counts` | view on parent and child |

The asset listing returns `related_parents` for each table, limited to parents the caller can view. Share and visibility endpoints accept `include_related: true` to apply the same change to every child the caller manages in one transaction; skipped children are reported. Audit: `relation.created`, `relation.deleted`.

### UI: parent and tables shown as one package

- **Workspace** folds tables under their parent with the label *Tabel terkait* (Related table). A table whose parent the caller cannot see is listed top-level.
- **Asset details**:
  - the parent has a *Tabel terkait* tab and an "<name> (n)" column that opens a related-records panel;
  - a child shows *Bagian dari <parent>* (Part of …).
- **Share and visibility dialogs** have an *also apply to related tables* checkbox, ticked by default.
- **Deleting a parent dataset** offers to delete its tables too; the box is unticked by default.
- **GeoHub Field**: see [sync and Field](sync-field.md#related-tables).

## Decisions

- **Key holds the parent feature id, not an attribute code.** Ids never change and exist offline before sync. Codes can change and duplicate. Storing inspections as a list inside the hydrant was rejected because two officers would conflict on every sync. Sublayers inside one asset were rejected because they touch every endpoint and policy path.
- **A table is a `dataset`, not a new asset type,** so every dataset mechanism applies with no change.
- **Each table keeps its own permissions,** so access can differ: for example, a contractor sees hydrants but not inspection results.

## Limits

- No attribute-keyed, M:N, cross-organization or multi-level relations.
- No cascading deletes.
- Related records are not shown in Map Studio pop-ups, App Builder or exports.

## Tests

`apps/api/tests/e2e.rs` (`asset_relations`) covers:
- table geometry rejection;
- relation rules and the key-field lock;
- nullable keys;
- hidden-key policies;
- probing with foreign or out-of-scope ids;
- children of a deleted parent;
- related reads and counts under child policies;
- `related_parents`;
- `include_related` sharing.

## Code

- `apps/api/migrations/0004_asset_relations.sql`
- `apps/api/src/routes/relations.rs`
- `apps/web/src/components/asset/RelationsPanel.tsx`, `apps/web/src/components/asset/RelatedRecordsPanel.tsx`
