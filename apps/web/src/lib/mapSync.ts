import * as maplibregl from 'maplibre-gl'
import { LayerItem } from '../types/map'
import { buildRenderData, colorExpression, layerLabels, sizeExpression } from './layerView'
import { cogSourceUrl, isCogLayer, registerCogProtocol } from './cog'
import { cogRenderUrl, rasterPaint } from './rasterStyle'

/** Sub-layers per map layer, bottom to top. */
const GEOMETRY_SUFFIXES = ['raster', 'fill', 'stroke', 'line', 'circle', 'hl', 'label'] as const
const SUFFIX_RE = /^(.+)-(fill|stroke|circle|line|label|raster|hl)$/

export function sourceId(layerId: string): string {
  return 'source-' + layerId
}

export function styledLayerId(layerId: string, suffix: string): string {
  return layerId + '-' + suffix
}

/** Map layer ids that can be clicked for pop-ups. */
export function queryableLayerIds(map: maplibregl.Map, layerIds: string[]): string[] {
  const out: string[] = []
  layerIds.forEach((id) => {
    ;['fill', 'line', 'circle', 'stroke'].forEach((s) => {
      const lid = styledLayerId(id, s)
      if (map.getLayer(lid)) out.push(lid)
    })
  })
  return out
}

const HL_COLOR = '#06b6d4'

/**
 * Add/update every layer's MapLibre source(s) and styled layers from the
 * current layer state (filter, calculated fields, symbology, labels).
 * Layers that no longer exist are removed and stacking follows list order
 * (first layer = top).
 */
