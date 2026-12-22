// A deployed map in the field: the layers as styled in Map Studio, GPS, and
// adding and editing features on the layers the map allows.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Crosshair,
  Layers,
  LocateFixed,
  Navigation,
  PenLine,
  Plus,
  Satellite,
  Trash2,
  Undo2
} from 'lucide-react'
import type { StyleSpecification } from 'maplibre-gl'
import { maplibregl, transformRequest } from '../../lib/maplibre'
import { queryableLayerIds, resetLayerOrder, styleReady, syncLayersToMap } from '../../lib/mapSync'
import { describeGeometry } from '../../lib/geometryEdit'
import { getGeoJsonBounds } from '../../services/gisUtils'
import { buildRenderData, layerPopup } from '../../lib/layerView'
import { BASEMAPS } from '../../services/basemaps'
import type { CachedFeature, DatasetMeta, DeploymentMeta } from '../../field/db'
import { basemapOf } from '../../field/deployments'
import { syncAll } from '../../field/sync'
import type { LayerItem } from '../../types/map'
import { alertDialog } from '../../components/dialogs'
import { tx } from '../../i18n'
import { FeatureForm, draftOf, type Draft } from './FeatureForm'
import { FeatureSheet, PickSheet, type Hit } from './FeatureSheet'
import { LayersSheet } from './LayersSheet'
import { formDataset, useFieldLayers } from './useFieldLayers'
import { useReshape, type Step } from './useReshape'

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
  | { kind: 'add' }
  | { kind: 'pick'; hits: Hit[] }
  | { kind: 'feature'; hit: Hit }
  // With its own copy of the dataset: a sync may take the layer away while someone is typing.
  | {
      kind: 'form'
      layerId: string
      draft: Draft
      dataset: DatasetMeta
      rows: CachedFeature[]
      /** The shape as it will be saved; `draft` keeps the one the form opened with. */
      shape: Step | null
    }

