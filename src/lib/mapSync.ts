import * as maplibregl from 'maplibre-gl';
import { LayerItem } from '../types/map';

const GEOMETRY_SUFFIXES = ['fill', 'stroke', 'circle', 'line', 'label', 'raster'] as const;

export function sourceId(layerId: string): string {
  return 'source-' + layerId;
}

export function styledLayerId(layerId: string, suffix: string): string {
  return layerId + '-' + suffix;
}

/**
 * Add/update a single layer's MapLibre source(s) and styled layers using the
 * current layer state. Layers that no longer exist are removed.
 */
export function syncLayersToMap(map: maplibregl.Map, layers: LayerItem[]): void {
  layers.forEach((layer) => {
    try {
      const srcId = sourceId(layer.id);
      const visibility: 'visible' | 'none' = layer.visible ? 'visible' : 'none';
      const srcLayer = layer.sourceType === 'vector' ? layer.sourceLayer : undefined;

      // 0. Raster (WMS / WMTS) layers
      if (layer.itemType === 'raster' && layer.ogc?.tiles?.length) {
        if (!map.getSource(srcId)) {
          map.addSource(srcId, {
            type: 'raster',
            tiles: layer.ogc.tiles,
            tileSize: layer.ogc.tileSize ?? 256,
            ...(typeof layer.ogc.minZoom === 'number' ? { minzoom: layer.ogc.minZoom } : {}),
            ...(typeof layer.ogc.maxZoom === 'number' ? { maxzoom: layer.ogc.maxZoom } : {})
          } as any);
        }
        syncPaintLayer(
          map,
          styledLayerId(layer.id, 'raster'),
          layer.id,
          srcId,
          undefined,
          'raster',
          visibility,
          { 'raster-opacity': layer.opacity, 'raster-fade-duration': 0 }
        );
        return;
      }

      // 1. Source management
      if (layer.sourceType === 'vector' && layer.tileUrl) {
        if (!map.getSource(srcId)) {
          map.addSource(srcId, {
            type: 'vector',
            tiles: [
              (layer.tileUrl as string).startsWith('/')
                ? window.location.origin + (layer.tileUrl as string)
                : (layer.tileUrl as string)
            ],
            tileSize: 512
          } as any);
        }
      } else if (!map.getSource(srcId)) {
        map.addSource(srcId, {
          type: 'geojson',
          data: layer.data as GeoJSON.FeatureCollection
        });
      } else if (layer.data) {
        (map.getSource(srcId) as maplibregl.GeoJSONSource).setData(layer.data);
      }

      // 2. Render Polygons (fill + stroke)
      if (layer.geometryType === 'Polygon' || layer.geometryType === 'MultiPolygon') {
        syncPaintLayer(map, styledLayerId(layer.id, 'fill'), layer.id, srcId, srcLayer, 'fill', visibility, {
          'fill-color': layer.style.fillColor || '#0ea5e9',
          'fill-opacity': layer.opacity * (layer.style.fillOpacity ?? 0.4)
        });

        syncPaintLayer(map, styledLayerId(layer.id, 'stroke'), layer.id, srcId, srcLayer, 'line', visibility, {
          'line-color': layer.style.strokeColor || '#0284c7',
          'line-width': layer.style.strokeWidth || 2,
          'line-opacity': layer.opacity
        });
      }

      // 3. Render Lines
      if (layer.geometryType === 'LineString' || layer.geometryType === 'MultiLineString') {
        syncPaintLayer(
          map,
          styledLayerId(layer.id, 'line'),
          layer.id,
          srcId,
          srcLayer,
          'line',
          visibility,
          {
            'line-color': layer.style.strokeColor || '#6366f1',
            'line-width': layer.style.strokeWidth || 3,
            'line-opacity': layer.opacity
          },
          { 'line-join': 'round', 'line-cap': 'round' }
        );
      }

      // 4. Render Points
      if (layer.geometryType === 'Point' || layer.geometryType === 'MultiPoint') {
        syncPaintLayer(
          map,
          styledLayerId(layer.id, 'circle'),
          layer.id,
          srcId,
          srcLayer,
          'circle',
          visibility,
          {
            'circle-radius': layer.style.circleRadius || 8,
            'circle-color': layer.style.circleColor || '#ec4899',
            'circle-opacity': layer.opacity * (layer.style.fillOpacity ?? 0.9),
            'circle-stroke-width': layer.style.circleStrokeWidth || 1.5,
            'circle-stroke-color': layer.style.circleStrokeColor || '#ffffff'
          }
        );
      }

      // 5. Labels
      if (layer.style.showLabels && layer.style.labelField) {
        syncSymbolLayer(map, styledLayerId(layer.id, 'label'), layer.id, srcId, srcLayer, visibility, layer.style.labelField);
      }
    } catch (err) {
      console.warn('Layer render notice for ' + layer.id, err);
    }
  });

  // Remove deleted layers
  try {
    const currentLayerIds = new Set(layers.map((l) => l.id));
    const styleLayers = map.getStyle()?.layers || [];
    styleLayers.forEach((l) => {
      const match = l.id.match(/^(.+)-(fill|stroke|circle|line|label|raster)$/);
      if (match && !currentLayerIds.has(match[1])) {
        if (map.getLayer(l.id)) map.removeLayer(l.id);
      }
    });
  } catch {}
}

export function removeLayerFromMap(map: maplibregl.Map | null, layerId: string): void {
  if (!map) return;
  GEOMETRY_SUFFIXES.forEach((suffix) => {
    const id = styledLayerId(layerId, suffix);
    if (map.getLayer(id)) map.removeLayer(id);
  });
  const srcId = sourceId(layerId);
  if (map.getSource(srcId)) map.removeSource(srcId);
}

type Paint = Record<string, unknown>;
type Layout = Record<string, unknown>;

function syncPaintLayer(
  map: maplibregl.Map,
  layerId: string,
  baseId: string,
  srcId: string,
  srcLayer: string | undefined,
  type: 'fill' | 'line' | 'circle' | 'raster',
  visibility: 'visible' | 'none',
  paint: Paint,
  layout: Layout = {}
): void {
  if (!map.getLayer(layerId)) {
    map.addLayer({
      id: layerId,
      type,
      source: srcId,
      ...(srcLayer ? { 'source-layer': srcLayer } : {}),
      paint,
      layout: { visibility, ...layout }
    } as maplibregl.AddLayerObject);
  } else {
    map.setLayoutProperty(layerId, 'visibility', visibility);
    Object.entries(paint).forEach(([prop, value]) => {
      map.setPaintProperty(layerId, prop as never, value as never);
    });
    Object.entries(layout).forEach(([prop, value]) => {
      map.setLayoutProperty(layerId, prop as never, value as never);
    });
  }
}

function syncSymbolLayer(
  map: maplibregl.Map,
  layerId: string,
  baseId: string,
  srcId: string,
  srcLayer: string | undefined,
  visibility: 'visible' | 'none',
  labelField: string
): void {
  if (!map.getLayer(layerId)) {
    map.addLayer({
      id: layerId,
      type: 'symbol',
      source: srcId,
      ...(srcLayer ? { 'source-layer': srcLayer } : {}),
      layout: {
        visibility,
        'text-field': ['get', labelField],
        'text-size': 12,
        'text-offset': [0, 1.2],
        'text-anchor': 'top'
      },
      paint: {
        'text-color': '#0f172a',
        'text-halo-color': '#ffffff',
        'text-halo-width': 1.5
      }
    });
  } else {
    map.setLayoutProperty(layerId, 'visibility', visibility);
    map.setLayoutProperty(layerId, 'text-field', ['get', labelField]);
  }
}