export function syncLayersToMap(
  map: maplibregl.Map,
  layers: LayerItem[],
  highlight?: { layerId: string; fid: number } | null
): void {
  layers.forEach((layer) => {
    try {
      const srcId = sourceId(layer.id)
      const visibility: 'visible' | 'none' = layer.visible ? 'visible' : 'none'
      const srcLayer = layer.sourceType === 'vector' ? layer.sourceLayer : undefined

      // Hosted raster (Cloud Optimized GeoTIFF)
      if (isCogLayer(layer)) {
        registerCogProtocol()
        const cogUrl = cogSourceUrl(cogRenderUrl(layer))
        const rasterId = styledLayerId(layer.id, 'raster')
        // A different color ramp or range is a different source URL: rebuild the source.
        if (
          map.getSource(srcId) &&
          (map.getSource(srcId) as unknown as { url?: string }).url !== cogUrl
        ) {
          if (map.getLayer(rasterId)) map.removeLayer(rasterId)
          map.removeSource(srcId)
        }
        if (!map.getSource(srcId)) {
          map.addSource(srcId, { type: 'raster', url: cogUrl, tileSize: 256 } as any)
        }
        syncPaintLayer(
          map,
          rasterId,
          srcId,
          undefined,
          'raster',
          visibility,
          rasterPaint(layer) as Paint
        )
        return
      }

      // 0. Raster (WMS / WMTS / XYZ / TMS) layers
      if (layer.itemType === 'raster' && layer.ogc?.tiles?.length) {
        if (!map.getSource(srcId)) {
          map.addSource(srcId, {
            type: 'raster',
            tiles: layer.ogc.tiles,
            tileSize: layer.ogc.tileSize ?? 256,
            ...(layer.ogc.scheme === 'tms' ? { scheme: 'tms' } : {}),
            ...(typeof layer.ogc.minZoom === 'number' ? { minzoom: layer.ogc.minZoom } : {}),
            ...(typeof layer.ogc.maxZoom === 'number' ? { maxzoom: layer.ogc.maxZoom } : {})
          } as any)
        }
        syncPaintLayer(
          map,
          styledLayerId(layer.id, 'raster'),
          srcId,
          undefined,
          'raster',
          visibility,
          {
            'raster-opacity': layer.opacity,
            'raster-fade-duration': 0
          }
        )
        return
      }

      // 1. Source management. GeoJSON layers get the prepared view
      //    (filtered, calculated fields, label text, class values).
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
          } as any)
        }
      } else {
        const data = layer.data
          ? buildRenderData(layer)
          : { type: 'FeatureCollection' as const, features: [] }
        const src = map.getSource(srcId) as maplibregl.GeoJSONSource | undefined
        if (!src) {
          map.addSource(srcId, { type: 'geojson', data })
          lastData.set(srcId, data)
        } else if (lastData.get(srcId) !== data) {
          src.setData(data)
          lastData.set(srcId, data)
        }
      }

      const s = layer.style
      const isPoly = layer.geometryType === 'Polygon' || layer.geometryType === 'MultiPolygon'
      const isLine = layer.geometryType === 'LineString' || layer.geometryType === 'MultiLineString'
      const isPoint = layer.geometryType === 'Point' || layer.geometryType === 'MultiPoint'

      // 2. Polygons (fill + outline)
      if (isPoly) {
        syncPaintLayer(map, styledLayerId(layer.id, 'fill'), srcId, srcLayer, 'fill', visibility, {
          'fill-color': colorExpression(layer, s.fillColor || '#0ea5e9'),
          'fill-opacity': layer.opacity * (s.fillOpacity ?? 0.4)
        })
        syncPaintLayer(
          map,
          styledLayerId(layer.id, 'stroke'),
          srcId,
          srcLayer,
          'line',
          visibility,
          {
            'line-color': s.strokeColor || '#0284c7',
            'line-width': s.strokeWidth ?? 2,
            'line-opacity': layer.opacity
          }
        )
      }

      // 3. Lines
      if (isLine) {
        syncPaintLayer(
          map,
          styledLayerId(layer.id, 'line'),
          srcId,
          srcLayer,
          'line',
          visibility,
          {
            'line-color': colorExpression(layer, s.strokeColor || '#6366f1'),
            'line-width': sizeExpression(layer, s.strokeWidth || 3),
            'line-opacity': layer.opacity
          },
          { 'line-join': 'round', 'line-cap': 'round' }
        )
      }

      // 4. Points
      if (isPoint) {
        syncPaintLayer(
          map,
          styledLayerId(layer.id, 'circle'),
          srcId,
          srcLayer,
          'circle',
          visibility,
          {
            'circle-radius': sizeExpression(layer, s.circleRadius || 8),
            'circle-color': colorExpression(layer, s.circleColor || '#ec4899'),
            'circle-opacity': layer.opacity * (s.fillOpacity ?? 0.9),
            'circle-stroke-width': s.circleStrokeWidth ?? 1.5,
            'circle-stroke-color': s.circleStrokeColor || '#ffffff',
            'circle-stroke-opacity': layer.opacity
          }
        )
      }

      // 5. Selection highlight (pop-up feature)
      if (!srcLayer) {
        const fid = highlight && highlight.layerId === layer.id ? highlight.fid : -1
        const hlFilter = ['==', ['get', '__fid'], fid]
        if (isPoint) {
          syncPaintLayer(
            map,
            styledLayerId(layer.id, 'hl'),
            srcId,
            undefined,
            'circle',
            visibility,
            {
              'circle-radius': ['+', sizeExpression(layer, s.circleRadius || 8) as any, 4],
              'circle-color': 'rgba(0,0,0,0)',
              'circle-stroke-width': 3,
              'circle-stroke-color': HL_COLOR
            },
            {},
            hlFilter
          )
        } else {
          syncPaintLayer(
            map,
            styledLayerId(layer.id, 'hl'),
            srcId,
            undefined,
            'line',
            visibility,
            {
              'line-color': HL_COLOR,
              'line-width': isLine
                ? ['+', sizeExpression(layer, s.strokeWidth || 3) as any, 4]
                : 3.5,
              'line-opacity': 0.95
            },
            { 'line-join': 'round', 'line-cap': 'round' },
            hlFilter
          )
        }
      }

      // 6. Labels
      syncLabelLayer(map, layer, srcId, srcLayer, visibility)
    } catch (err) {
      console.warn('Layer render notice for ' + layer.id, err)
    }
  })

  // Remove deleted layers (and their sources)
  try {
    const currentLayerIds = new Set(layers.map((l) => l.id))
    const styleLayers = map.getStyle()?.layers || []
    const gone = new Set<string>()
    styleLayers.forEach((l) => {
      const match = l.id.match(SUFFIX_RE)
      if (
        match &&
        'source' in l &&
        l.source === sourceId(match[1]) &&
        !currentLayerIds.has(match[1])
      ) {
        if (map.getLayer(l.id)) map.removeLayer(l.id)
        gone.add(match[1])
      }
    })
    gone.forEach((id) => {
      if (map.getSource(sourceId(id))) map.removeSource(sourceId(id))
      lastData.delete(sourceId(id))
    })
  } catch {
    // style may be mid-switch (basemap change); next sync retries
  }

  orderLayers(map, layers)
}

