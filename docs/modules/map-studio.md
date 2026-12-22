# Map Studio

Since 0.1.0. Related: [datasets](datasets.md), [App Builder](app-builder.md) (renders saved maps with the same code), [OGC and QGIS](ogc-qgis.md).

## Purpose

An editor for maps (`map` assets) similar to ArcGIS Map Viewer: it composes layers, styles them, and edits hosted data on the map.

## How it works

- **Route**: `/apps/map-studio`.
- **Lazy loading**: the MapLibre GL engine and the editor (about 590 KB gzip) download only on map routes.
- **Layer properties** (`components/layer-panel/`), one tab each:
  - *Filter*;
  - *Style*: single, category, color ramp or size ramp;
  - templated *Pop-ups*;
  - *Labels*;
  - *Fields*: alias, format, order;
  - *Expressions*: computed fields;
  - *Source*: the layer name, its type, a link to the asset details page, and *Editable in Field* (`fieldEditable`, off by default). The switch works only for hosted datasets that are not imported, and only narrows: the server still decides who may write.
- **Panels and menu**: a menu button beside the Map Studio icon opens the portal links, theme and sign out. On a phone the layers panel and the properties panel are bottom sheets of the same height, opened from two buttons at the bottom centre (`MapDock`) and closed with X. Only one panel is open at a time; on a wide screen the layers panel (left) and properties panel (right) may stay open together.
- **Catalogue tab** (left sidebar): lists the assets the user can see that a map can draw (vector datasets, hosted rasters, external services and tile services), with a search box and a type filter. Everything on a map comes from here; Map Studio has no import of its own. Add data first from *Catalogue → Create asset*.
- **Attribute table**: opens from a layer and docks below the map.
- **Layer sources**: hosted datasets (GeoJSON or tiles), [hosted rasters](raster.md) (COG), WMS/WFS/WMTS through the [OGC proxy](ogc-qgis.md), external tiles, and inline GeoJSON.
- **Rendering**: `lib/mapSync.ts` (`syncLayersToMap`) draws a normalized layer list (`lib/mapProject.ts`). App Builder's linked Map widget uses the same functions, so a linked map looks identical.
- **Edit panel** (`components/edit-panel/`, right bar):
  - create features from templates, one per style category;
  - draw on the map and fill in an attribute form built from the dataset schema (alias, required, choice list, range, defaults);
  - click a feature to change its attributes or geometry, or to delete it.

  Hosted datasets are saved per feature through the versioned sync API. Policies apply, and other people's changes are not overwritten. Imported datasets and tables have no edit tools.
- **Saving**: the map configuration (layers, basemap, view) is stored in the asset's `config`, together with the app version. Opening a map restores its view.
- **Deploy to Field** (save menu): creates a [field deployment](sync-field.md#field-deployments) of the saved map. Unsaved changes have to be saved first, because Field opens the saved map.

## Decisions

- **Per-feature saves through sync,** not a whole-layer replace, so concurrent editors and Field users do not overwrite each other.

## Limits

- Tables (datasets without geometry) cannot be layers.
- No map editing from App Builder.

## Code

- `apps/web/src/pages/MapStudioRoute.tsx`, `apps/web/src/app/`, `apps/web/src/components/layer-panel/`, `apps/web/src/components/edit-panel/`, `apps/web/src/components/MapToolbox.tsx`, `apps/web/src/components/DeployFieldDialog.tsx`
- `apps/web/src/lib/mapSync.ts`, `apps/web/src/lib/mapProject.ts`, `apps/web/src/lib/layerView.ts`
