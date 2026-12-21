// Map-related widgets: Map, Legend, Layer list, Basemap gallery, Search,
// Bookmarks and Coordinates. They share the runtime map through AppData.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bookmark,
  Circle,
  Crosshair,
  Eye,
  EyeOff,
  Minus,
  Ruler,
  Search as SearchIcon,
  Square,
  X,
  ZoomIn
} from 'lucide-react'
import 'maplibre-gl/dist/maplibre-gl.css'
import { maplibregl, transformRequest } from '../../lib/maplibre'
import { BASEMAPS } from '../../services/basemaps'
import { useTheme } from '../../theme'
import {
  collectionBBox,
  featureBBox,
  featureId,
  formatNumber,
  formatValue,
  setPointer,
  useAppData,
  useDataset,
  usePointer,
  useRows,
  type Feature,
  type MapApi,
  type MapView
} from '../data'
import { useAppConfig } from '../controls'
import type { WidgetConfig } from '../types'
import { tx } from '../../i18n'
import {
  queryableLayerIds,
  removeLayerFromMap,
  resetLayerOrder,
  syncLayersToMap
} from '../../lib/mapSync'
import { baseColor } from '../../lib/layerView'
import type { LayerItem } from '../../types/map'
import { isHostedDataset, useLinkedLayers, useLinkedMap } from '../linkedMap'
import { layerSourceId } from '../layerSource'
import { LayerLegend } from '../../components/LayerLegend'
import { BP } from '../../lib/breakpoints'