const lastData = new Map<string, GeoJSON.FeatureCollection>()
const lastOrder = new WeakMap<maplibregl.Map, string>()

/** Forget the known stacking, e.g. after `setStyle` re-adds the same layers in list order. */
export function resetLayerOrder(map: maplibregl.Map): void {
  lastOrder.delete(map)
}

/** Keep MapLibre stacking in sync with the layer list (index 0 = top). */
function orderLayers(map: maplibregl.Map, layers: LayerItem[]): void {
  const subs = layers.map((l) =>
    GEOMETRY_SUFFIXES.map((s) => styledLayerId(l.id, s)).filter((id) => map.getLayer(id))
  )
  const sig = subs.flat().join('|')
  if (lastOrder.get(map) === sig) return
  try {
    // Walk from the top layer down: each lower layer goes right below the one above it.
    let anchor: string | undefined
    for (const ids of subs) {
      if (!ids.length) continue
      if (anchor) for (const id of ids) map.moveLayer(id, anchor)
      anchor = ids[0]
    }
    lastOrder.set(map, sig)
  } catch {
    // layers can be missing during a style switch; next sync retries
  }
}

export function removeLayerFromMap(map: maplibregl.Map | null, layerId: string): void {
  if (!map) return
  GEOMETRY_SUFFIXES.forEach((suffix) => {
    const id = styledLayerId(layerId, suffix)
    if (map.getLayer(id)) map.removeLayer(id)
  })
  const srcId = sourceId(layerId)
  if (map.getSource(srcId)) map.removeSource(srcId)
  lastData.delete(srcId)
}

type Paint = Record<string, unknown>
type Layout = Record<string, unknown>

function syncPaintLayer(
  map: maplibregl.Map,
  layerId: string,
  srcId: string,
  srcLayer: string | undefined,
  type: 'fill' | 'line' | 'circle' | 'raster',
  visibility: 'visible' | 'none',
  paint: Paint,
  layout: Layout = {},
  filter?: unknown
): void {
  if (!map.getLayer(layerId)) {
    map.addLayer({
      id: layerId,
      type,
      source: srcId,
      ...(srcLayer ? { 'source-layer': srcLayer } : {}),
      ...(filter ? { filter } : {}),
      paint,
      layout: { visibility, ...layout }
    } as maplibregl.AddLayerObject)
    return
  }
  map.setLayoutProperty(layerId, 'visibility', visibility)
  setIfChanged(map, layerId, 'paint', paint)
  setIfChanged(map, layerId, 'layout', layout)
  if (filter !== undefined && JSON.stringify(map.getFilter(layerId)) !== JSON.stringify(filter))
    map.setFilter(layerId, filter as any)
}

