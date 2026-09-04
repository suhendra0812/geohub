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
