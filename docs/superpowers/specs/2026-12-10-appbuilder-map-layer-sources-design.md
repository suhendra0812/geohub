# App Builder: map layers as data sources

## Intent

Like ArcGIS Experience Builder: a layer of a saved Map Studio map can be the
data source of any data widget (chart, table, list, indicator, filter,
details, export, …), and a new app can start from a map instead of a dataset.
Numbers on the dashboard must match what the map shows, so a layer source
honours the layer's Map Studio filter and calculated fields.

Builds on the linked Map widget (`2026-12-10-appbuilder-linked-map-design.md`).

## Goals

- `SourcePick` offers, next to datasets, a "From map" group: every hosted
  dataset layer of every saved map the user can read, labelled
  `<map title> › <layer name>`.
- The new-app dialog lets the user pick the primary source as either a dataset
  or a saved map (+ layer, default: first dataset layer). A map choice links
  the template's Map widget to that map and binds the other widgets to the
  chosen layer source.
- A layer source behaves exactly like a dataset source everywhere: fields,
  filters, selection, highlight, zoom, export.
- The linked Map widget draws its dataset layers from the same layer sources,
  so filter/selection between map and other widgets line up.

## Non-goals

- OGC, raster, tile and inline layers as data sources (no rows to read).
- Live sync while the app is open: a map edited in Map Studio shows up on the
  next load (same as the linked map today).
- Propagating filters between a layer source and its raw dataset; they are
  separate sources (as in Experience Builder).
- Migrating existing apps: manual datasets and existing `source` ids keep
  working unchanged.

## Anti-goals

- A chart counting features the map hides because of the layer filter.
- Leaking a map's layer to a viewer who cannot read the map or its dataset.

## Approaches

1. **Layer as its own source (chosen).** Source id `map:<mapId>/<layerId>`.
   The app data provider resolves it to rows: load the map, find the layer,
   fetch its dataset, apply calculated fields and the layer filter
   (`layerFeatures(layer).shown`). Every widget works unchanged because all
   state is keyed by source id. Cost: a layer source and its raw dataset are
   unrelated sources.
2. **Dataset id + per-widget "layer" setting.** Every widget would apply the
   layer filter itself; touches all widgets and invites inconsistent numbers.
   Rejected.

## Design

### Source id

`map:<mapId>/<layerId>` (helpers `layerSourceId(mapId, layerId)` and
`parseLayerSource(id)` in `appbuilder/linkedMap.ts`). Anything not matching is
a dataset id as before.

### Loading (`appbuilder/data.tsx` `load`)

For a layer source:

1. Fetch the map asset (reuse the in-flight cache in `linkedMap.ts`), run
   `normalizeLayers`, find the layer. Missing map or layer, or a layer that is
   not a hosted dataset → `status: 'error'` with a readable message.
2. Fetch the layer dataset's features (`fetchFeatures(assetId)`) and asset.
3. `layerFeatures({...layer, data})` → `shown`; store features with props
   including calculated fields; `fields` = `inferFields` of those features;
   `asset` = the dataset asset (for title, export name).

Feature ids are unchanged (`featureId`), so selection ids stay comparable.

### Linked Map widget

`useLinkedLayers` uses the layer source id instead of the dataset id for
hosted layers: `ensure(layerSourceId(mapId, l.id))`, rows from that source
filtered by app filters on that source, `hidden` keyed by that source.
Selection from a map click selects `{source: layerSourceId, id}`.
`useMapSources` returns layer source ids. Details, Legend/Layers toggles and
Button zoom follow automatically.

Double application of the layer filter / calculated fields when drawing is
harmless (idempotent) and accepted.

### Pickers

- `SourcePick`: `<optgroup>` "Dataset" + one `<optgroup>` per map with dataset
  layers. Maps listed via `searchAssets({type:'map'})`, layers read from each
  map's config (cached for the session like the dataset list). An unknown
  current value still shows "(source unavailable)".
- New-app dialog: "Primary source" radio Dataset | Map. Map → map select +
  layer select (dataset layers only). Field guessing uses the resolved layer
  source rows. Templates receive `source` = layer source id and a new optional
  `mapId` in `TemplateCtx`; the `map` widget defaults set `mapId`,
  `layerSource: 'map'` and no manual `sources` when `mapId` is given.
- Editor default source for new widgets (`AppEditorPage`) = first dataset
  layer source of the linked map.

### Display names

Wherever a source title is shown (widget empty states, export file name),
a layer source shows the layer name, falling back to the dataset title.

## Constraints

- No web unit-test runner; verification is typecheck, eslint on touched
  files (no new errors) and a browser check on the Docker build.
- Access: the viewer needs read access to both the map and the dataset; the
  API already enforces both. Unreadable → error state, nothing leaks.

## Left to the builder

- Exact UI copy (Indonesian + English via `tx`).
- Whether `SourcePick` loads map layers lazily on open or with the dataset
  list.
- Cap on maps listed (match the existing 200).
