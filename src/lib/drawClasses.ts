import MapboxDraw from '@mapbox/mapbox-gl-draw';

/**
 * Re-point mapbox-gl-draw's DOM classes at MapLibre's equivalents so the draw
 * control renders/styling and canvas click handling work under maplibre-gl.
 * Must be called once before creating any MapboxDraw instance.
 */
export function repointDrawClasses(): void {
  const drawClasses = (MapboxDraw.constants as any).classes as Record<string, string>;
  drawClasses.CANVAS = 'maplibregl-canvas';
  drawClasses.CONTROL_BASE = 'maplibregl-ctrl';
  drawClasses.CONTROL_PREFIX = 'maplibregl-ctrl-';
  drawClasses.CONTROL_GROUP = 'maplibregl-ctrl-group';
  drawClasses.ATTRIBUTION = 'maplibregl-ctrl-attrib';
}

/**
 * Mapbox GL JS written its draw theme with legacy style expressions where
 * literal arrays (e.g. line dash patterns) are used directly inside `case`
 * expressions. MapLibre requires these to be wrapped as `["literal", [...]]`.
 * Rewrites every numeric-led array nested in a paint value into that form so
 * the draw control renders without expression errors under maplibre-gl.
 */
function wrapLiteralArrays(node: unknown): unknown {
  if (Array.isArray(node)) {
    if (node.length > 0 && typeof node[0] !== 'string') {
      return ['literal', node];
    }
    return node.map(wrapLiteralArrays);
  }
  return node;
}

/**
 * MapLibre does not support feature/data expressions (e.g. `["get", ...]`)
 * in the `line-dasharray` paint property. MapboxDraw's default theme declares
 * a dash pattern driven by the feature's `active` state, which maplibre rejects.
 * This forces the draw lines layers to use a fixed, feature-constant dash so
 * the control renders without style errors.
 */
function forceConstantDash(layer: { id?: string; paint?: Record<string, unknown> }) {
  if (!layer.paint) return layer;
  if (String(layer.id).startsWith('gl-draw-lines')) {
    layer.paint['line-dasharray'] = [1.5, 1];
  }
  return layer;
}

export function getDrawStyles(): unknown[] {
  const theme = (MapboxDraw as any).lib.theme as Array<{ id?: string; paint?: Record<string, unknown> }>;
  return theme.map((layer) => {
    if (!layer.paint) return forceConstantDash(layer);
    const paint: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(layer.paint)) {
      paint[key] = wrapLiteralArrays(value);
    }
    return forceConstantDash({ ...layer, paint });
  });
}
