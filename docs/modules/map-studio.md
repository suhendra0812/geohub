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
- **Layout**: on a wide screen the map fills the window and the panels float over it (`styles/map-layout.css`). `lib/mapInsets.ts` says how much of the map the open panels cover; it places the panels and pads the camera, so *zoom to* and the saved centre refer to the free part of the map.
- **Toolbar on the map** (`MapControls`): zoom, scale, home, compass, GPS, 3D and full screen. The scale is 1:n for a pixel of 0.28 mm, as in OGC services. On a phone it leaves out the zoom level and the scale. Home goes back to the view (centre, zoom, tilt, rotation) the map was last saved with; a map that was never saved has the default view.
- **Map tools** (`MapTools`): bookmarks, basemap, screenshot and measuring are in the top bar, beside *Deploy to Field* and *Save*. On a phone they are one button with a menu.
- **Panels and menu**: a menu button beside the Map Studio icon opens the portal links, theme and sign out. On a phone the layers panel and the properties panel are bottom sheets of the same height, opened from two buttons at the bottom centre (`MapDock`) and closed with X. Only one panel is open at a time. On a wide screen the layers panel (left) and the properties (right: the settings bar and its panel) start open, together from 1100px. Each closes with X and leaves a button in its corner of the map to open it again; without a layer there are no properties to open. The X at the top of the settings bar closes the bar and its panel; the X in the panel closes only the panel. The button in the corner opens the bar without a panel.
- **Catalogue tab** (left sidebar): lists the assets the user can see that a map can draw (vector datasets, hosted rasters, external services and tile services), with a search box and a type filter. Everything on a map comes from here; Map Studio has no import of its own. Add data first from *Catalogue → Create asset*.
- **Attribute table**: opens from a layer, at the bottom between the panels. It can be resized, or collapsed to its header.
- **Basemap**: one of `services/basemaps.ts`, or *Automatic (theme)*, saved as `basemapId: "auto"`: light or dark with the theme of whoever opens the map. New maps start with it. Field always takes the light one, because a downloaded area belongs to one basemap.
- **Layer sources**: hosted datasets (GeoJSON or tiles), [hosted rasters](raster.md) (COG), WMS/WFS/WMTS through the [OGC proxy](ogc-qgis.md), external tiles, and inline GeoJSON.
- **Rendering**: `lib/mapSync.ts` (`syncLayersToMap`) draws a normalized layer list (`lib/mapProject.ts`). App Builder's linked Map widget uses the same functions, so a linked map looks identical.
- **Edit panel** (`components/edit-panel/`, right bar):
  - create features from templates, one per style category;
  - draw on the map and fill in an attribute form built from the dataset schema (alias, required, choice list, range, defaults);
  - click a feature to change its attributes or geometry, or to delete it.

  *Snap to features* in this panel is on by default and remembered per device. See [Snapping](#snapping).

  Hosted datasets are saved per feature through the versioned sync API. Policies apply, and other people's changes are not overwritten. Imported datasets and tables have no edit tools.
- **Saving**: the map configuration (layers, basemap, view) is stored in the asset's `config`, together with the app version. Opening a map restores its view.
- **Deploy to Field** (button beside *Save*): creates a [field deployment](sync-field.md#field-deployments) of the saved map. Unsaved changes have to be saved first, because Field opens the saved map.

### Snapping

`lib/snapping.ts`, shared by the Edit panel and [Field](sync-field.md).

- A point that is drawn or dragged snaps to the features of **every visible layer**, not only the layer being edited: the nearest vertex within 12 px wins, else the nearest point on an edge.
- The map tells which features are near; the coordinates come from the layer's data, not from what is drawn. Vector tile layers have no such copy, so there the drawn shape is used.
- The feature being edited does not snap to its own old shape. In Field a line can snap to its own other points, so it can end where it began.
- Marks on the map: the outline of the target, a ring at the snap (filled for a vertex, open for an edge), and a dot on every point of the shape that is on a snap.
- The drawing library (Geoman) rounds to 7 decimals and only snaps to the shape it is editing. `Snapper.exact` puts the full coordinates back, and `useMap.ts` replaces the library's snapping, its pointer while a point is dragged, and its missing touch support.

## Decisions

- **Per-feature saves through sync,** not a whole-layer replace, so concurrent editors and Field users do not overwrite each other.

## Limits

- Tables (datasets without geometry) cannot be layers.
- No map editing from App Builder.
- The API sends coordinates with 7 decimals (about 1 cm), so a snap is not more exact than that.

## Code

- `apps/web/src/pages/MapStudioRoute.tsx`, `apps/web/src/app/`, `apps/web/src/components/layer-panel/`, `apps/web/src/components/edit-panel/`, `apps/web/src/components/MapControls.tsx`, `apps/web/src/components/MapTools.tsx`, `apps/web/src/components/DeployFieldDialog.tsx`
- `apps/web/src/lib/snapping.ts`, `apps/web/src/lib/mapSync.ts`, `apps/web/src/lib/mapProject.ts`, `apps/web/src/lib/layerView.ts`, `apps/web/src/lib/mapInsets.ts`