export interface MapSourceCfg {
  id: string
  color: string
  label?: string
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

function styleFor(id: string | undefined, dark: boolean) {
  const key = !id || id === 'auto' ? (dark ? 'ofm-dark' : 'ofm-positron') : id
  return (BASEMAPS.find((b) => b.id === key) ?? BASEMAPS[0]).styleSpec as unknown as
    maplibregl.StyleSpecification | string
}

function haversine(a: [number, number], b: [number, number]) {
  const R = 6371008.8
  const r = Math.PI / 180
  const dLat = (b[1] - a[1]) * r
  const dLng = (b[0] - a[0]) * r
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Sources of the first Map widget in the app (Legend / Layer list read these). */
/** The app's Map widget, if any. */
export function useMapWidget(): WidgetConfig | undefined {
  const app = useAppConfig()
  return useMemo(() => Object.values(app?.widgets ?? {}).find((x) => x.type === 'map'), [app])
}

export function useMapSources(): MapSourceCfg[] {
  const m = useMapWidget()
  const linked = useLinkedMap(m?.props.mapId)
  return useMemo(() => {
    if (!m?.props.mapId) return (m?.props.sources as MapSourceCfg[]) ?? []
    const mapId = m.props.mapId as string
    return linked.layers
      .filter(isHostedDataset)
      .map((l) => ({ id: layerSourceId(mapId, l.id), color: baseColor(l), label: l.name }))
  }, [m, linked.layers])
}

/** Draws a linked Map Studio map with Map Studio's own renderer. */
function LinkedLayers({
  map,
  gen,
  layers,
  sel
}: {
  map: maplibregl.Map
  gen: number
  layers: LayerItem[]
  sel: { source: string; id: string } | null
}) {
  const highlight = useMemo(() => {
    if (!sel) return null
    const l = layers.find((x) => x.assetId === sel.source)
    const fid = l?.data?.features.findIndex((f) => featureId(f as Feature) === sel.id) ?? -1
    return l && fid >= 0 ? { layerId: l.id, fid } : null
  }, [layers, sel])

  // A basemap switch re-adds every layer bottom-up on the same map: re-stack once per style.
  const stackedFor = useRef(0)
  useEffect(() => {
    if (!gen) return
    if (stackedFor.current !== gen) {
      stackedFor.current = gen
      resetLayerOrder(map)
    }
    syncLayersToMap(map, layers, highlight)
  }, [map, gen, layers, highlight])

  const ids = useRef<string[]>([])
  ids.current = layers.map((l) => l.id)
  useEffect(
    () => () => {
      try {
        ids.current.forEach((id) => removeLayerFromMap(map, id))
      } catch {
        /* map already removed */
      }
    },
    [map]
  )
  return null
}

// ---------------------------------------------------------------- Map

function MapSource({
  map,
  gen,
  src,
  sel
}: {
  map: maplibregl.Map
  gen: number
  src: MapSourceCfg
  sel: string | null
}) {
  const { rows } = useRows(src.id)
  const { hidden } = useAppData()
  const sid = `ab-${src.id}`
  const vis = hidden[src.id] ? 'none' : 'visible'

  // Create source + layers (again after each style change).
  useEffect(() => {
    if (!gen || map.getSource(sid)) return
    const c = src.color || '#2563eb'
    map.addSource(sid, { type: 'geojson', data: EMPTY_FC })
    const poly = [
      'match',
      ['geometry-type'],
      ['Polygon', 'MultiPolygon'],
      true,
      false
    ] as unknown as maplibregl.FilterSpecification
    const line = [
      'match',
      ['geometry-type'],
      ['LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'],
      true,
      false
    ] as unknown as maplibregl.FilterSpecification
    const pt = [
      'match',
      ['geometry-type'],
      ['Point', 'MultiPoint'],
      true,
      false
    ] as unknown as maplibregl.FilterSpecification
    map.addLayer({
      id: `${sid}-fill`,
      type: 'fill',
      source: sid,
      filter: poly,
      paint: { 'fill-color': c, 'fill-opacity': 0.28 }
    })
    map.addLayer({
      id: `${sid}-line`,
      type: 'line',
      source: sid,
      filter: line,
      paint: { 'line-color': c, 'line-width': 1.8 }
    })
    map.addLayer({
      id: `${sid}-pt`,
      type: 'circle',
      source: sid,
      filter: pt,
      paint: {
        'circle-radius': 6,
        'circle-color': c,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1.5
      }
    })
    map.addLayer({
      id: `${sid}-hl-line`,
      type: 'line',
      source: sid,
      filter: ['==', ['get', '__fid'], ''],
      paint: { 'line-color': '#f59e0b', 'line-width': 3.5 }
    })
    map.addLayer({
      id: `${sid}-hl-pt`,
      type: 'circle',
      source: sid,
      filter: ['==', ['get', '__fid'], ''],
      paint: {
        'circle-radius': 10,
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': '#f59e0b',
        'circle-stroke-width': 3
      }
    })
  }, [map, gen, sid, src.color])

  // Remove on unmount.
  useEffect(
    () => () => {
      try {
        for (const s of ['fill', 'line', 'pt', 'hl-line', 'hl-pt'])
          if (map.getLayer(`${sid}-${s}`)) map.removeLayer(`${sid}-${s}`)
        if (map.getSource(sid)) map.removeSource(sid)
      } catch {
        /* map already removed */
      }
    },
    [map, sid]
  )

  useEffect(() => {
    const s = map.getSource(sid) as maplibregl.GeoJSONSource | undefined
    s?.setData({
      type: 'FeatureCollection',
      features: rows
        .filter((f) => f.geometry)
        .map((f) => ({
          ...f,
          properties: { ...(f.properties ?? {}), __fid: featureId(f), __src: src.id }
        })) as GeoJSON.Feature[]
    })
  }, [map, gen, sid, rows, src.id])

  useEffect(() => {
    if (!map.getLayer(`${sid}-fill`)) return
    for (const s of ['fill', 'line', 'pt', 'hl-line', 'hl-pt'])
      map.setLayoutProperty(`${sid}-${s}`, 'visibility', vis)
    const c = src.color || '#2563eb'
    map.setPaintProperty(`${sid}-fill`, 'fill-color', c)
    map.setPaintProperty(`${sid}-line`, 'line-color', c)
    map.setPaintProperty(`${sid}-pt`, 'circle-color', c)
    map.setFilter(`${sid}-hl-line`, ['==', ['get', '__fid'], sel ?? ''])
    map.setFilter(`${sid}-hl-pt`, [
      'all',
      ['==', ['geometry-type'], 'Point'],
      ['==', ['get', '__fid'], sel ?? '']
    ] as unknown as maplibregl.FilterSpecification)
  }, [map, gen, sid, vis, src.color, sel])

  return null
}

export function MapWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const sources: MapSourceCfg[] = p.sources ?? []
  const ctx = useAppData()
  const { theme } = useTheme()
  const el = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<maplibregl.Map | null>(null)
  const [gen, setGen] = useState(0)
  const [measure, setMeasure] = useState<[number, number][] | null>(null)
  const [picking, setPicking] = useState<string | null>(null)
  const pickRef = useRef<((v: [number, number] | null) => void) | null>(null)
  const measureRef = useRef(measure)
  measureRef.current = measure
  const fromMap = useRef(false)
  const fitted = useRef(false)
  const linked = useLinkedMap(p.mapId)
  const linkedLayers = useLinkedLayers(p.mapId)
  const linkedRef = useRef(linkedLayers)
  linkedRef.current = linkedLayers
  // A linked map brings its own basemap unless the widget or app picks one.
  const ownBasemap =
    p.basemap && p.basemap !== 'auto' ? p.basemap : p.mapId ? linked.config?.basemapId : p.basemap
  const style = styleFor(ctx.basemap ?? ownBasemap, theme === 'dark')
  const primary = p.primary !== false
  const tools = p.tools ?? {}

  useEffect(() => {
    if (!el.current) return
    const iv = p.initialView as MapView | undefined
    const m = new maplibregl.Map({
      container: el.current,
      style,
      transformRequest,
      center: iv?.center ?? [106.82, -6.2],
      zoom: iv?.zoom ?? 9,
      bearing: iv?.bearing ?? 0,
      pitch: iv?.pitch ?? 0,
      attributionControl: { compact: true },
      // On small touch screens let one-finger drags scroll the page.
      cooperativeGestures:
        !!p.cooperative ||
        (window.matchMedia('(pointer: coarse)').matches && window.innerWidth <= BP.mobile)
    })
    if (tools.zoom !== false)
      m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')
    if (tools.locate)
      m.addControl(new maplibregl.GeolocateControl({ trackUserLocation: false }), 'top-right')
    if (tools.fullscreen) m.addControl(new maplibregl.FullscreenControl(), 'top-right')
    if (tools.scale !== false)
      m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')
    m.on('style.load', () => setGen((g) => g + 1))
    const ro = new ResizeObserver(() => m.resize())
    ro.observe(el.current)
    setMap(m)
    return () => {
      ro.disconnect()
      m.remove()
      setMap(null)
      setGen(0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools.zoom, tools.locate, tools.fullscreen, tools.scale, p.cooperative])

  // Basemap / theme switch.
  const styleKey =
    typeof style === 'string'
      ? style
      : JSON.stringify(style).length + String(ctx.basemap ?? ownBasemap)
  const firstStyle = useRef(true)
  useEffect(() => {
    if (!map) return
    if (firstStyle.current) {
      firstStyle.current = false
      return
    }
    setGen(0)
    map.setStyle(style, { diff: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, styleKey])

  // Interaction: select, pick, measure, pointer, extent.
  useEffect(() => {
    if (!map) return
    const linkedIds = () =>
      queryableLayerIds(
        map,
        linkedRef.current.map((l) => l.id)
      )
    const layerIds = () =>
      p.mapId
        ? linkedIds()
        : (map.getStyle()?.layers ?? [])
            .map((l) => l.id)
            .filter((id) => id.startsWith('ab-') && /-(fill|line|pt)$/.test(id))
    // A linked layer's hit → app selection (dataset layers only; `__fid` indexes the layer's drawn features).
    const linkedSelection = (hit: maplibregl.MapGeoJSONFeature) => {
      const l = linkedRef.current.find((x) => hit.layer.id.startsWith(`${x.id}-`))
      const f = l?.assetId ? l.data?.features[Number(hit.properties.__fid)] : undefined
      return l?.assetId && f ? { source: l.assetId, id: featureId(f as Feature) } : null
    }
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const ll: [number, number] = [e.lngLat.lng, e.lngLat.lat]
      if (pickRef.current) {
        pickRef.current(ll)
        pickRef.current = null
        setPicking(null)
        return
      }
      if (measureRef.current) {
        setMeasure([...measureRef.current, ll])
        return
      }
      const hit = map.queryRenderedFeatures(e.point, { layers: layerIds() })[0]
      const next = !hit
        ? null
        : p.mapId
          ? linkedSelection(hit)
          : { source: String(hit.properties.__src), id: String(hit.properties.__fid) }
      if (next) fromMap.current = true
      ctx.select(next)
    }
    const onMove = (e: maplibregl.MapMouseEvent) => {
      setPointer([e.lngLat.lng, e.lngLat.lat])
      const ids = layerIds()
      const over =
        !measureRef.current &&
        !pickRef.current &&
        ids.length > 0 &&
        map.queryRenderedFeatures(e.point, { layers: ids }).length > 0
      map.getCanvas().style.cursor =
        pickRef.current || measureRef.current ? 'crosshair' : over ? 'pointer' : ''
    }
    const onEnd = () => {
      if (!primary) return
      const b = map.getBounds()
      ctx.setExtent([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
    }
    map.on('click', onClick)
    map.on('mousemove', onMove)
    map.on('moveend', onEnd)
    map.once('load', onEnd)
    return () => {
      map.off('click', onClick)
      map.off('mousemove', onMove)
      map.off('moveend', onEnd)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, primary, ctx.select, ctx.setExtent, p.mapId])

  // Expose the map to other widgets.
  useEffect(() => {
    if (!map || !primary) return
    const api: MapApi = {
      flyTo: (v) =>
        map.flyTo({
          center: v.center,
          zoom: v.zoom ?? map.getZoom(),
          bearing: v.bearing ?? map.getBearing(),
          pitch: v.pitch ?? map.getPitch(),
          duration: 900
        }),
      fitBounds: (b) => map.fitBounds(b, { padding: 48, maxZoom: 17, duration: 700 }),
      getView: () => {
        const c = map.getCenter()
        return {
          center: [+c.lng.toFixed(6), +c.lat.toFixed(6)],
          zoom: +map.getZoom().toFixed(2),
          bearing: +map.getBearing().toFixed(1),
          pitch: +map.getPitch().toFixed(1)
        }
      },
      pick: (hint) =>
        new Promise((resolve) => {
          pickRef.current?.(null)
          pickRef.current = resolve
          setPicking(hint)
        })
    }
    ctx.registerMap(api)
    return () => ctx.registerMap(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, primary, ctx.registerMap])

  // Fit to data once, unless the author saved an initial view.
  const first = useDataset(p.mapId ? undefined : sources[0]?.id)
  useEffect(() => {
    if (
      !map ||
      fitted.current ||
      p.initialView ||
      first.status !== 'ready' ||
      !first.features.length
    )
      return
    const b = collectionBBox(first.features)
    if (b) {
      fitted.current = true
      map.fitBounds(b, { padding: 40, maxZoom: 15, duration: 0 })
    }
  }, [map, first.status, first.features, p.initialView])

  // A linked map starts at its saved view, unless the author saved one for the widget.
  const lc = linked.config
  useEffect(() => {
    if (!map || fitted.current || p.initialView || !lc || !Array.isArray(lc.center)) return
    fitted.current = true
    map.jumpTo({ center: lc.center, zoom: lc.zoom, pitch: lc.pitch ?? 0, bearing: lc.bearing ?? 0 })
  }, [map, lc, p.initialView])

  // Zoom to a selection made elsewhere (table, list, search).
  const sel = ctx.selection
  const selDs = useDataset(sel?.source)
  useEffect(() => {
    if (!map || !sel) return
    if (fromMap.current) {
      fromMap.current = false
      return
    }
    const f = selDs.features.find((x) => featureId(x) === sel.id)
    const b = f && featureBBox(f)
    if (!b) return
    if (b[0] === b[2] && b[1] === b[3])
      map.flyTo({ center: [b[0], b[1]], zoom: Math.max(map.getZoom(), 15), duration: 700 })
    else map.fitBounds(b, { padding: 60, maxZoom: 17, duration: 700 })
  }, [map, sel, selDs.features])

  // Measurement overlay.
  useEffect(() => {
    if (!map || !gen) return
    if (!map.getSource('ab-measure')) {
      map.addSource('ab-measure', { type: 'geojson', data: EMPTY_FC })
      map.addLayer({
        id: 'ab-measure-line',
        type: 'line',
        source: 'ab-measure',
        paint: { 'line-color': '#f59e0b', 'line-width': 2.5, 'line-dasharray': [2, 1] }
      })
      map.addLayer({
        id: 'ab-measure-pt',
        type: 'circle',
        source: 'ab-measure',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 4,
          'circle-color': '#f59e0b',
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 1.5
        }
      })
    }
    const v = measure ?? []
    const feats: GeoJSON.Feature[] = v.map((c) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: c }
    }))
    if (v.length > 1)
      feats.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: v }
      })
    ;(map.getSource('ab-measure') as maplibregl.GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: feats
    })
  }, [map, gen, measure])

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (pickRef.current) {
        pickRef.current(null)
        pickRef.current = null
        setPicking(null)
      }
      setMeasure(null)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])

  const dist = (measure ?? []).reduce((s, c, i, a) => (i ? s + haversine(a[i - 1], c) : 0), 0)

  return (
    <div className="ab-map">
      <div ref={el} className="ab-map-canvas" onMouseLeave={() => setPointer(null)} />
      {map && gen > 0 && p.mapId && (
        <LinkedLayers map={map} gen={gen} layers={linkedLayers} sel={sel} />
      )}
      {map &&
        gen > 0 &&
        !p.mapId &&
        sources.map((s) => (
          <MapSource
            key={s.id}
            map={map}
            gen={gen}
            src={s}
            sel={sel && sel.source === s.id ? sel.id : null}
          />
        ))}
      {tools.measure && (
        <div className="ab-map-tools">
          <button
            className={`ab-map-btn ${measure ? 'on' : ''}`}
            title={tx('Ukur jarak', 'Measure distance')}
            onClick={() => setMeasure(measure ? null : [])}
          >
            <Ruler size={16} strokeWidth={1.75} />
          </button>
        </div>
      )}
      {measure && (
        <div className="ab-map-hint">
          <Ruler size={14} strokeWidth={1.75} />
          {measure.length < 2
            ? tx('Klik peta untuk menambah titik ukur', 'Click the map to add measure points')
            : dist >= 1000
              ? `${formatNumber(dist / 1000, 2)} km`
              : `${formatNumber(dist, 0)} m`}
          <button onClick={() => setMeasure(null)} aria-label={tx('Tutup', 'Close')}>
            <X size={14} />
          </button>
        </div>
      )}
      {picking && (
        <div className="ab-map-hint accent">
          <Crosshair size={14} strokeWidth={1.75} /> {picking}
          <button
            onClick={() => {
              pickRef.current?.(null)
              pickRef.current = null
              setPicking(null)
            }}
            aria-label={tx('Batal', 'Cancel')}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {p.mapId && linked.status === 'error' && (
        <div className="ab-map-empty">
          {tx('Peta tersimpan tidak dapat dibuka', 'The saved map cannot be opened')}
        </div>
      )}
      {!p.mapId && !sources.length && (
        <div className="ab-map-empty">
          {tx(
            'Tambahkan layer dataset di pengaturan widget',
            'Add a dataset layer in the widget settings'
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Legend & layers

function geomIcon(features: Feature[]) {
  const t = features.find((f) => f.geometry)?.geometry?.type ?? ''
  return /Polygon/.test(t) ? Square : /Line/.test(t) ? Minus : Circle
}

function SourceRow({ src, toggle }: { src: MapSourceCfg; toggle?: boolean }) {
  const ds = useDataset(src.id)
  const { rows } = useRows(src.id)
  const { hidden, toggleHidden, map } = useAppData()
  const I = geomIcon(ds.features)
  const off = hidden[src.id]
  return (
    <div className={`ab-legend-row ${off ? 'off' : ''}`}>
      <span className="ab-swatch" style={{ color: src.color }}>
        <I
          size={14}
          strokeWidth={2.25}
          fill={I === Minus ? 'none' : 'currentColor'}
          fillOpacity={0.35}
        />
      </span>
      <span className="ab-legend-name">{src.label || ds.asset?.title || 'Dataset'}</span>
      <span className="ab-legend-count">
        {ds.status === 'loading' ? '…' : formatNumber(rows.length)}
      </span>
      {toggle && (
        <>
          <button
            className="ab-mini"
            title={tx('Perbesar ke layer', 'Zoom to layer')}
            onClick={() => {
              const b = collectionBBox(rows)
              if (b) map()?.fitBounds(b)
            }}
          >
            <ZoomIn size={14} strokeWidth={1.75} />
          </button>
          <button
            className="ab-mini"
            title={off ? tx('Tampilkan', 'Show') : tx('Sembunyikan', 'Hide')}
            onClick={() => toggleHidden(src.id)}
          >
            {off ? <EyeOff size={14} strokeWidth={1.75} /> : <Eye size={14} strokeWidth={1.75} />}
          </button>
        </>
      )}
    </div>
  )
}

/** Legend / layer list of a linked map, with Map Studio's own legends. */
function LinkedLegend({ mapId, toggle }: { mapId: string; toggle?: boolean }) {
  const layers = useLinkedLayers(mapId)
  const { hidden, toggleHidden } = useAppData()
  if (!layers.length)
    return (
      <div className="ab-placeholder">
        {tx('Peta tersimpan tidak punya layer', 'The saved map has no layers')}
      </div>
    )
  return (
    <div className="ab-legend">
      {layers.map((l) => (
        <div key={l.id} className={`ab-legend-linked ${hidden[l.id] ? 'off' : ''}`}>
          <div className="ab-legend-row">
            <span className="ab-legend-name">{l.name}</span>
            {toggle && (
              <button
                className="ab-mini"
                title={hidden[l.id] ? tx('Tampilkan', 'Show') : tx('Sembunyikan', 'Hide')}
                onClick={() => toggleHidden(l.id)}
              >
                {hidden[l.id] ? (
                  <EyeOff size={14} strokeWidth={1.75} />
                ) : (
                  <Eye size={14} strokeWidth={1.75} />
                )}
              </button>
            )}
          </div>
          <LayerLegend layer={l} />
        </div>
      ))}
    </div>
  )
}

export function LegendWidget() {
  const mapId = useMapWidget()?.props.mapId
  const sources = useMapSources()
  if (mapId) return <LinkedLegend mapId={mapId} />
  if (!sources.length)
    return (
      <div className="ab-placeholder">
        {tx('Belum ada layer di widget Peta', 'The Map widget has no layers yet')}
      </div>
    )
  return (
    <div className="ab-legend">
      {sources.map((s) => (
        <SourceRow key={s.id} src={s} />
      ))}
    </div>
  )
}

export function LayersWidget() {
  const mapId = useMapWidget()?.props.mapId
  const sources = useMapSources()
  if (mapId) return <LinkedLegend mapId={mapId} toggle />
  if (!sources.length)
    return (
      <div className="ab-placeholder">
        {tx('Belum ada layer di widget Peta', 'The Map widget has no layers yet')}
      </div>
    )
  return (
    <div className="ab-legend">
      {sources.map((s) => (
        <SourceRow key={s.id} src={s} toggle />
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Basemap gallery

export function BasemapWidget({ w }: { w: WidgetConfig }) {
  const { basemap, setBasemap } = useAppData()
  const allowed: string[] = w.props.basemaps?.length
    ? w.props.basemaps
    : BASEMAPS.filter((b) => b.id !== 'offline-grid').map((b) => b.id)
  const current = basemap ?? 'auto'
  return (
    <div className="ab-basemaps">
      <button
        className={`ab-basemap ${current === 'auto' ? 'on' : ''}`}
        onClick={() => setBasemap(null)}
      >
        <span className="ab-basemap-swatch auto" />
        <span>{tx('Otomatis (tema)', 'Automatic (theme)')}</span>
      </button>
      {BASEMAPS.filter((b) => allowed.includes(b.id)).map((b) => (
        <button
          key={b.id}
          className={`ab-basemap ${current === b.id ? 'on' : ''}`}
          onClick={() => setBasemap(b.id)}
          title={b.description}
        >
          <span className="ab-basemap-swatch" style={{ background: b.previewColor }} />
          <span>{b.name.replace('OpenFreeMap ', '')}</span>
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Search

export function SearchWidget({ w }: { w: WidgetConfig }) {
  const source: string = w.props.source ?? ''
  const ds = useDataset(source)
  const { select } = useAppData()
  const [q, setQ] = useState('')
  const fields: string[] = w.props.fields?.length
    ? w.props.fields
    : ds.fields.filter((f) => f.type === 'string').map((f) => f.name)
  const labelField: string = w.props.labelField || fields[0] || ''
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (s.length < 1) return []
    const out: Feature[] = []
    for (const f of ds.features) {
      if (
        fields.some((k) =>
          String(f.properties?.[k] ?? '')
            .toLowerCase()
            .includes(s)
        )
      )
        out.push(f)
      if (out.length >= 8) break
    }
    return out
  }, [q, ds.features, fields])
  return (
    <div className="ab-search">
      <div className="ab-search-box">
        <SearchIcon size={15} strokeWidth={1.75} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={w.props.placeholder || tx('Cari fitur…', 'Search features…')}
        />
        {q && (
          <button className="ab-mini" onClick={() => setQ('')} aria-label={tx('Hapus', 'Clear')}>
            <X size={14} />
          </button>
        )}
      </div>
      {q && (
        <div className="ab-search-results">
          {hits.map((f) => (
            <button
              key={featureId(f)}
              onClick={() => {
                select({ source, id: featureId(f) })
                setQ('')
              }}
            >
              <strong>{formatValue(f.properties?.[labelField])}</strong>
              <span>
                {fields
                  .filter((k) => k !== labelField)
                  .slice(0, 2)
                  .map((k) => formatValue(f.properties?.[k]))
                  .join(' · ')}
              </span>
            </button>
          ))}
          {!hits.length && (
            <div className="ab-search-empty">{tx('Tidak ditemukan', 'No matches')}</div>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Bookmarks

export interface BookmarkItem {
  name: string
  view: MapView
}

export function BookmarksWidget({ w }: { w: WidgetConfig }) {
  const { map } = useAppData()
  const items: BookmarkItem[] = w.props.items ?? []
  if (!items.length)
    return (
      <div className="ab-placeholder">
        {tx(
          'Belum ada penanda. Tambahkan dari pengaturan widget.',
          'No bookmarks yet. Add them in the widget settings.'
        )}
      </div>
    )
  return (
    <div className={`ab-bookmarks ${w.props.layout === 'row' ? 'row' : ''}`}>
      {items.map((b, i) => (
        <button key={i} className="ab-bookmark" onClick={() => map()?.flyTo(b.view)}>
          <Bookmark size={14} strokeWidth={1.75} /> {b.name}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Coordinates

function dms(v: number, pos: string, neg: string) {
  const a = Math.abs(v)
  const d = Math.floor(a)
  const m = Math.floor((a - d) * 60)
  const s = ((a - d - m / 60) * 3600).toFixed(1)
  return `${d}°${m}′${s}″${v >= 0 ? pos : neg}`
}

export function CoordinatesWidget({ w }: { w: WidgetConfig }) {
  const p = usePointer()
  const fmt = w.props.format ?? 'dd'
  return (
    <div className="ab-coords">
      <Crosshair size={14} strokeWidth={1.75} />
      {p
        ? fmt === 'dms'
          ? `${dms(p[1], tx('U', 'N'), tx('S', 'S'))}  ${dms(p[0], tx('T', 'E'), tx('B', 'W'))}`
          : `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`
        : tx('Arahkan kursor ke peta', 'Point at the map')}
    </div>
  )
}
