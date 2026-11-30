# Asset relations (parent → child tables) — design

Status: draft, awaiting approval.

## Intent

A hydrant (a point dataset) is inspected many times. Today GeoHub has no way
to keep those inspections as their own records linked to the hydrant: one
asset is one layer, and every dataset is a map layer. Field officers need to
open a hydrant in GeoHub Field, see its past inspections, and add a new one —
offline too. Office staff need to see each hydrant's inspections.

The concept (non-spatial tables plus 1:N relations) comes from gratis-gis.
The implementation is our own; no gratis-gis code is copied (AGPL).

## Goals
1. **Non-spatial tables.** A dataset can be a table without geometry
   ("Inspeksi"). Policies, history, sync conflicts and the schema editor apply
   to it unchanged.
2. **1:N relations between datasets.** A manager links a parent dataset
   (Hydrants) to a child table (Inspections). Each child record points to one
   parent feature through a key field holding the parent feature id.
3. **GeoHub Field.** The hydrant form shows its inspections and a
   *+ New inspection* button that prefills the key. Works offline, including
   for a hydrant created offline.
4. **Office view.** *Asset details → Data* on the parent shows each feature's
   related record count and opens the related records.
5. **Security holds across the link.** Related records are always read and
   written with the child dataset's own permission and policies.

## Non-goals (for now)
- Relations keyed on an attribute (e.g. `kode_hidran`). May come later as an
  option on top of this design.
- M:N relations, relations to non-dataset assets, cross-organization relations.
- Related records in Map Studio pop-ups, App Builder widgets, or exports.
- Cascading deletes.
- Sublayers inside one asset (rejected earlier, see Approaches).

## Anti-goals
- **No leaks through the link.** A user who can see hydrants but not
  inspections must not learn anything about inspections (not even counts), and
  a key value must not let anyone probe parent features they cannot see.
- **Field must never silently lose an offline record**, including a child
  whose parent was created offline in the same session.
- **Existing datasets, maps and apps keep working** with no migration of
  their data.

## Approaches considered
| | Approach | Pros | Cons |
|---|---|---|---|
| **1 (chosen)** | A relation object (`asset_relations`) links parent and child datasets; the child key field holds the parent **feature id**. | Key never changes; ids made offline exist before sync; reuses every existing dataset mechanism. | Imported data keyed by a custom code must be mapped to feature ids first. |
| 2 | Relation through an attribute field (`kode_hidran`). | ArcGIS-like, fits imports. | Breaks when a code changes, duplicates possible, offline-created parents need a code by hand. |
| 3 | Inspections stored as a list inside the hydrant's attributes. | Simplest. | Two officers inspecting the same hydrant conflict on sync; no per-inspection history or policy; not analysable as a table. |
| — | Sublayers in one asset (from the earlier comparison). | Tidy "package" for users. | Every endpoint, policy, sync, Field and App Builder path changes; 3–4× the work and high regression risk. |

The user chose approach 1 (2026-11-30).

A table is a **regular `dataset`** with `config.geometry_type = "none"`, not a
new `asset_type` *(my call)*: `acl::dataset_access`, policies, sync, history
and the schema editor only recognise `dataset`/`form`, and `features.geom` is
already nullable, so every mechanism applies with no change.

## Design

### Data (migration `0004_asset_relations.sql`)