function setIfChanged(
  map: maplibregl.Map,
  layerId: string,
  kind: 'paint' | 'layout',
  props: Record<string, unknown>
) {
  Object.entries(props).forEach(([prop, value]) => {
    const cur =
      kind === 'paint'
        ? map.getPaintProperty(layerId, prop as never)
        : map.getLayoutProperty(layerId, prop as never)
    if (JSON.stringify(cur) === JSON.stringify(value)) return
    if (kind === 'paint') map.setPaintProperty(layerId, prop as never, value as never)
    else map.setLayoutProperty(layerId, prop as never, value as never)
  })
}

const ANCHORS: Record<string, { anchor: string; offset: [number, number] }> = {
  above: { anchor: 'bottom', offset: [0, -1.1] },
  below: { anchor: 'top', offset: [0, 1.1] },
  center: { anchor: 'center', offset: [0, 0] },
  left: { anchor: 'right', offset: [-1.1, 0] },
  right: { anchor: 'left', offset: [1.1, 0] }
}

function syncLabelLayer(
  map: maplibregl.Map,
  layer: LayerItem,
  srcId: string,
  srcLayer: string | undefined,
  visibility: 'visible' | 'none'
): void {
  const id = styledLayerId(layer.id, 'label')
  const lab = layerLabels(layer)
  if (!lab.enabled || !lab.template.trim()) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none')
    return
  }
  // Vector tiles cannot carry the rendered template: use the first {field}.
  const tileField = /\{([^{}:]+)/.exec(lab.template)?.[1]?.trim()
  const textField = srcLayer ? ['to-string', ['get', tileField ?? '']] : ['get', '__label']
  const onLine = lab.placement === 'line' && layer.geometryType.includes('Line')
  const a = ANCHORS[lab.placement] ?? ANCHORS.center
  const layout: Layout = {
    visibility,
    'text-field': textField,
    'text-size': lab.size,
    'text-font': fontStack(map, !!lab.bold),
    'symbol-placement': onLine ? 'line' : 'point',
    'text-anchor': onLine ? 'center' : a.anchor,
    'text-offset': onLine ? [0, 0] : a.offset,
    'text-allow-overlap': !!lab.allowOverlap,
    'text-ignore-placement': !!lab.allowOverlap,
    'text-max-width': 12,
    'text-justify': 'auto',
    'text-padding': 2
  }
  const paint: Paint = {
    'text-color': lab.color,
    'text-halo-color': lab.haloColor,
    'text-halo-width': lab.haloWidth,
    'text-opacity': layer.opacity
  }
  const minzoom = lab.minZoom ?? 0
  const maxzoom = lab.maxZoom ?? 24
  if (map.getLayer(id)) {
    const cur = map.getLayer(id)!
    if (cur.minzoom !== minzoom || cur.maxzoom !== maxzoom)
      map.setLayerZoomRange(id, minzoom, maxzoom)
    setIfChanged(map, id, 'layout', layout)
    setIfChanged(map, id, 'paint', paint)
    return
  }
  map.addLayer({
    id,
    type: 'symbol',
    source: srcId,
    ...(srcLayer ? { 'source-layer': srcLayer } : {}),
    minzoom,
    maxzoom,
    layout,
    paint
  } as maplibregl.AddLayerObject)
}

/** Font stack available from the current basemap's glyph server. */
function fontStack(map: maplibregl.Map, bold: boolean): string[] {
  const glyphs = String(map.getStyle()?.glyphs ?? '')
  if (glyphs.includes('openfreemap')) return [bold ? 'Noto Sans Bold' : 'Noto Sans Regular']
  return [bold ? 'Open Sans Bold' : 'Open Sans Regular']
}

/**
 * True once the style itself is parsed. Unlike map.isStyleLoaded(), this does
 * not wait for every source to finish loading, so layers added in quick
 * succession are still synced (style.load has already fired by then).
 */
export function styleReady(map: maplibregl.Map): boolean {
  return !!(map as unknown as { style?: { _loaded?: boolean } }).style?._loaded
}
