# Map Layers as App Data Sources Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dataset layer of a saved Map Studio map can be the data source of any App Builder widget and of a new app's template, honouring the layer's filter and calculated fields.

**Architecture:** A new source id form `map:<mapId>/<layerId>` is resolved by the app data provider into rows (`layerFeatures(layer).shown`). All widget state is already keyed by source id, so widgets need no change. The linked Map widget, the source picker and the new-app dialog switch to these ids.

**Tech Stack:** React 19 + TypeScript, MapLibre, App Builder runtime in `apps/web/src/appbuilder`.

**Spec:** `docs/superpowers/specs/2026-12-10-appbuilder-map-layer-sources-design.md`

## Global Constraints

- UI copy through `tx('<Indonesian>', '<English>')`.
- Existing dataset source ids and apps keep working unchanged.
- OGC, raster, tile and inline layers are never offered as data sources (`isHostedDataset` false).
- Verification (no web test runner): from `apps/web`,
  `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W):/w" -w /w node:26-alpine sh -c 'npm run -s typecheck && npx eslint <touched files>'`
  → typecheck passes, no new eslint errors in touched files (pre-existing ones are known). Browser check needs `docker compose up -d --build --no-deps web` from the repo root, app on `http://localhost:15173`.

## Review Focus

1. Map deleted, unreadable, or layer removed from the map after a widget was bound → that widget shows its error/empty state, others keep working (Task 1 browser check: bind a source with a bogus layer id).
2. Layer filter with no matching features → widgets show zero rows, not the whole dataset (Task 1 browser check with a filter that matches nothing).
3. Map with no dataset layers (only OGC/raster) → not listed in pickers; choosing it in the dialog is impossible (Task 2/3 checks).
4. Same dataset in two layers with different filters → two distinct sources with different counts (Task 1 browser check).
5. Click on linked map selects a feature → Details/Table bound to the layer source highlight it (Task 1 browser check).

---

### Task 1: Resolve layer sources and use them in the linked map

**Files:**
- Create: `apps/web/src/appbuilder/layerSource.ts`
- Modify: `apps/web/src/appbuilder/linkedMap.ts` (move map loading out; switch hosted layers to layer source ids)
- Modify: `apps/web/src/appbuilder/data.tsx` (`load` branches on layer source)
- Modify: `apps/web/src/appbuilder/widgets/map.tsx` (`useMapSources`, click selection, `LinkedLegend` hide key)
- Modify: `apps/web/src/appbuilder/widgets/data.tsx` (`DetailsWidget` pop-up lookup)
- Modify: `apps/web/src/pages/appbuilder/AppEditorPage.tsx` (`linkedFirst`)

**Interfaces:**
- Produces (in `layerSource.ts`):
  - `layerSourceId(mapId: string, layerId: string): string` → `` `map:${mapId}/${layerId}` ``
  - `parseLayerSource(id: string): { mapId: string; layerId: string } | null` (null for anything else; layer ids may contain `/`, split at the first `/` after `map:`)
  - `loadMap(mapId: string): Promise<LinkedMap>` — moved unchanged from `linkedMap.ts` (with `LinkedMap` type and the in-flight cache); `linkedMap.ts` re-exports `LinkedMap`.
  - `fetchLayerSource(id: string): Promise<{ features: Feature[]; asset?: PortalAsset; layer: LayerItem }>` — throws `Error` with readable `tx` message when the map fails, the layer is missing, or `!isHostedDataset(layer)`. Features = `layerFeatures({ ...layer, data: fc }).shown` mapped back to GeoJSON features whose `properties` include calculated fields and whose `id` is kept.
  - `isHostedDataset` moves here too; `linkedMap.ts` re-exports it so existing imports keep working.
- Consumes: `normalizeLayers` (`lib/mapProject.ts`), `layerFeatures` (`lib/layerView.ts`), `fetchAsset`, `fetchFeatures`.