const geometryKind = (l: LayerItem) =>
  /Polygon/i.test(l.geometryType) ? 'polygon' : /Line/i.test(l.geometryType) ? 'line' : 'point'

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
  onChanged,
  onMessage
}: {
  deployment: DeploymentMeta
  onChanged: () => void
  onMessage: (text: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const { layers: base, datasetOf, state, canEdit, unsent, reload } = useFieldLayers(d)
  const [visibility, setVisibility] = useState(() => readVisibility(d.id))
  const [gps, setGps] = useState<GeolocationPosition | null>(null)
  const [follow, setFollow] = useState(false)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  /** Layer that new features go to, once chosen. */
  const [target, setTarget] = useState<string | null>(null)
  const [vertices, setVertices] = useState<[number, number][] | null>(null)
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
  // Once chosen it never moves to another layer by itself: a shape would end up in the wrong dataset.
  const targetLayer = target
    ? editable.find((l) => l.id === target)
    : editable.length === 1
      ? editable[0]
      : undefined
  const drawn = layers.find((l) => l.id === target) ?? targetLayer
  const geomKind = drawn ? geometryKind(drawn) : 'point'

  // ---- map
  const basemap = basemapOf(d.config.basemapId)
  const stored = d.basemapStyle?.id === basemap.id ? d.basemapStyle.style : undefined
  const noBasemap = !stored && typeof basemap.styleSpec === 'string' && !navigator.onLine
  const draw = useRef<() => void>(() => {})
  const view = useRef(d.config)
  useEffect(() => {
    if (!container.current) return
    const { center, zoom, pitch, bearing } = view.current
    const map = new maplibregl.Map({
      container: container.current,
      style: stored ?? (noBasemap ? PLAIN : basemap.styleSpec),
      transformRequest,
      center: center ?? [106.8, -6.2],
      zoom: zoom ?? 10,
      pitch: pitch ?? 0,
      bearing: bearing ?? 0,
      attributionControl: { compact: true }
    })
    mapRef.current = map
    // Not `load`: offline, tiles that never arrive must not hold back the data.
    map.on('style.load', () => {
      resetLayerOrder(map)
      draw.current()
    })
    map.on('error', () => {}) // missing tiles are normal offline
    map.on('click', (e) => onTap.current(e))
    return () => {
      mapRef.current = null
      map.remove()
    }
    // A refreshed copy of the same basemap must not rebuild the map under the officer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.id, basemap.id])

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
  const formShape = sheet?.kind === 'form' ? sheet.shape : null
  const draftData = useMemo<GeoJSON.FeatureCollection>(() => {
    if (formShape)
      return {
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: formShape.geometry }]
      }
    const v = vertices ?? []
    const features: GeoJSON.Feature[] = v.map((c) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: c }
    }))
    if (v.length > 1)
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: geomKind === 'polygon' ? [...v, v[0]] : v }
      })
    return { type: 'FeatureCollection', features }
  }, [formShape, vertices, geomKind])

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
  const reshape = useReshape(mapRef, show)
  const reshaping = !!reshape.step
  useEffect(() => {
    if (!reshaping) show('field-draft', draftData)
  }, [show, draftData, reshaping])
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
      // While a shape or a form is open a tap must not replace it.
      if (!map || vertices || sheet?.kind === 'form') return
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

  // ---- adding
  const position = (where: 'gps' | 'center'): [number, number] | null => {
    if (where === 'gps') {
      if (gps) return [gps.coords.longitude, gps.coords.latitude]
      void alertDialog(tx('Lokasi GPS belum tersedia.', 'GPS location not available yet.'))
      return null
    }
    const c = mapRef.current!.getCenter()
    return [c.lng, c.lat]
  }
  const openForm = (layer: LayerItem | undefined, draft: Draft) => {
    const ds = layer && datasetOf(layer.id)
    if (layer && ds)
      setSheet({
        kind: 'form',
        layerId: layer.id,
        draft,
        dataset: formDataset(ds.meta, layer, canEdit(layer)),
        rows: ds.rows,
        shape: draft.geometry && { geometry: draft.geometry }
      })
  }
  const startPoint = (where: 'gps' | 'center') => {
    const c = position(where)
    if (!c) return
    const props: Record<string, unknown> = {}
    if (where === 'gps' && gps) props._gps_accuracy_m = Math.round(gps.coords.accuracy * 10) / 10
    openForm(targetLayer, { id: null, geometry: { type: 'Point', coordinates: c }, props })
  }
  const addVertex = (where: 'gps' | 'center') => {
    const c = position(where)
    if (c) setVertices((v) => [...(v ?? []), c])
  }
  const finishShape = () => {
    const v = vertices ?? []
    if (geomKind === 'line' && v.length < 2)
      return void alertDialog(tx('Garis butuh minimal 2 titik.', 'A line needs at least 2 points.'))
    if (geomKind === 'polygon' && v.length < 3)
      return void alertDialog(
        tx('Poligon butuh minimal 3 titik.', 'A polygon needs at least 3 points.')
      )
    setVertices(null)
    openForm(targetLayer, {
      id: null,
      geometry:
        geomKind === 'polygon'
          ? { type: 'Polygon', coordinates: [[...v, v[0]]] }
          : { type: 'LineString', coordinates: v },
      props: {}
    })
  }
  // ---- the shape of the feature in the form
  const startReshape = () => {
    const map = mapRef.current
    if (!map || !formShape) return
    setFollow(false) // the map must stay where the officer puts it
    const g = formShape.geometry
    const box = getGeoJsonBounds({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: g }]
    })
    if (g.type === 'Point')
      map.easeTo({ center: g.coordinates as [number, number], zoom: Math.max(map.getZoom(), 17) })
    else if (box)
      map.fitBounds(box, {
        // Clear of the buttons at the bottom.
        padding: { top: 70, right: 50, bottom: 200, left: 50 },
        maxZoom: 20,
        duration: 500
      })
    reshape.start(formShape)
  }
  const placePoint = (where: 'gps' | 'center') => {
    const c = position(where)
    if (c)
      reshape.place(c, where === 'gps' && gps ? Math.round(gps.coords.accuracy * 10) / 10 : null)
  }
  const finishReshape = () => {
    const { step } = reshape
    if (step) setSheet((s) => (s?.kind === 'form' ? { ...s, shape: step } : s))
    reshape.stop()
  }
  const choose = (layerId: string) => {
    setTarget(layerId)
    setVertices(null)
    setSheet(null)
    if (!layers.find((l) => l.id === layerId)?.visible) toggle(layerId, true)
  }

  // ---- after saving
  const saved = useCallback(
    async (layerId: string, id: string | null) => {
      setSheet(null)
      await reload()
      if (id) setJustSaved({ layerId, id })
      onChanged()
      void syncAll()
    },
    [reload, onChanged]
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

  const hitLayer = hit ? layers.find((l) => l.id === hit.layerId) : undefined

  return (
    <div className="field-collect">
      <div className="field-map" ref={container} />
      {((targetLayer && !sheet) || reshape.selected) && (
        <div className="field-crosshair">
          <Crosshair size={26} strokeWidth={1.5} />
        </div>
      )}
      <div className="field-chip right">
        <Satellite size={14} strokeWidth={1.75} />
        {gps ? `±${Math.round(gps.coords.accuracy)} m` : tx('Mencari GPS…', 'Finding GPS…')}
        <button
          className={`field-btn small icon ${follow ? '' : 'ghost'}`}
          onClick={() => setFollow((f) => !f)}
          title={tx('Ikuti posisi', 'Follow position')}
        >
          <Navigation size={14} strokeWidth={1.75} />
        </button>
      </div>
      <button
        className="field-chip left field-chip-btn"
        disabled={sheet?.kind === 'form'}
        onClick={() => setSheet(sheet?.kind === 'layers' ? null : { kind: 'layers' })}
        title={tx('Layer dan legenda', 'Layers and legend')}
      >
        <Layers size={14} strokeWidth={1.75} /> <span>{d.title}</span>
      </button>
      {(d.status === 'unavailable' || noBasemap) && (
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

      {(editable.length > 0 || vertices) && !sheet && (
        <div className="field-actions">
          {vertices && !targetLayer ? (
            <>
              <span className="field-map-lost">
                {tx(
                  'Layer “{t}” tidak bisa diedit lagi, jadi gambar ini tidak bisa disimpan.',
                  'Layer “{t}” is no longer editable, so this shape cannot be saved.',
                  { t: drawn?.name ?? '' }
                )}
              </span>
              <button className="field-btn ghost" onClick={() => setVertices(null)}>
                {tx('Batal', 'Cancel')}
              </button>
            </>
          ) : !targetLayer ? (
            <button className="field-btn" onClick={() => setSheet({ kind: 'add' })}>
              <Plus size={16} strokeWidth={1.75} /> {tx('Tambah fitur', 'Add feature')}
            </button>
          ) : (
            <>
              {editable.length > 1 && !vertices && (
                <button
                  className="field-btn ghost field-target"
                  onClick={() => setSheet({ kind: 'add' })}
                >
                  {targetLayer.name}
                </button>
              )}
              {geomKind === 'point' ? (
                <>
                  <button className="field-btn" onClick={() => startPoint('gps')}>
                    <LocateFixed size={16} strokeWidth={1.75} /> {tx('Titik GPS', 'GPS point')}
                  </button>
                  <button className="field-btn ghost" onClick={() => startPoint('center')}>
                    <Plus size={16} strokeWidth={1.75} /> {tx('Titik di tengah', 'Point at center')}
                  </button>
                </>
              ) : vertices ? (
                <>
                  <button className="field-btn ghost" onClick={() => addVertex('center')}>
                    <Plus size={16} strokeWidth={1.75} /> Vertex
                  </button>
                  <button className="field-btn ghost" onClick={() => addVertex('gps')}>
                    <LocateFixed size={16} strokeWidth={1.75} /> {tx('Vertex GPS', 'GPS vertex')}
                  </button>
                  <button className="field-btn" onClick={finishShape}>
                    {tx('Selesai', 'Finish')} ({vertices.length})
                  </button>
                  <button className="field-btn ghost" onClick={() => setVertices(null)}>
                    {tx('Batal', 'Cancel')}
                  </button>
                </>
              ) : (
                <button
                  className="field-btn"
                  onClick={() => {
                    setTarget(targetLayer.id)
                    setVertices([])
                  }}
                >
                  <PenLine size={16} strokeWidth={1.75} />{' '}
                  {geomKind === 'polygon'
                    ? tx('Gambar poligon', 'Draw polygon')
                    : tx('Gambar garis', 'Draw line')}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {reshape.step && (
        <div className="field-actions">
          <span className="field-map-hint">
            <strong>{describeGeometry(reshape.step.geometry)?.value}</strong>{' '}
            {reshape.step.geometry.type === 'Point'
              ? tx(
                  'Geser titiknya, atau geser peta lalu pilih “Ke tengah”.',
                  'Drag the point, or move the map and choose “To center”.'
                )
              : reshape.selected
                ? tx(
                    'Geser titik biru, atau pindahkan dengan tombol.',
                    'Drag the blue point, or move it with the buttons.'
                  )
                : tx(
                    'Geser titik untuk memindahkan, titik putih untuk menambah.',
                    'Drag a point to move it, a white point to add one.'
                  )}
          </span>
          {reshape.selected && (
            <>
              <button className="field-btn ghost" onClick={() => placePoint('center')}>
                <Crosshair size={16} strokeWidth={1.75} /> {tx('Ke tengah', 'To center')}
              </button>
              <button className="field-btn ghost" onClick={() => placePoint('gps')}>
                <LocateFixed size={16} strokeWidth={1.75} /> {tx('Ke posisi GPS', 'To GPS')}
              </button>
            </>
          )}
          {reshape.canRemove && (
            <button className="field-btn ghost" onClick={reshape.remove}>
              <Trash2 size={16} strokeWidth={1.75} /> {tx('Hapus titik', 'Remove point')}
            </button>
          )}
          {reshape.canUndo && (
            <button className="field-btn ghost" onClick={reshape.undo}>
              <Undo2 size={16} strokeWidth={1.75} /> {tx('Urungkan', 'Undo')}
            </button>
          )}
          <button className="field-btn ghost" onClick={reshape.stop}>
            {tx('Batal', 'Cancel')}
          </button>
          <button className="field-btn" onClick={finishReshape}>
            {tx('Selesai', 'Finish')}
          </button>
        </div>
      )}

      {sheet?.kind === 'layers' && (
        <LayersSheet
          layers={layers}
          state={state}
          canEdit={canEdit}
          onToggle={toggle}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'add' && (
        <div className="field-sheet">
          <div className="field-sheet-head">
            <strong>{tx('Tambah ke layer', 'Add to layer')}</strong>
            <button className="field-btn ghost small" onClick={() => setSheet(null)}>
              {tx('Tutup', 'Close')}
            </button>
          </div>
          <div className="field-form field-picks">
            {editable.map((l) => (
              <button key={l.id} className="field-related-row" onClick={() => choose(l.id)}>
                {l.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {sheet?.kind === 'pick' && (
        <PickSheet
          hits={sheet.hits}
          layers={layers}
          onPick={(h) => setSheet({ kind: 'feature', hit: h })}
          onClose={() => setSheet(null)}
        />
      )}
      {current && hitLayer && (
        <FeatureSheet
          hit={current}
          layer={hitLayer}
          dataset={datasetOf(hitLayer.id)?.meta}
          canEdit={!!current.featureId && canEdit(hitLayer)}
          onEdit={() => edit(current)}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'form' && (
        <FeatureForm
          key={sheet.draft.id ?? 'new'}
          dataset={sheet.dataset}
          features={sheet.rows}
          draft={sheet.draft}
          shape={sheet.shape}
          hidden={reshaping}
          onReshape={startReshape}
          onClose={() => setSheet(null)}
          onSaved={(id) => void saved(sheet.layerId, id)}
        />
      )}
    </div>
  )
}
