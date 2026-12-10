# App Builder linked map — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the App Builder Map widget link to a saved Map Studio map and render it exactly as Map Studio does, while dataset layers keep App Builder filtering and selection.

**Architecture:** The Map widget gains `props.mapId`. A hook loads the `map` asset, normalises its layers with the same function Map Studio uses, swaps each dataset layer's `data` for the app's filtered rows, and draws everything with `syncLayersToMap` from `lib/mapSync.ts`. Legend/Layers widgets read the same hook.

**Tech Stack:** React 18 + TypeScript, MapLibre GL, existing `lib/layerView.ts` / `lib/mapSync.ts`.

**Spec:** `docs/superpowers/specs/2026-12-10-appbuilder-linked-map-design.md`

## Global Constraints

- Apps without `props.mapId` must behave exactly as before.
- UI text through `tx('<Indonesian>', '<English>')`; code comments and docs in English.
- No new dependencies. No web unit-test runner exists: each task is verified with `npm run typecheck` and `npm run lint` in `apps/web`, plus the browser check named in the task (dev server: `http://localhost:15173`, running in Docker with HMR).

## Review Focus

- Map asset the viewer cannot read (or deleted): widget shows a placeholder, the rest of the app still works.
- Dataset layer the viewer cannot read: layer is skipped, other layers render.
- Basemap switch (Basemap widget or theme change) after load: map layers are re-added on `style.load` (`gen` bump), not lost.
- Map with zero layers or only raster/tile layers: renders, Legend/Layers show those layers, no crash on click.
- Switching the widget back to Manual datasets: old `sources` reappear, map layers are removed.

---

### Task 1: Shared layer normalisation + `useLinkedMap`

**Files:**
- Create: `apps/web/src/lib/mapProject.ts`
- Modify: `apps/web/src/app/hooks/useMapProject.ts:60-75` (use the shared function)
- Create: `apps/web/src/appbuilder/linkedMap.ts`

**Interfaces:**
- Produces: `normalizeLayers(raw: unknown[]): LayerItem[]` in `lib/mapProject.ts` — the exact defaults now inlined in `useMapProject` (`geometryType` from first feature or `'Polygon'`, `itemType 'vector'`, `sourceType 'geojson'`, `opacity 0.9`, `visible !== false`, `style {}`), filtering out entries without `id`.
- Produces: `useLinkedMap(mapId?: string): { status: 'idle' | 'loading' | 'ready' | 'error'; config?: MapProjectConfig; layers: LayerItem[]; error?: string }` in `appbuilder/linkedMap.ts`. Loads with `fetchAsset(mapId)`; module-level promise cache keyed by `mapId` so the Map, Legend and Layers widgets share one fetch.
- Produces: `useLinkedLayers(mapId?: string): LayerItem[]` — `useLinkedMap` layers where each layer with `assetId` gets `data` = app-filtered rows (`useRows(assetId)`, geometry only) and `visible` = `layer.visible && !hidden[layer.id]`. Layers whose dataset status is `error` are dropped.

- [ ] Step 1: Move the normalisation into `normalizeLayers`; make `useMapProject` call it. Map Studio must load an existing map unchanged (open one in `/apps/map-studio?asset=<id>`).
- [ ] Step 2: Write `useLinkedMap` and `useLinkedLayers`. `useLinkedLayers` calls `useRows` per dataset layer — implement with a child-free approach: collect `assetId`s, call `ensure` for each, read `datasets` + `filters` from `useAppData()` and apply the same filter function `useRows` uses (export it from `data.tsx` if needed rather than duplicating).
- [ ] Step 3: `npm run typecheck && npm run lint` — expected: no errors.
- [ ] Step 4: Commit `feat(appbuilder): load saved maps for the Map widget`.

### Task 2: Map widget renders a linked map

**Files:**
- Modify: `apps/web/src/appbuilder/widgets/map.tsx`