**Table `asset_relations`:**
- `id UUID PK DEFAULT gen_random_uuid()`
- `org_id UUID NOT NULL REFERENCES organizations ON DELETE CASCADE`
- `parent_id UUID NOT NULL REFERENCES assets ON DELETE CASCADE`
- `child_id UUID NOT NULL REFERENCES assets ON DELETE CASCADE`
- `name TEXT NOT NULL` — label shown in the UI ("Inspeksi").
- `child_key TEXT NOT NULL` — field name in the child schema.
- `created_by UUID REFERENCES users ON DELETE SET NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `UNIQUE (child_id, child_key)`; `CHECK (parent_id <> child_id)`.
- Index on `parent_id`.

Rules, checked by the API on create:
- Both assets are datasets in the caller's organization; the caller has
  `manage` on **both**.
- The child is a table (`geometry_type = "none"`) *(my call: keeps Field and
  maps simple; a spatial child can come later)*.
- The parent is a **spatial** dataset (`geometry_type` is not `"none"`)
  *(my call)*. So relations are one level deep: a table is never a parent,
  chains like Hydrant → Inspection → Finding are not possible in v1, and
  cycles cannot occur. Field's push order is simply "spatial parents, then
  tables".
- A parent may have several child relations; a child may have several parents
  (each with its own key).

**Child key field.** Creating a relation adds a field to the child schema in
the same transaction: name `child_key` (default `<parent title slug>_id`,
editable at creation), `data_type: "text"`, plus `"relation": "<relation id>"`.
The schema editor refuses to rename, retype or drop a field that carries
`relation` while the relation exists, with an explanation. `nullable` may be
set as for any field (the schema has `nullable`, not `required`).

**Column policies and the key** *(my call)*. If a user's column policy on the
child hides the key field, the relation does not exist for that user: it is
left out of `GET …/relations`, related reads and counts return 404, and a
write that sets the key is `denied`. Hiding the key never yields a silent
orphan or leaks which parent a record belongs to. The policy editor shows a
note when a policy hides a relation key.

**Table datasets.** Created with `POST /api/assets` (`type: "dataset"`,
`config: { kind: "table", geometry_type: "none", schema: [...] }`). Every write
path (sync push, layer save, restore, conflict apply) rejects a non-null
geometry for such a dataset with `400`/`error` "this dataset is a table and
has no geometry".

**Deleting.**
- A parent **feature** deleted → its child records are **kept** (user
  decision, 2026-11-30). They stay searchable; restoring the parent through
  history reconnects them, since the key is unchanged.
- A parent or child **dataset** deleted → the relation row is removed by the
  FK cascade; child data stays, and the key field loses its `relation` marker
  (becomes an ordinary text field).
- Removing a relation (`DELETE`) does the same: data stays, marker removed.

### Write validation (child records)

On every child write path — sync push (`apply_op`), layer save
(`replace_all`), restore, conflict apply — when the key value is **new or
changed** (create, or an update whose key differs from the stored value):
- `null`/absent is allowed when the key field is `nullable`; otherwise the
  write is `denied` *(my call: the first server-side nullable check, applied
  only to relation keys, on all four write paths)*.
- Otherwise it must be the id of a **live** feature in the parent dataset that
  the **writer can read** (parent `dataset_access` + read row predicate).
- Failure → `denied` with message "`<key>` does not point to a <parent title>
  feature you can see". The same message is used whether the feature does not
  exist, is deleted, or is outside the writer's scope, so the check cannot be
  used to probe.

An unchanged key is not re-checked, so inspections of a deleted hydrant can
still be edited. The "stored value" is the key in the latest
`feature_history` snapshot of that child record *(my call)*. A tombstone has
`props = '{}'`, but its `delete` snapshot keeps the last content, so reviving
or restoring a deleted inspection of a deleted hydrant is not refused.

### API

All endpoints go through `acl::dataset_access` / `acl::require_permission`.

| Endpoint | Permission | Content |
|---|---|---|
| `GET /api/assets/{id}/relations` | view on `{id}` | Relations where `{id}` is parent or child: `id`, `name`, `role` (`parent`/`child`), `child_key`, the other asset `{id, title, geometry_type}`. A relation is omitted if the caller cannot view the other asset. |
| `POST /api/assets/{id}/relations` `{child_id, name, child_key?}` | manage on both | Creates the relation and the child key field; returns the relation. 400 on rule violations, 409 if `child_key` already exists in the child schema. |
| `DELETE /api/assets/{id}/relations/{rid}` | manage on parent | Removes the relation; keeps data; unmarks the field. |
| `GET /api/assets/{child}/features?related={rid}&parent_fid={fid}` | view on child | Child features with `props->>child_key = fid`, under the child's predicate and mask. Same response shape as a normal read. |
| `GET /api/assets/{parent}/relations/{rid}/counts` | view on parent **and** child | `{ "<parent fid>": n }` counting child rows visible to the caller (child predicate). Caller without child view → 404. |

Audit events: `relation.created`, `relation.deleted`.

### GeoHub Field

- `DatasetMeta` gains `relations` (as from `GET …/relations`, parent role only)
  and whether the user may write each child.
- **Download.** Downloading a parent also downloads each related child table the
  user can view (full sync as today, under the child's policy) *(my call:
  officers need past inspections offline)*. Child tables are not shown as their
  own entry in the collect list; they are reached through the parent form
  *(my call)*.
- **Parent form.** One section per relation: "<name> (n)", the latest records
  (newest first, summarised by the first two schema fields), tap to open and
  edit (if the user may write the child), and **+ New <name>** which opens the
  child form with the key prefilled and hidden. Attachments work on child
  records as on any feature.
- **Sync order.** `syncAll` pushes spatial parents first, then tables, then
  pulls.
- **Children wait for their parent** *(my call)*. Today a denied op is removed
  from the queue and only parked in *Masalah* (Issues) with "dismiss". That
  would lose an inspection made for an offline hydrant whose push failed. So:
  - a child op whose key points to a parent feature that still has a queued,
    unsynced op stays in the queue and is not sent;
  - if that parent op ends as `denied`/`error`/`conflict`, the waiting child
    ops stay queued and show in Issues as "Waiting for <parent name>", with
    the parent's problem shown next to them;
  - once the parent is resolved (it syncs, or the officer dismisses it), the
    children are sent on the next sync; if the parent was dismissed they are
    sent with their key and get the normal `denied` message, which is kept in
    Issues;
  - an officer can discard a waiting child explicitly; nothing is dropped
    without that action.

### Web (office)

- **Workspace → New → Table** *(my call: today a dataset can only be created
  from GeoJSON)*: title, then open *Asset details → Data → Field* to define the
  fields.
- **Asset details → Settings → Relations** (manage, datasets only): list both
  directions; *+ Relation* (choose a child table from datasets the user
  manages in the org, name, key name); remove with confirm.
- **Asset details → Data** on a parent: one column per relation with a
  "<name> (n)" button opening a side panel with that feature's related records
  (read through the child endpoint). On a child table, the key column shows a
  short parent id with a link to the parent's Data tab.
- **Map Studio / App Builder:** table datasets are left out of the "add layer"
  pickers so a geometry-less dataset never becomes a broken map layer.

### Shown as one package

The data stays in separate assets, but the UI presents a parent and its child
tables as one package (user decision, 2026-11-30). Each table keeps its own
permissions and policies, so access can still differ (e.g. a contractor sees
hydrants but not inspection results).

- **Workspace.** A child table is listed folded under its parent with a
  "Tabel terkait" (Related table) label, not as its own top-level row.
  - The asset listing returns `related_parents: [asset id]` for each table,
    limited to parents the caller can view; the client does the grouping.
  - A table whose parents the caller cannot view is listed top-level as
    usual *(my call: never hide an asset the user may open)*.
  - A table with several parents appears under each of them.
  - Search results and type filters list tables directly, with a
    "Terkait dengan <parent>" (Related to …) hint.
  - Grouping is display only: folders, moving and the "modified" date of the
    table are unchanged *(my call)*.
- **Sharing.** The parent's share dialog and visibility control get an
  "Also apply to related tables (n)" checkbox, ticked by default.
  - Server side: `include_related: true` on the existing share / visibility
    endpoints applies the same share or visibility to every child table in one
    transaction *(my call: atomic and audited, rather than n client calls)*.
  - Children the caller does not `manage` are skipped; the response lists
    them and the dialog says which were skipped.
  - Removing a share with the box ticked removes the matching share from the
    children too.
  - The same rules as any share apply (same org, `share:*` privileges).
- **Asset details.** The parent gets a "Tabel terkait" (Related tables) tab
  listing each child table (name, record count, link to its Data tab). A
  child's Overview shows "Bagian dari <parent>" (Part of …) with a link.
- **Deleting a parent dataset.** The confirm dialog offers "Also delete
  related tables (n)", **unticked** by default *(my call: deleting data stays
  opt-in, matching the keep-on-delete decision for features)*.

UI text uses `tx(id, en)`.

### Testing
- **e2e:**
  - create a table dataset; geometry is rejected on push and on layer save;
  - create a relation; the key field appears and the schema editor refuses to
    rename/drop it; a table parent and a non-table child are rejected; manage
    on both is required;
  - a non-nullable key rejects a null value; a column policy that hides the
    key removes the relation for that user (no listing, 404 on reads/counts,
    `denied` on writes that set the key);
  - deleting a child record whose parent is deleted, then restoring it through
    history → ok;
  - push a child with a valid key → ok; with a random id, an id from another
    dataset, or a parent outside the writer's row scope → `denied` with the
    same message;
  - push a child whose parent does not exist yet → `denied`; after pushing the
    parent, the same op → ok (the Field ordering case);
  - delete the parent feature → children kept and still editable with an
    unchanged key;
  - related read and counts follow the child's row/column policy; a user with
    parent view but no child view gets no relation listed and 404 on counts;
  - deleting the child dataset removes the relation and leaves nothing
    dangling;
  - the asset listing returns `related_parents` only for parents the caller
    can view;
  - a share with `include_related` reaches every child the caller manages,
    skips and reports the rest, and removing it removes the child shares;
    visibility with `include_related` likewise.
- **Web:** typecheck and build as in CI; browser check of the Field flow
  (offline hydrant + inspection, then sync) and the office side panel.

## Constraints
- Never commit `.env`/`.certs`; the repo stays private.
- Work on a feature branch, not `main`.
- Migration `0004` only adds objects; existing datasets need no data change.
- Docs and PR text in English; UI copy in Indonesian via `tx()`.

## Left to the builder
- Exact JSON shapes beyond the fields listed, following existing responses.
- How the related-records panel and Field section look, following
  `asset-details.css` and the existing Field form.
- The slug rule for the default key name.
