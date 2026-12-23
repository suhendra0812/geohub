// A deployed map in the field: the layers as styled in Map Studio, GPS, and
// adding and editing features on the layers the map allows.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import type { StyleSpecification } from 'maplibre-gl'
import { maplibregl, transformRequest } from '../../lib/maplibre'
import { queryableLayerIds, resetLayerOrder, styleReady, syncLayersToMap } from '../../lib/mapSync'
import { emptyGeometry, ownTargets, type Handle } from '../../lib/geometryEdit'
import { Snapper } from '../../lib/snapping'
import { getGeoJsonBounds } from '../../services/gisUtils'
import { buildRenderData, layerPopup } from '../../lib/layerView'
import { BASEMAPS } from '../../services/basemaps'
import type { CachedFeature, DatasetMeta, DeploymentMeta } from '../../field/db'
import { BASEMAP_SCHEME, readBasemap, type BasemapAreas } from '../../field/basemap'
import { basemapOf } from '../../field/deployments'
import { dropForm, savedForms, type Draft, type SavedForm } from '../../field/forms'
import { syncAll } from '../../field/sync'
import type { LayerItem } from '../../types/map'
import { alertDialog, confirmDialog } from '../../components/dialogs'
import { tx } from '../../i18n'
import { BasemapSheet } from './BasemapSheet'
import { FeatureForm, draftOf } from './FeatureForm'
import { FeatureSheet, PickSheet, type Hit } from './FeatureSheet'
import { LayersSheet, LegendSheet } from './LayersSheet'
import { MapControls } from './MapControls'
import { FieldSheet } from './FieldSheet'
import { LayerSymbol } from '../../components/LayerLegend'
import type { SyncState } from '../../field/sync'
import { formDataset, useFieldLayers } from './useFieldLayers'
import { fmtTime } from './MapsTab'
import { useReshape } from './useReshape'
import { FormPlace } from './useSavedForm'

maplibregl.addProtocol(BASEMAP_SCHEME, readBasemap)

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
const UNSENT = '#f59e0b'
const PLAIN = BASEMAPS.find((b) => b.id === 'offline-grid')!.styleSpec as StyleSpecification

/** Layers of Field itself, bottom to top; always above the map's layers. */
const OVERLAYS: maplibregl.LayerSpecification[] = [
  {
    id: 'field-unsent-line',
    type: 'line',
    source: 'field-unsent',
    filter: ['!=', ['geometry-type'], 'Point'],
    paint: { 'line-color': UNSENT, 'line-width': 3, 'line-dasharray': [2, 1] }
  },
  {
    id: 'field-unsent-pt',
    type: 'circle',
    source: 'field-unsent',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 13,
      'circle-opacity': 0,
      'circle-stroke-color': UNSENT,
      'circle-stroke-width': 3
    }
  },
  {
    id: 'field-draft-fill',
    type: 'fill',
    source: 'field-draft',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': UNSENT, 'fill-opacity': 0.18 }
  },
  {
    id: 'field-draft-line',
    type: 'line',
    source: 'field-draft',
    paint: { 'line-color': UNSENT, 'line-width': 3, 'line-dasharray': [2, 1] }
  },
  {
    id: 'field-draft-pt',
    type: 'circle',
    source: 'field-draft',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['match', ['get', 'role'], 'picked', 10, 'point', 8, 'mid', 5, 5],
      'circle-color': ['match', ['get', 'role'], 'picked', '#2563eb', 'mid', '#fff', UNSENT],
      'circle-stroke-color': ['match', ['get', 'role'], 'mid', UNSENT, '#fff'],
      'circle-stroke-width': 2
    }
  },
  {
    id: 'field-gps-acc',
    type: 'circle',
    source: 'field-gps',
    paint: { 'circle-radius': ['get', 'px'], 'circle-color': '#3b82f6', 'circle-opacity': 0.12 }
  },
  {
    id: 'field-gps-dot',
    type: 'circle',
    source: 'field-gps',
    paint: {
      'circle-radius': 7,
      'circle-color': '#2563eb',
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 2
    }
  }
]

type Sheet =
  | { kind: 'layers' }
  | { kind: 'legend' }
  | { kind: 'basemap' }
  | { kind: 'add' }
  | { kind: 'pick'; hits: Hit[] }
  // `open`: the unsaved form of a related record to continue with.
  | { kind: 'feature'; hit: Hit; open?: SavedForm }
  // With its own copy of the dataset: a sync may take the layer away while someone is typing.
  | {
      kind: 'form'
      n: number
      layerId: string
      draft: Draft
      resumed?: SavedForm
      dataset: DatasetMeta
      rows: CachedFeature[]
    }