- [ ] **Step 1: Create `layerSource.ts`** with the functions above. Check `ViewFeature` in `lib/layerView.ts` for how to get back the original feature + computed props.
- [ ] **Step 2: `data.tsx` `load(id)`**: when `parseLayerSource(id)` is non-null, use `fetchLayerSource(id)` for `features`/`asset`; otherwise unchanged. `fields` = `inferFields(features)` in both cases.
- [ ] **Step 3: `useLinkedLayers(mapId)`**: for hosted layers use `src = layerSourceId(mapId, l.id)` for `ensure`, `datasets[src]`, `filterRows(..., src)`, and the error filter; set `assetId: src` on the returned hosted layer so downstream code that reads `assetId` as "the app source" keeps working (map click selection, `useMapSources`, Details, Button zoom). `hidden` key stays `l.id`.
- [ ] **Step 4: Follow-ups**: `DetailsWidget` finds the saved pop-up by `l.assetId === source` on `useLinkedLayers` output (or by `parseLayerSource(source)?.layerId === l.id` on `useLinkedMap` layers); `AppEditorPage.linkedFirst` = `layerSourceId(mapId, firstHostedLayer.id)`. Grep `isHostedDataset(`/`assetId` in `appbuilder/` and `AppEditorPage.tsx` for any other place comparing a widget source with a raw dataset id.
- [ ] **Step 5: Verify** typecheck + eslint (Global Constraints).
- [ ] **Step 6: Browser check** (rebuild web). Test app "Uji Scroll" (`c9c0604a-f360-48af-86b5-5fd327258eed`) is linked to "Kavling Commercial Map". Via SQL set its Details/List widgets' `source` to the layer source id of the map's first layer; check: map renders as before, click on a parcel fills Details, list count equals features drawn. Then set a source to `map:<mapId>/nope` → that widget shows error, others fine (Review Focus 1).
- [ ] **Step 7: Commit** `feat(appbuilder): saved map layers as app data sources`.

### Task 2: Source picker lists map layers

**Files:**
- Modify: `apps/web/src/appbuilder/controls.tsx`

**Interfaces:**
- Produces: `useMapLayerOptions(): { mapId: string; title: string; layers: { id: string; name: string }[] }[]` — session-cached promise like `useDatasetOptions`: `searchAssets({ type: 'map', limit: 200, sort: 'title' })`, then `loadMap` per map (`Promise.allSettled`), keep only maps with ≥1 `isHostedDataset` layer. `invalidateDatasetOptions` also clears this cache.
- Consumes: `loadMap`, `isHostedDataset`, `layerSourceId`, `parseLayerSource` (Task 1).

- [ ] **Step 1:** `SourcePick` renders `<optgroup label={tx('Dataset','Datasets')}>` with the datasets, then one `<optgroup label={map title}>` per map with options `value=layerSourceId(mapId, layer.id)`, text = layer name. The "unavailable" fallback text becomes `tx('(sumber tidak tersedia)', '(source unavailable)')`.
- [ ] **Step 2: Verify** typecheck + eslint.
- [ ] **Step 3: Browser check**: in the editor, a Chart widget's source select shows "Kavling Commercial Map" group with its layers; picking one fills the field pickers with the layer's fields (incl. calculated fields, if any) and the chart renders. A map with only OGC/raster layers is not listed (Review Focus 3; check against "Public map ed419dbe" contents).
- [ ] **Step 4: Commit** `feat(appbuilder): pick a saved map layer as widget source`.

### Task 3: New app from a saved map

**Files:**
- Modify: `apps/web/src/pages/appbuilder/AppBuilderPage.tsx` (`NewAppDialog`)
- Modify: `apps/web/src/appbuilder/templates.ts` (`TemplateCtx.mapId?: string`, passed to `def.defaults`)
- Modify: `apps/web/src/appbuilder/widgets/catalog.ts` (`defaults` ctx gains `mapId?: string`; `map` defaults)

**Interfaces:**
- `TemplateCtx = { title; source; mapId?: string; f }`; catalog `defaults(ctx: { source; f; mapId?: string })`.
- Map widget defaults when `mapId`: `{ mapId, layerSource: 'map', sources: [], basemap: 'auto', tools: {...same} }`.
- Consumes: `useMapLayerOptions`, `layerSourceId`, `fetchLayerSource` (Tasks 1–2).

- [ ] **Step 1:** Dialog: radio "Sumber utama": `Dataset` | `Peta`. Dataset path unchanged. Peta path: map select (from `useMapLayerOptions`) + layer select (default first layer); `source = layerSourceId(mapId, layerId)`; field guessing uses `fetchLayerSource(source)` features; `tpl.build({ title, source, mapId, f })`. Template preview `DUMMY` unchanged. The required-source error message also covers the map path.
- [ ] **Step 2:** `templates.ts` passes `mapId` through to `def.defaults`; catalog map defaults as above.
- [ ] **Step 3: Verify** typecheck + eslint.
- [ ] **Step 4: Browser check**: create "Uji Peta Sumber" from Operations Dashboard with Peta = Kavling Commercial Map: editor opens with the Map widget linked (looks like Map Studio), indicator/list/chart bound to the layer source with data, Filter narrows map + chart together. Delete the test app afterwards.
- [ ] **Step 5: Commit** `feat(appbuilder): start a new app from a saved map`.