**Interfaces:**
- Consumes: `useLinkedMap`, `useLinkedLayers` (Task 1); `syncLayersToMap`, `queryableLayerIds`, `removeLayerFromMap` from `lib/mapSync.ts`.
- Produces: `MapWidget` honours `w.props.mapId`; `useMapSources()` returns, when linked, `[{ id: assetId, color: baseColor(layer), label: layer.name }]` for dataset layers so existing consumers (fit-to-data, AppEditorPage primary dataset) keep working.

- [ ] Step 1: When `p.mapId` is set: skip `<MapSource>`; add a `LinkedLayers` child (`{ map, gen, mapId, sel }`) that runs `syncLayersToMap(map, layers, highlight)` on every change of `layers`, `gen` or selection, and removes layers no longer present (and all on unmount) with `removeLayerFromMap`.
- [ ] Step 2: Highlight: for the selection `{ source, id }`, find the layer with `assetId === source`, then the index of the feature with `featureId(f) === id` in that layer's `data.features` → `{ layerId, fid }`.
- [ ] Step 3: Click/hover: when linked, query `queryableLayerIds(map, layers.map(l => l.id))`; hit's layer id prefix gives the layer, `properties.__fid` the index into its `data.features`; dataset layers call `ctx.select({ source: assetId, id: featureId(feature) })`; other layers do nothing.
- [ ] Step 4: Basemap/view: when linked and `p.basemap` is unset or `'auto'`, use `config.basemapId`; when `p.initialView` is unset, start at `config.center/zoom/pitch/bearing` and skip fit-to-data.
- [ ] Step 5: Placeholder when `status === 'error'`: `tx('Peta tersimpan tidak dapat dibuka', 'The saved map cannot be opened')`.
- [ ] Step 6: typecheck + lint; browser: link an app to a map with a symbolised dataset layer — same colours/labels as Map Studio; a Filter widget narrows it; clicking selects and highlights; switching basemap keeps layers.
- [ ] Step 7: Commit `feat(appbuilder): render linked Map Studio maps`.

### Task 3: Settings, Legend and Layers widgets

**Files:**
- Modify: `apps/web/src/appbuilder/widgets/registry.tsx` (`MapSettings`)
- Modify: `apps/web/src/appbuilder/widgets/map.tsx` (`LegendWidget`, `LayersWidget`)
- Modify: `apps/web/src/appbuilder/widgets/data.tsx` (`DetailsWidget`)

**Interfaces:**
- Consumes: `useLinkedMap`, `useLinkedLayers` (Task 1); `LayerLegend` from `components/LayerLegend.tsx`; `searchAssets({ type: 'map', limit: 200, sort: 'title' })`.

- [ ] Step 1: `MapSettings`: a `Pick` "Sumber layer / Layer source" with `manual` | `map`; `map` shows a select of map assets (`set({ mapId })`) and a link to `/apps/map-studio?asset=<mapId>` (new tab); `manual` sets `mapId: undefined` and shows today's layer list. Hide the Basemap select's effect note: when linked, its `auto` option reads "Ikuti peta / Follow the map".
- [ ] Step 2: Legend/Layers: when the Map widget is linked, list `useLinkedLayers` layers by `name` with `<LayerLegend layer={l} compact />`; Layers adds the eye toggle on `toggleHidden(layer.id)`.
- [ ] Step 3: `DetailsWidget` (`appbuilder/widgets/data.tsx:112`): when the selected feature's source is a dataset layer of the linked map and that layer has `popup` set, render the popup title/body with `renderTemplate(tpl, feature.properties, layerFields(layer))` above today's attribute list; otherwise unchanged.
- [ ] Step 4: typecheck + lint; browser: switch source both ways (Review Focus 5); legend matches Map Studio's; hiding a layer hides it on the map; Details shows the Map Studio pop-up text.
- [ ] Step 5: Commit `feat(appbuilder): choose a saved map as Map widget source`.