/** Part of the map covered by a panel, in pixels from each edge. */
type Cover = { top: number; right: number; bottom: number; left: number }
const UNCOVERED: Cover = { top: 0, right: 0, bottom: 0, left: 0 }

const geometryKind = (l: LayerItem) =>
  /Polygon/i.test(l.geometryType) ? 'polygon' : /Line/i.test(l.geometryType) ? 'line' : 'point'

const middleOf = (geometry: GeoJSON.Geometry): [number, number] | null => {
  const box = getGeoJsonBounds({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry }]
  })
  return box && [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
}

const visibilityKey = (id: string) => `geohub_field_layers_${id}`
const readVisibility = (id: string): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(visibilityKey(id)) ?? '{}')
  } catch {
    return {}
  }
}

export function FieldMap({
  deployment: d,
  areas,
  online,
  sync,
  issues,
  hand,
  snapping,
  onChanged,
  onMessage
}: {
  deployment: DeploymentMeta
  /** The basemap on this device. */
  areas: BasemapAreas
  online: boolean
  sync: SyncState | null
  /** Edits that need the officer's attention. */
  issues: number
  /** The side of the map buttons. */
  hand: 'left' | 'right'
  /** Placed and dragged points snap to the features of the map. */
  snapping: boolean
  onChanged: () => void
  onMessage: (text: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const snapper = useRef<Snapper | null>(null)
  const { layers: base, loaded, datasetOf, state, canEdit, unsent, reload } = useFieldLayers(d)
  const [visibility, setVisibility] = useState(() => readVisibility(d.id))
  const [gps, setGps] = useState<GeolocationPosition | null>(null)
  const [follow, setFollow] = useState(false)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [bearing, setBearing] = useState(d.config.bearing ?? 0)
  const [cover, setCover] = useState<Cover>(UNCOVERED)
  const [justSaved, setJustSaved] = useState<{ layerId: string; id: string } | null>(null)

  const layers = useMemo(
    () => base.map((l) => ({ ...l, visible: visibility[l.id] ?? l.visible })),
    [base, visibility]
  )
  const toggle = (layerId: string, visible: boolean) => {
    const next = { ...visibility, [layerId]: visible }
    setVisibility(next)
    localStorage.setItem(visibilityKey(d.id), JSON.stringify(next))
  }
  const editable = layers.filter(canEdit)

  // ---- map
  const basemap = basemapOf(d.config.basemapId)
  const stored = d.basemapStyle?.id === basemap.id ? d.basemapStyle.style : undefined
  // A basemap that stands in for the map's own is used only without a connection.
  const area =
    areas.ready && (areas.ready.basemapId === basemap.id || !online) ? areas.ready : undefined
  const noBasemap = !area && !stored && typeof basemap.styleSpec === 'string' && !online
  const style = area?.style ?? stored ?? (noBasemap ? PLAIN : basemap.styleSpec)
  const styleKey = area?.id ?? (noBasemap ? 'plain' : 'own')
  const drawnStyle = useRef(styleKey)
  const draw = useRef<() => void>(() => {})
  const view = useRef(d.config)
  useEffect(() => {
    if (!container.current) return
    const { center, zoom, pitch, bearing } = view.current
    const map = new maplibregl.Map({
      container: container.current,
      style,
      transformRequest,
      center: center ?? [106.8, -6.2],
      zoom: zoom ?? 10,
      pitch: pitch ?? 0,
      bearing: bearing ?? 0,
      attributionControl: false
    })
    mapRef.current = map
    drawnStyle.current = styleKey
    snapper.current = new Snapper(map)
    // On the side away from the buttons (see the styles for the left hand).
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 90 }), 'bottom-left')
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left')
    map.on('rotate', () => setBearing(map.getBearing()))
    map.on('dragstart', () => setFollow(false))
    // Not `load`: offline, tiles that never arrive must not hold back the data.
    map.on('style.load', () => {
      resetLayerOrder(map)
      draw.current()
    })
    map.on('error', () => {}) // missing tiles are normal offline
    map.on('click', (e) => onTap.current(e))
    return () => {
      mapRef.current = null
      snapper.current = null
      map.remove()
    }
    // A refreshed copy of the same basemap must not rebuild the map under the officer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.id, basemap.id])
  // The connection came or went, or an area was downloaded or removed.
  useEffect(() => {
    if (!mapRef.current || drawnStyle.current === styleKey) return
    drawnStyle.current = styleKey
    mapRef.current.setStyle(style, { diff: false }) // `style.load` draws the layers again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleKey])

  const hit = sheet?.kind === 'feature' ? sheet.hit : null
  // Data may have changed since the tap: find the feature again by its id.
  const hitRows = hit ? datasetOf(hit.layerId)?.rows : undefined
  const current =
    hit?.featureId && hitRows
      ? { ...hit, fid: hitRows.findIndex((r) => r.id === hit.featureId) }
      : hit
  const lit = current?.layerId
  const litFid = current?.fid ?? -1
  const gpsData = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!gps) return EMPTY
    const { longitude, latitude, accuracy } = gps.coords
    const mPerPx =
      (40075016.686 * Math.abs(Math.cos((latitude * Math.PI) / 180))) /
      Math.pow(2, (mapRef.current?.getZoom() ?? 15) + 9)
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { px: Math.min(accuracy / mPerPx, 300) },
          geometry: { type: 'Point', coordinates: [longitude, latitude] }
        }
      ]
    }
  }, [gps])
  // Field's own sources change often (GPS), so they are updated without touching the map's layers.
  const overlay = useRef<Record<string, GeoJSON.FeatureCollection>>({})
  const show = useCallback((id: string, fc: GeoJSON.FeatureCollection) => {
    overlay.current[id] = fc
    const src = mapRef.current?.getSource(id) as maplibregl.GeoJSONSource | undefined
    src?.setData(fc)
  }, [])
  useEffect(
    () => show('field-unsent', { type: 'FeatureCollection', features: unsent }),
    [show, unsent]
  )
  const editing = useMemo(() => {
    if (sheet?.kind !== 'form' || !sheet.draft.id) return null
    const fid = datasetOf(sheet.layerId)?.rows.findIndex((r) => r.id === sheet.draft.id) ?? -1
    return { layerId: sheet.layerId, fid }
  }, [sheet, datasetOf])
  const snap = useCallback(
    (p: { x: number; y: number }, g: GeoJSON.Geometry, moving: Handle | null) =>
      (snapping &&
        snapper.current?.snap(layers, p, { skip: editing, extra: ownTargets(g, moving) })?.at) ||
      null,
    [snapping, layers, editing]
  )
  const endSnap = useCallback(() => snapper.current?.clearLive(), [])
  const shape = useReshape(mapRef, show, snap, endSnap)
  // The pin snaps too: show to what, while the map moves under it.
  const drawn = shape.step?.geometry
  const picked = shape.step?.picked ?? null
  const pinned = shape.canAdd || shape.canMove
  useEffect(() => {
    if (!drawn) return snapper.current?.reset()
    snapper.current?.mark([drawn])
    const map = mapRef.current
    if (!map || !pinned || follow) return endSnap()
    const look = () => void snap(map.project(map.getCenter()), drawn, picked)
    look()
    map.on('move', look)
    return () => {
      map.off('move', look)
      endSnap()
    }
  }, [drawn, picked, pinned, follow, snap, endSnap])
  useEffect(() => show('field-gps', gpsData), [show, gpsData])

  useEffect(() => {
    draw.current = () => {
      const map = mapRef.current
      if (!map || !styleReady(map)) return
      syncLayersToMap(map, layers, lit ? { layerId: lit, fid: litFid } : null)
      for (const id of ['field-unsent', 'field-draft', 'field-gps'])
        if (!map.getSource(id))
          map.addSource(id, { type: 'geojson', data: overlay.current[id] ?? EMPTY })
      for (const layer of OVERLAYS)
        if (map.getLayer(layer.id)) map.moveLayer(layer.id)
        else map.addLayer(layer)
    }
    draw.current()
  }, [layers, lit, litFid])

  // ---- tapping a feature
  const onTap = useRef<(e: maplibregl.MapMouseEvent) => void>(() => {})
  useEffect(() => {
    onTap.current = (e) => {
      const map = mapRef.current
      if (!map || sheet?.kind === 'basemap') return
      if (sheet?.kind === 'form') {
        // The spot that was tapped comes under the pin; the form stays.
        if (shape.live && !shape.grabbed.current) {
          setFollow(false)
          map.easeTo({ center: e.lngLat, duration: 300 })
        }
        return
      }
      const ids = queryableLayerIds(
        map,
        layers.filter((l) => l.visible && (layerPopup(l).enabled || canEdit(l))).map((l) => l.id)
      )
      if (!ids.length) return
      const found = map.queryRenderedFeatures(
        [
          [e.point.x - 10, e.point.y - 10],
          [e.point.x + 10, e.point.y + 10]
        ],
        { layers: ids }
      )
      const hits = new Map<string, Hit>()
      for (const f of found) {
        const layerId = f.layer.id.replace(/-(fill|stroke|circle|line|label|hl)$/, '')
        const fid = Number(f.properties?.__fid)
        if (!Number.isInteger(fid)) continue
        hits.set(`${layerId}:${fid}`, {
          layerId,
          fid,
          featureId: datasetOf(layerId)?.rows[fid]?.id,
          coordinates: [e.lngLat.lng, e.lngLat.lat]
        })
      }
      const list = [...hits.values()]
      setSheet(
        list.length > 1
          ? { kind: 'pick', hits: list }
          : list.length
            ? { kind: 'feature', hit: list[0] }
            : null
      )
    }
  })

  /** Goes to a feature and opens its panel; false when it is not there. */
  const showFeature = (layer: LayerItem, id: string, open?: SavedForm): boolean => {
    const map = mapRef.current
    const rows = datasetOf(layer.id)?.rows ?? []
    const fid = rows.findIndex((r) => r.id === id)
    const at = fid >= 0 && middleOf(rows[fid].feature.geometry)
    if (!map || !at) return false
    if (!layer.visible) toggle(layer.id, true)
    map.jumpTo({ center: at, zoom: Math.max(map.getZoom(), 17) })
    const hit = { layerId: layer.id, fid, featureId: id, coordinates: at }
    setSheet({ kind: 'feature', hit, open })
    return true
  }

  // ---- opened for one feature (`?feature=<dataset>:<id>`, from the list of unsent changes)
  const [params, setParams] = useSearchParams()
  const wanted = params.get('feature')
  useEffect(() => {
    const map = mapRef.current
    if (!wanted || !map) return
    const [assetId, id] = wanted.split(':')
    const layer = layers.find((l) => l.assetId === assetId && datasetOf(l.id))
    if (!layer) return // its rows are still being read
    setParams({}, { replace: true })
    showFeature(layer, id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, layers])

  // ---- opened to choose the offline basemap (`?view=basemap`, from the list of maps)
  const wantsBasemap = params.get('view') === 'basemap'
  useEffect(() => {
    if (!wantsBasemap) return
    setParams({}, { replace: true })
    setSheet({ kind: 'basemap' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsBasemap])
  const dataBox = useMemo(
    () =>
      sheet?.kind === 'basemap'
        ? getGeoJsonBounds({
            type: 'FeatureCollection',
            features: base.flatMap((l) => l.data?.features ?? [])
          })
        : null,
    [sheet, base]
  )

  // ---- GPS
  useEffect(() => {
    if (!('geolocation' in navigator)) return
    const watch = navigator.geolocation.watchPosition(setGps, () => setGps(null), {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 20000
    })
    return () => navigator.geolocation.clearWatch(watch)
  }, [])
  useEffect(() => {
    if (follow && gps)
      mapRef.current?.easeTo({
        center: [gps.coords.longitude, gps.coords.latitude],
        duration: 300
      })
  }, [gps, follow])

  const locate = () => {
    const map = mapRef.current
    if (!map) return
    if (!gps)
      return void alertDialog(tx('Lokasi GPS belum tersedia.', 'GPS location not available yet.'))
    if (follow && !shape.live) return setFollow(false)
    setFollow(true)
    map.easeTo({
      center: [gps.coords.longitude, gps.coords.latitude],
      zoom: Math.max(map.getZoom(), 16),
      duration: 600
    })
  }

  // ---- the form and its shape
  const forms = useRef(0)
  const openForm = (layer: LayerItem | undefined, draft: Draft, resumed?: SavedForm) => {
    const ds = layer && datasetOf(layer.id)
    if (!layer || !ds) return
    if (!layer.visible) toggle(layer.id, true)
    shape.begin(
      draft.geometry ?? emptyGeometry(geometryKind(layer)),
      !draft.geometry || !!resumed?.step,
      resumed?.step
    )
    setSheet({
      kind: 'form',
      n: ++forms.current,
      layerId: layer.id,
      draft,
      resumed,
      dataset: formDataset(ds.meta, layer, canEdit(layer)),
      rows: ds.rows
    })
  }
  const add = () => {
    if (editable.length === 1) openForm(editable[0], { id: null, geometry: null, props: {} })
    else setSheet({ kind: 'add' })
  }
  const closeForm = () => {
    shape.end()
    setSheet(null)
  }
  // ---- forms that were not saved, for example because the phone closed the app
  const [unsaved, setForms] = useState<SavedForm[]>([])
  const idle = !sheet
  const loadForms = useCallback(
    () =>
      savedForms(d.id)
        .then(setForms)
        .catch(() => {}),
    [d.id]
  )
  useEffect(() => {
    if (idle) void loadForms()
  }, [idle, loadForms])
  const waiting = idle && layers.some((l) => datasetOf(l.id)) ? unsaved[0] : undefined
  const resume = (f: SavedForm) => {
    const layer = layers.find((l) => l.id === f.layerId && datasetOf(l.id))
    if (layer && !f.relation) return openForm(layer, f.draft, f)
    if (!layer || !showFeature(layer, f.relation!.parentId, f))
      onMessage(
        tx(
          'Layer atau fitur untuk isian ini tidak ada lagi di peta.',
          'The layer or feature of this form is no longer on the map.'
        )
      )
  }
  const discard = async (f: SavedForm) => {
    const ok = await confirmDialog({
      title: tx('Buang isian ini?', 'Discard this form?'),
      message: tx('Yang Anda isi belum disimpan.', 'What you entered is not saved.'),
      confirmLabel: tx('Buang', 'Discard'),
      danger: true
    })
    if (!ok) return
    await dropForm(f.key)
    await loadForms()
  }

  /** Where the pin is; the GPS fix itself while the map follows it. */
  const place = (how: 'add' | 'move') => {
    const map = mapRef.current
    if (!map) return
    if (follow && gps) {
      const { longitude, latitude, accuracy } = gps.coords
      return shape[how]([longitude, latitude], Math.round(accuracy * 10) / 10)
    }
    const c = map.getCenter()
    const at = drawn && snap(map.project(c), drawn, picked)
    shape[how](at ?? [c.lng, c.lat], null)
  }
  const startShape = () => {
    const map = mapRef.current
    const g = shape.step?.geometry
    if (!map || !g) return
    setFollow(false) // the map must stay where the officer puts it
    shape.goLive()
    const box = getGeoJsonBounds({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: g }]
    })
    if (g.type === 'Point')
      map.easeTo({ center: g.coordinates as [number, number], zoom: Math.max(map.getZoom(), 17) })
    else if (box) map.fitBounds(box, { padding: 40, maxZoom: 20, duration: 500 })
  }

  // The pin is in the middle of what a panel leaves free, and so is the map's centre.
  const measure = useCallback((box: DOMRect) => {
    const map = container.current?.getBoundingClientRect()
    if (!map) return
    const next =
      box.width > map.width * 0.7
        ? { ...UNCOVERED, bottom: Math.min(map.bottom - box.top, map.height * 0.7) }
        : box.left - map.left < map.right - box.right
          ? { ...UNCOVERED, left: box.right - map.left }
          : { ...UNCOVERED, right: map.right - box.left }
    setCover((c) => (JSON.stringify(c) === JSON.stringify(next) ? c : next))
  }, [])
  const covered = sheet && ['form', 'feature', 'basemap'].includes(sheet.kind)
  const inset = covered ? cover : UNCOVERED
  useEffect(() => {
    const map = mapRef.current
    const { width = 0, height = 0 } = container.current?.getBoundingClientRect() ?? {}
    if (!map || !width) return
    // Moves the centre, not the picture.
    const center = map.unproject([
      (width + inset.left - inset.right) / 2,
      (height + inset.top - inset.bottom) / 2
    ])
    map.jumpTo({ center, padding: inset })
    // The feature must not end up behind its own panel.
    const at =
      sheet?.kind === 'feature'
        ? sheet.hit.coordinates
        : sheet?.kind === 'form' && sheet.draft.geometry && inset !== UNCOVERED
          ? middleOf(sheet.draft.geometry)
          : null
    if (!at) return
    const p = map.project(at)
    if (p.y > height - inset.bottom - 30 || p.x < inset.left + 30 || p.x > width - inset.right - 30)
      map.easeTo({ center: at, duration: 300 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inset])

  // ---- after saving
  const saved = useCallback(
    async (layerId: string, id: string | null) => {
      shape.end()
      setSheet(null)
      await reload()
      if (id) setJustSaved({ layerId, id })
      onChanged()
      void syncAll()
    },
    [reload, onChanged, shape]
  )
  useEffect(() => {
    if (!justSaved) return
    setJustSaved(null)
    const layer = layers.find((l) => l.id === justSaved.layerId)
    const index = datasetOf(justSaved.layerId)?.rows.findIndex((r) => r.id === justSaved.id) ?? -1
    if (layer && index >= 0 && !buildRenderData(layer).features.some((f) => f.id === index))
      onMessage(
        tx(
          'Tersimpan, tetapi tidak tampil karena filter atau gaya layer “{t}”.',
          'Saved, but hidden by the filter or style of layer “{t}”.',
          { t: layer.name }
        )
      )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [justSaved])

  const edit = (h: Hit) => {
    const row = datasetOf(h.layerId)?.rows.find((r) => r.id === h.featureId)
    if (row)
      openForm(
        layers.find((l) => l.id === h.layerId),
        draftOf(row)
      )
  }

  /** A new feature with the same attributes, to be placed somewhere else. */
  const copy = (h: Hit) => {
    const row = datasetOf(h.layerId)?.rows.find((r) => r.id === h.featureId)
    if (!row) return
    const props = Object.fromEntries(
      Object.entries(row.feature.properties ?? {}).filter(([k]) => !k.startsWith('_'))
    )
    openForm(
      layers.find((l) => l.id === h.layerId),
      { id: null, geometry: null, props }
    )
  }

  const formPlace = useMemo(
    () =>
      sheet?.kind === 'form'
        ? { deploymentId: d.id, layerId: sheet.layerId }
        : sheet?.kind === 'feature'
          ? { deploymentId: d.id, layerId: sheet.hit.layerId, open: sheet.open }
          : null,
    [d.id, sheet]
  )
  const hitLayer = hit ? layers.find((l) => l.id === hit.layerId) : undefined
  const close = () => setSheet(null)
  const form = sheet?.kind === 'form'
  const accuracy = gps && Math.round(gps.coords.accuracy)

  return (
    <div
      className={`field-collect hand-${hand}${form ? ' capturing' : ''}${sheet ? ' with-sheet' : ''}`}
      style={{ '--covered': `${inset.bottom}px` } as React.CSSProperties}
    >
      <div className="field-map" ref={container} />
      {shape.live && (
        <div
          className="field-pin"
          aria-hidden
          style={{
            left: `calc((100% + ${inset.left - inset.right}px) / 2)`,
            top: `calc((100% - ${inset.bottom}px) / 2)`
          }}
        />
      )}

      {!form && (
        <header className="field-top">
          <Link
            to="/field"
            className="field-round small"
            title={tx('Kembali ke daftar', 'Back to the list')}
            aria-label={tx('Kembali ke daftar', 'Back to the list')}
          >
            <ArrowLeft size={20} strokeWidth={1.75} />
          </Link>
          <div className="field-top-title">
            <strong>{d.title}</strong>
            <span>
              <i className={`field-dot ${online ? 'on' : 'off'}`} /> {online ? 'Online' : 'Offline'}
              {!!sync?.pending && ` · ${sync.pending} ${tx('belum terkirim', 'not sent')}`}
            </span>
          </div>
          <button
            type="button"
            className="field-round small"
            disabled={!online || sync?.running}
            onClick={() => void syncAll()}
            title={tx('Sinkronkan', 'Sync')}
            aria-label={tx('Sinkronkan', 'Sync')}
          >
            <RefreshCw size={18} strokeWidth={1.75} className={sync?.running ? 'spin' : ''} />
          </button>
          {issues > 0 && (
            <Link
              to="/field?view=issues"
              className="field-round small"
              title={tx('Masalah sinkron', 'Sync issues')}
              aria-label={tx('Masalah sinkron', 'Sync issues')}
            >
              <AlertTriangle size={18} strokeWidth={1.75} />
              <b className="field-count">{issues}</b>
            </Link>
          )}
        </header>
      )}
      <div className="field-under-top">
        {(gps || form) && (
          <span
            className={`field-gps ${accuracy === null ? '' : accuracy <= 5 ? 'good' : accuracy <= 15 ? 'fair' : 'poor'}`}
          >
            {accuracy === null
              ? tx('Mencari GPS…', 'Finding GPS…')
              : tx('Akurasi GPS ±{n} m', 'GPS accuracy ±{n} m', { n: accuracy })}
          </span>
        )}
        {!form && (d.status === 'unavailable' || noBasemap) && (
          <div className="field-map-note">
            {d.status === 'unavailable'
              ? tx(
                  'Peta ini tidak tersedia lagi untuk Anda. Data di perangkat hanya bisa dilihat.',
                  'This map is no longer available to you. The data on this device is read-only.'
                )
              : tx(
                  'Basemap belum tersimpan di perangkat ini.',
                  'The basemap is not on this device yet.'
                )}
          </div>
        )}
        {waiting && (
          <div className="field-resume">
            <span>
              <strong>{tx('Isian belum disimpan', 'Unsaved form')}</strong>
              <small>
                {waiting.title} · {fmtTime(waiting.at)}
                {unsaved.length > 1 &&
                  ` · ${tx('{n} lainnya', '{n} more', { n: unsaved.length - 1 })}`}
              </small>
            </span>
            <button className="field-btn ghost" onClick={() => void discard(waiting)}>
              {tx('Buang', 'Discard')}
            </button>
            <button className="field-btn" onClick={() => resume(waiting)}>
              {tx('Lanjutkan', 'Continue')}
            </button>
          </div>
        )}
      </div>

      {(!sheet || form) && (
        <MapControls
          bearing={bearing}
          follow={follow}
          hasFix={!!gps}
          capturing={form}
          onNorth={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0 })}
          onZoom={(by) => mapRef.current?.zoomTo(mapRef.current.getZoom() + by)}
          onLegend={() => setSheet({ kind: 'legend' })}
          onLayers={() => setSheet({ kind: 'layers' })}
          onLocate={locate}
          onAdd={editable.length ? add : undefined}
        />
      )}

      {sheet?.kind === 'layers' && (
        <LayersSheet
          layers={layers}
          state={state}
          canEdit={canEdit}
          onToggle={toggle}
          onClose={close}
        />
      )}
      {sheet?.kind === 'basemap' && mapRef.current && (
        <BasemapSheet
          map={mapRef.current}
          deploymentId={d.id}
          basemap={basemap}
          areas={areas}
          data={dataBox}
          ready={loaded && inset !== UNCOVERED}
          inset={inset}
          online={online}
          onCover={measure}
          onChanged={onChanged}
          onMessage={onMessage}
          onClose={close}
        />
      )}
      {sheet?.kind === 'legend' && <LegendSheet layers={layers} onClose={close} />}
      {sheet?.kind === 'add' && (
        <FieldSheet
          title={<strong>{tx('Tambah ke layer', 'Add to layer')}</strong>}
          onClose={close}
        >
          <div className="field-picks">
            {editable.map((l) => (
              <button
                key={l.id}
                className="field-pick"
                onClick={() => openForm(l, { id: null, geometry: null, props: {} })}
              >
                <LayerSymbol layer={l} />
                <span className="grow">{l.name}</span>
              </button>
            ))}
          </div>
        </FieldSheet>
      )}
      {sheet?.kind === 'pick' && (
        <PickSheet
          hits={sheet.hits}
          layers={layers}
          onPick={(h) => setSheet({ kind: 'feature', hit: h })}
          onClose={close}
        />
      )}
      <FormPlace.Provider value={formPlace}>
        {current && hitLayer && (
          <FeatureSheet
            hit={current}
            layer={hitLayer}
            dataset={datasetOf(hitLayer.id)?.meta}
            canEdit={!!current.featureId && canEdit(hitLayer)}
            onEdit={() => edit(current)}
            onCopy={() => copy(current)}
            onCover={measure}
            onClose={close}
          />
        )}
        {sheet?.kind === 'form' && (
          <FeatureForm
            key={sheet.n}
            dataset={sheet.dataset}
            features={sheet.rows}
            draft={sheet.draft}
            resumed={sheet.resumed}
            shape={shape}
            onPlace={place}
            onStartShape={startShape}
            onCover={measure}
            onClose={closeForm}
            onSaved={(id) => void saved(sheet.layerId, id)}
          />
        )}
      </FormPlace.Provider>
    </div>
  )
}
