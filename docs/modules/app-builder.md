# App Builder

Since 0.1.0; linked maps and map-layer sources since 0.7.0. Related: [Map Studio](map-studio.md), [access control](access-control.md).

## Purpose

Build web apps and dashboards without code, from widgets bound to datasets or to the layers of a saved Map Studio map. Apps are assets of type `app`; public apps open without login at `/apps/view/{id}`.

## How it works

### Editor and widgets

- Widgets sit on a drag-and-drop grid (react-grid-layout), with separate desktop and phone layouts.
- The editor has the widgets on the left, the canvas in the middle and the settings on the right: of the selected widget, or of the app when none is selected. Both panels close. Below 1100px they float over the canvas, one at a time. Below 768px the editor starts in the phone layout.
- *Phone layout* in the app settings moves widgets up and down without dragging (`appbuilder/phoneOrder.ts`). It is offered while the widgets are stacked in one column; *Rebuild from desktop* gets back to that.
- *Save* puts the changes live for everyone with access: there is no separate draft. The badge beside the title says whether there are unsaved changes, and *Open* shows the saved version.
- Chart colors are in `appbuilder/palette.ts`, one list per theme, always used in the same order. Each was checked for contrast with the card and for color blindness between neighbours.
- Templates: Blank Canvas, Map Viewer, Showcase Map, KPI Dashboard, Operations Dashboard, Data Editor, Data Explorer, Analytic Report.
- There are 21 widgets: map, legend, layer list, basemap gallery, search, bookmarks, coordinates, table, details, list, filter, editor, export, chart (13 kinds, Apache ECharts), KPI, gauge, text, image, embed, button, divider.
- Filters, selection and map extent are shared across widgets, keyed by **source id**.
- Each dataset is fetched once per app (`appbuilder/data.tsx`). All reads still go through the dataset's permissions and row/column policies.

### Linked map

- The Map widget's layer source is either *Manual datasets* or *Saved map* (`mapId`).
- A linked map is read on every app load, never copied. It is drawn with Map Studio's own renderer (`syncLayersToMap` in `lib/mapSync.ts`), so symbology, labels, layer filters, raster and tile layers, basemap and start view match Map Studio.
- The app can still override the basemap (Basemap widget) and the initial view.
- Map Studio and App Builder share layer normalization (`lib/mapProject.ts`).
- Hosted dataset layers take part in cross-widget filters and selection. Other layers (WMS/WMTS, tiles, inline GeoJSON) render but do not filter.
- Legend and Layers widgets list the map's layers with Map Studio legends and toggle their visibility.

### Map layers as data sources

- A layer of a saved map can be the source of any data widget. Its source id is `map:<mapId>/<layerId>` (`layerSourceId` and `parseLayerSource` in `appbuilder/layerSource.ts`).
- Loading such a source:
  - fetches the map;
  - finds the layer;
  - fetches the layer's dataset;
  - applies the layer's calculated fields and filter (`layerFeatures(...).shown`).

  As a result, numbers on the dashboard match what the map shows.
- `SourcePick` groups sources as *Dataset* and one group per map. The new-app dialog lets the primary source be a dataset or a map plus layer.
- A missing map or layer, or one the viewer cannot read, gives an error state for that widget. Nothing leaks.

## Decisions

- **Linked, not imported or embedded.**
  - A copy of the map drifts from it.
  - An iframe cannot take part in filters and selection.
- **A layer is its own source,** not a dataset plus a per-widget "layer" setting. Every widget then works unchanged and applies the filter the same way. The cost is that a layer source and its raw dataset are separate sources, as in ArcGIS Experience Builder.

## Limits

- No map editing from App Builder.
- No live refresh when the map changes while the app is open; the change shows on the next load.
- OGC, raster, tile and inline layers cannot be data sources.

## Tests

`apps/web/src/appbuilder/appbuilder.test.ts` covers the contrast of the chart colors and the phone order (`npm test`). The rest is checked with `npm run typecheck`, `npm run lint` and in a browser:
- a linked app matches Map Studio;
- filters narrow the map;
- clicking selects and highlights;
- an app without `mapId` is unchanged.

## Code

- `apps/web/src/appbuilder/` (`data.tsx`, `linkedMap.ts`, `layerSource.ts`, `templates.ts`, `widgets/`)
- `apps/web/src/pages/appbuilder/`
