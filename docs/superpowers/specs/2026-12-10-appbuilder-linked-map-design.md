# App Builder: Map widget linked to a saved map — design

## Intent

An app's Map widget should look exactly like a map designed in Map Studio
(symbology, labels, layer filters, raster/tile layers, basemap, start view)
and stay in sync when that map is edited later. Today the widget draws each
dataset in one flat colour, so authors redo their cartography per app.

## Goals

- In the Map widget settings, choose the layer source: **Manual datasets**
  (today's behaviour, unchanged) or **Saved map** (a `map` asset).
- With a saved map, the widget reads the map's config on every app load
  (linked, not copied) and draws it with Map Studio's own renderer.
- Basemap and initial view come from the map unless the app overrides them
  (Basemap widget, widget `initialView`).
- Hosted dataset layers of the map keep App Builder behaviour: cross-widget
  filters narrow them, clicking selects a feature, the selection highlights.
- Legend and Layers widgets show the map's layers with Map Studio legends
  and toggle their visibility.

## Non-goals

- Editing the map from the App Builder (that stays in Map Studio).
- Cross-filtering layers that are not hosted datasets (WMS/WMTS, external
  tiles, inline GeoJSON): they render, they do not filter.
- Copying/snapshotting a map into the app.

## Anti-goals

- A linked map that renders differently from Map Studio.
- Breaking existing apps: apps without `mapId` behave exactly as before.

## Approaches

1. **Linked map (chosen).** Widget stores `mapId`, loads the map config at
   runtime and renders through `syncLayersToMap`. Always matches Map Studio;
   largest change because App Builder filters must feed Map Studio rendering.
2. Import once: copy the map's layers into the widget. Exact at import time,
   drifts afterwards — fails the "stay in sync" intent.
3. Embed the map viewer in an iframe. Pixel-identical and cheap, but no link
   to tables, charts or filters.

The user picked 1.

## Design

- **Config.** Map widget props gain `mapId?: string`. When set, `sources` is
  ignored for drawing (kept so switching back restores it).
- **Loading.** A hook `useLinkedMap(mapId)` fetches the map asset and
  normalises its layers. The normalisation in `useMapProject` (defaults for
  `geometryType`, `itemType`, `sourceType`, `opacity`, `visible`, `style`)
  moves to a shared function used by both.
- **Data.** A layer with `assetId` takes its features from the App Builder
  dataset cache (`useRows(assetId)`), so app filters apply and the dataset is
  fetched once for all widgets. Other layers use their own `data`, tiles or
  raster config.
- **Rendering.** `syncLayersToMap(map, layers, highlight)` from
  `lib/mapSync.ts`, re-run on data/visibility/selection change and after a
  basemap style change. Layer visibility = map's `visible` flag, overridden by
  the app's `hidden[layer.id]` toggle.
- **Selection.** Click uses `queryableLayerIds`; the hit's `__fid` indexes the
  layer's (filtered) features; for dataset layers this calls
  `select({ source: assetId, id: featureId })`. The app selection maps back
  to `{ layerId, fid }` for the Map Studio highlight.
- **Legend / Layers widgets.** When the Map widget is linked, they list the
  map's layers using the existing `LayerLegend` component; Layers toggles
  `hidden[layer.id]`.
- **Data widgets.** The dataset picker already lists every dataset, so map
  layers are selectable as-is. New data widgets default to the linked map's
  first dataset layer (as they do today with `sources[0]`).
- **Settings UI.** A select "Layer source: Manual datasets / Saved map"; for
  Saved map, a dropdown of `map` assets and a link "Open in Map Studio".
- **Access.** If the viewer cannot read the map, the widget shows a
  placeholder; dataset layers the viewer cannot read are skipped (the API
  already filters them).

## Builder's calls (decided by Claude, open to correction)

- Clicking a feature keeps the App Builder selection card; when the map
  layer has a pop-up template, the card renders that template.
- Measuring, zoom and scale tools work the same in both modes.

## Verification

No web unit-test runner exists. Verify with `npm run typecheck`,
`npm run lint`, and in the browser: a linked app matches Map Studio for one
symbolised dataset layer and one raster layer; a Filter widget narrows the
dataset layer; clicking selects and highlights; editing the map's style in
Map Studio shows up after reloading the app; an app without `mapId` is
unchanged.
