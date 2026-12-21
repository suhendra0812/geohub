// GeoHub Field — offline-first data collection (installable PWA).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Pencil,
  Eye,
  X,
  GitMerge,
  Ban,
  AlertCircle,
  Library,
  AlertTriangle,
  LocateFixed,
  Plus,
  PenLine,
  Crosshair,
  Satellite,
  Navigation,
  RefreshCw,
  Hourglass,
  Map as MapIcon
} from 'lucide-react'
import { maplibregl, transformRequest } from '../../lib/maplibre'
import 'maplibre-gl/dist/maplibre-gl.css'

import { BASEMAPS, DEFAULT_BASEMAP } from '../../services/basemaps'
import { ThemeCycleButton, useTheme } from '../../theme'
import { Logo } from '../../components/ui'
import { isTable, searchAssets } from '../../services/api'
import { useAuth } from '../../auth'
import type { PortalAsset } from '../../types/portal'
import {
  db,
  type CachedFeature,
  type ConflictRecord,
  type DatasetMeta,
  type FieldField,
  type FieldRelation
} from '../../field/db'
import {
  attach,
  deleteFeature,
  discardWaiting,
  download,
  removeDownload,
  saveFeature,
  startAutoSync,
  subscribe,
  syncAll,
  type SyncState
} from '../../field/sync'
import { tx } from '../../i18n'
import { alertDialog, confirmDialog } from '../../components/dialogs'
import { useBranding } from '../../branding'

type Tab = 'datasets' | 'map' | 'issues'
type Draft = {
  id: string | null
  geometry: GeoJSON.Geometry | null
  props: Record<string, unknown>
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

function fmtTime(iso: string | null) {
  return iso
    ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : '—'
}

export function FieldPage() {
  const { user, offline } = useAuth()
  const { appName } = useBranding()
  const [tab, setTab] = useState<Tab>('datasets')
  const [sync, setSync] = useState<SyncState | null>(null)
  const [online, setOnline] = useState(navigator.onLine)
  const [downloaded, setDownloaded] = useState<DatasetMeta[]>([])
  const [available, setAvailable] = useState<PortalAsset[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [active, setActive] = useState<DatasetMeta | null>(null)
  const [issues, setIssues] = useState<ConflictRecord[]>([])
  const [msg, setMsg] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setDownloaded(await db.all<DatasetMeta>('datasets'))
    setIssues(await db.all<ConflictRecord>('conflicts'))
  }, [])

  useEffect(() => {
    startAutoSync()
    const unsub = subscribe((s) => {
      setSync(s)
      if (!s.running) void reload()
    })
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    void reload()
    return () => {
      unsub()
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [reload])

  useEffect(() => {
    if (!online) return
    searchAssets({ type: 'dataset', limit: 100, sort: 'modified' })
      .then((r) => setAvailable(r.items))
      .catch(() => {})
  }, [online])

  const doDownload = async (id: string) => {
    setBusy(id)
    setMsg(null)
    try {
      const meta = await download(id)
      setMsg(
        meta.canWrite
          ? tx('“{t}” siap dipakai offline.', '“{t}” is ready for offline use.', { t: meta.title })
          : tx('“{t}” diunduh (hanya-baca).', '“{t}” downloaded (read-only).', { t: meta.title })
      )
      await reload()
    } catch (e) {
      setMsg(tx('Gagal mengunduh: {m}', 'Download failed: {m}', { m: (e as Error).message }))
    } finally {
      setBusy(null)
    }
  }

  const doRemove = async (id: string) => {
    const pending = (await db.all<{ assetId: string }>('queue')).some((q) => q.assetId === id)
    if (
      pending &&
      !(await confirmDialog({
        title: tx('Hapus dari perangkat?', 'Remove from this device?'),
        message: tx(
          'Masih ada perubahan yang belum tersinkron. Perubahan itu akan hilang.',
          'There are unsynced changes. They will be lost.'
        ),
        confirmLabel: tx('Hapus', 'Delete'),
        danger: true
      }))
    )
      return
    await removeDownload(id)
    await reload()
  }

  const downloadedIds = useMemo(() => new Set(downloaded.map((d) => d.id)), [downloaded])

  return (
    <div className="field-root">
      <header className="field-header">
        <Link to="/" className="field-brand">
          <Logo compact />
          <span className="field-brand-name">
            {appName} <span>Field</span>
          </span>
        </Link>
        <div className="field-status">
          <span
            className={`field-dot ${online ? 'on' : 'off'}`}
            title={online ? 'Online' : 'Offline'}
          />
          <span>{online ? 'Online' : 'Offline'}</span>
          {!!sync?.pending && <span className="ui-badge warning">{sync.pending} antre</span>}
          <button
            className="field-btn small"
            disabled={!online || sync?.running}
            onClick={() => void syncAll()}
          >
            <RefreshCw size={14} strokeWidth={1.75} className={sync?.running ? 'spin' : ''} />{' '}
            {sync?.running ? tx('Sinkron…', 'Syncing…') : tx('Sinkron', 'Sync')}
          </button>
          <ThemeCycleButton className="field-btn small ghost icon" />
        </div>
      </header>

      {offline && (
        <div className="field-note">
          {tx(
            'Masuk dari cache. Login ulang saat online untuk sinkron.',
            'Signed in from cache. Sign in again when online to sync.'
          )}
        </div>
      )}
      {sync?.error && <div className="field-note err">Sinkron gagal: {sync.error}</div>}
      {msg && (
        <div className="field-note" onClick={() => setMsg(null)}>
          {msg}
        </div>
      )}

      <main className="field-main">
        {tab === 'datasets' && (
          <section className="field-list">
            <h3>{tx('Di perangkat', 'On this device')}</h3>
            {downloaded.filter((d) => !d.isTable).length === 0 && (
              <p className="muted">
                {tx(
                  'Belum ada dataset offline. Unduh dari daftar di bawah.',
                  'No offline datasets yet. Download one from the list below.'
                )}
              </p>
            )}
            {downloaded
              .filter((d) => !d.isTable)
              .map((d) => (
                <div key={d.id} className="field-card">
                  <div className="grow" onClick={() => (setActive(d), setTab('map'))}>
                    <div className="title">{d.title}</div>
                    <div className="meta">
                      {d.canWrite ? (
                        <>
                          <Pencil size={12} strokeWidth={1.75} /> {tx('bisa diedit', 'editable')}
                        </>
                      ) : (
                        <>
                          <Eye size={12} strokeWidth={1.75} /> {tx('hanya-baca', 'read-only')}
                        </>
                      )}{' '}
                      · {fmtTime(d.downloadedAt)}
                    </div>
                  </div>
                  <button className="field-btn" onClick={() => (setActive(d), setTab('map'))}>
                    {tx('Buka', 'Open')}
                  </button>
                  <button
                    className="field-btn ghost"
                    title={tx('Hapus dari perangkat', 'Remove from device')}
                    onClick={() => void doRemove(d.id)}
                  >
                    <X size={16} strokeWidth={1.75} />
                  </button>
                </div>
              ))}

            <h3>Tersedia {online ? '' : tx('(butuh koneksi)', '(needs a connection)')}</h3>
            {available
              .filter((a) => !downloadedIds.has(a.id) && !isTable(a))
              .map((a) => (
                <div key={a.id} className="field-card">
                  <div className="grow">
                    <div className="title">{a.title}</div>
                    <div className="muted small">
                      {a.owner} · {a.access}
                    </div>
                  </div>
                  <button
                    className="field-btn"
                    disabled={!online || busy === a.id}
                    onClick={() => void doDownload(a.id)}
                  >
                    {busy === a.id ? tx('Mengunduh…', 'Downloading…') : tx('Unduh', 'Download')}
                  </button>
                </div>
              ))}
            <p className="muted small">
              Masuk sebagai {user?.name} · terakhir sinkron {fmtTime(sync?.lastSync ?? null)}
            </p>
          </section>
        )}

        {tab === 'map' &&
          (active ? (
            <CollectView dataset={active} onChanged={reload} />
          ) : (
            <div className="field-empty">
              <Library size={28} strokeWidth={1.75} />
              <span>
                {tx(
                  'Pilih dataset dari tab Dataset terlebih dahulu.',
                  'Choose a dataset from the Datasets tab first.'
                )}
              </span>
            </div>
          ))}

        {tab === 'issues' && (
          <section className="field-list">
            <h3>Konflik &amp; penolakan</h3>
            {issues.length === 0 && (
              <p className="muted">{tx('Tidak ada masalah sinkronisasi.', 'No sync issues.')}</p>
            )}
            {issues.map((c) => (
              <div key={c.key} className="field-card column">
                <div className="title">
                  {c.status === 'waiting' ? (
                    <>
                      <Hourglass size={14} strokeWidth={1.75} />{' '}
                      {tx('Menunggu induk', 'Waiting for parent')}
                    </>
                  ) : c.status === 'conflict' ? (
                    <>
                      <GitMerge size={14} strokeWidth={1.75} /> {tx('Konflik', 'Conflict')}
                    </>
                  ) : c.status === 'denied' ? (
                    <>
                      <Ban size={14} strokeWidth={1.75} /> {tx('Ditolak', 'Rejected')}
                    </>
                  ) : (
                    <>
                      <AlertCircle size={14} strokeWidth={1.75} /> {tx('Galat', 'Error')}
                    </>
                  )}{' '}
                  · {c.id.slice(0, 8)}
                </div>
                <div className="muted small">
                  {c.status === 'conflict'
                    ? tx(
                        'Fitur ini diubah orang lain. Versi server dipertahankan; edit ulang bila perlu.',
                        'Someone else changed this feature. The server version was kept; edit again if needed.'
                      )
                    : (c.message ??
                      tx('Di luar baris yang boleh Anda ubah.', 'Outside the rows you may edit.'))}
                </div>
                {c.local && <pre className="field-pre">Lokal: {JSON.stringify(c.local)}</pre>}
                {c.status === 'waiting' ? (
                  <button
                    className="field-btn ghost small"
                    onClick={async () => {
                      const ok = await confirmDialog({
                        title: tx('Buang catatan ini?', 'Discard this record?'),
                        message: tx(
                          'Catatan ini belum terkirim dan akan dihapus dari perangkat.',
                          'This record has not been sent and will be removed from the device.'
                        ),
                        confirmLabel: tx('Buang', 'Discard'),
                        danger: true
                      })
                      if (ok) await discardWaiting(c).then(reload)
                    }}
                  >
                    {tx('Buang', 'Discard')}
                  </button>
                ) : (
                  <button
                    className="field-btn ghost small"
                    onClick={() => void db.del('conflicts', c.key).then(reload)}
                  >
                    {tx('Tutup', 'Close')}
                  </button>
                )}
              </div>
            ))}
          </section>
        )}
      </main>

      <nav className="field-tabs">
        <button className={tab === 'datasets' ? 'active' : ''} onClick={() => setTab('datasets')}>
          <Library size={20} strokeWidth={1.75} />
          <span>Dataset</span>
        </button>
        <button className={tab === 'map' ? 'active' : ''} onClick={() => setTab('map')}>
          <MapIcon size={20} strokeWidth={1.75} />
          <span>{tx('Peta', 'Map')}</span>
        </button>
        <button className={tab === 'issues' ? 'active' : ''} onClick={() => setTab('issues')}>
          <AlertTriangle size={20} strokeWidth={1.75} />
          <span>
            {tx('Masalah', 'Issues')}
            {issues.length ? ` (${issues.length})` : ''}
          </span>
        </button>
      </nav>
    </div>
  )
}

// ---------------------------------------------------------------- collect view

function CollectView({ dataset, onChanged }: { dataset: DatasetMeta; onChanged: () => void }) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const [features, setFeatures] = useState<CachedFeature[]>([])
  const [gps, setGps] = useState<GeolocationPosition | null>(null)
  const [follow, setFollow] = useState(false)
  const [vertices, setVertices] = useState<[number, number][] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const { theme } = useTheme()
  const basemap = (
    BASEMAPS.find((b) => b.id === (theme === 'dark' ? 'ofm-dark' : 'ofm-positron')) ??
    DEFAULT_BASEMAP
  ).styleSpec
  const geomKind = /Polygon/i.test(dataset.geometryType)
    ? 'polygon'
    : /Line/i.test(dataset.geometryType)
      ? 'line'
      : 'point'

  const load = useCallback(
    async () => setFeatures(await db.byIndex<CachedFeature>('features', 'assetId', dataset.id)),
    [dataset.id]
  )
  useEffect(() => void load(), [load])

  // Map init
  useEffect(() => {
    if (!container.current) return
    const map = new maplibregl.Map({
      container: container.current,
      style: basemap,
      transformRequest,
      center: [106.8, -6.2],
      zoom: 10,
      attributionControl: { compact: true }
    })
    mapRef.current = map
    map.on('load', () => {
      map.addSource('data', { type: 'geojson', data: EMPTY })
      map.addSource('draft', { type: 'geojson', data: EMPTY })
      map.addSource('gps', { type: 'geojson', data: EMPTY })
      map.addLayer({
        id: 'data-fill',
        type: 'fill',
        source: 'data',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#0ea5e9', 'fill-opacity': 0.3 }
      })
      map.addLayer({
        id: 'data-line',
        type: 'line',
        source: 'data',
        filter: ['!=', ['geometry-type'], 'Point'],
        paint: { 'line-color': '#0284c7', 'line-width': 2.5 }
      })
      map.addLayer({
        id: 'data-pt',
        type: 'circle',
        source: 'data',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 7,
          'circle-color': ['case', ['get', '__dirty'], '#f59e0b', '#0ea5e9'],
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 2
        }
      })
      map.addLayer({
        id: 'draft-line',
        type: 'line',
        source: 'draft',
        paint: { 'line-color': '#f59e0b', 'line-width': 3, 'line-dasharray': [2, 1] }
      })
      map.addLayer({
        id: 'draft-pt',
        type: 'circle',
        source: 'draft',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 5, 'circle-color': '#f59e0b' }
      })
      map.addLayer({
        id: 'gps-acc',
        type: 'circle',
        source: 'gps',
        paint: { 'circle-radius': ['get', 'px'], 'circle-color': '#3b82f6', 'circle-opacity': 0.12 }
      })
      map.addLayer({
        id: 'gps-dot',
        type: 'circle',
        source: 'gps',
        paint: {
          'circle-radius': 7,
          'circle-color': '#2563eb',
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 2
        }
      })
      if (dataset.extent)
        map.fitBounds(dataset.extent as maplibregl.LngLatBoundsLike, {
          padding: 40,
          maxZoom: 16,
          duration: 0
        })
      setFeatures((f) => [...f]) // trigger data render
    })
    for (const layer of ['data-pt', 'data-line', 'data-fill']) {
      map.on('click', layer, (e) => {
        const f = e.features?.[0]
        if (!f) return
        const id = String(f.properties?.__id)
        db.get<CachedFeature>('features', `${dataset.id}:${id}`).then((c) => {
          if (c)
            setDraft({
              id: c.id,
              geometry: c.feature.geometry,
              props: { ...(c.feature.properties ?? {}) }
            })
        })
      })
    }
    return () => map.remove()
  }, [dataset.id, dataset.extent, basemap])

  // Render data
  useEffect(() => {
    const src = mapRef.current?.getSource('data') as maplibregl.GeoJSONSource | undefined
    src?.setData({
      type: 'FeatureCollection',
      features: features
        .filter((f) => f.feature.geometry)
        .map((f) => ({
          ...f.feature,
          properties: { ...(f.feature.properties ?? {}), __id: f.id, __dirty: f.dirty }
        }))
    })
  }, [features])

  // GPS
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
    const map = mapRef.current
    if (!map || !gps) return
    const { longitude, latitude, accuracy } = gps.coords
    const mPerPx =
      (40075016.686 * Math.abs(Math.cos((latitude * Math.PI) / 180))) /
      Math.pow(2, map.getZoom() + 9)
    ;(map.getSource('gps') as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { px: Math.min(accuracy / mPerPx, 300) },
          geometry: { type: 'Point', coordinates: [longitude, latitude] }
        }
      ]
    })
    if (follow) map.easeTo({ center: [longitude, latitude], duration: 300 })
  }, [gps, follow])

  // Draft rendering for line/polygon vertices
  useEffect(() => {
    const src = mapRef.current?.getSource('draft') as maplibregl.GeoJSONSource | undefined
    if (!src) return
    const v = vertices ?? []
    const feats: GeoJSON.Feature[] = v.map((c) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: c }
    }))
    if (v.length > 1)
      feats.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: geomKind === 'polygon' ? [...v, v[0]] : v }
      })
    src.setData({ type: 'FeatureCollection', features: feats })
  }, [vertices, geomKind])

  const gpsCoord = (): [number, number] | null =>
    gps ? [gps.coords.longitude, gps.coords.latitude] : null
  const centerCoord = (): [number, number] => {
    const c = mapRef.current!.getCenter()
    return [c.lng, c.lat]
  }

  const startPoint = (where: 'gps' | 'center') => {
    const c = where === 'gps' ? gpsCoord() : centerCoord()
    if (!c)
      return void alertDialog(tx('Lokasi GPS belum tersedia.', 'GPS location not available yet.'))
    const props: Record<string, unknown> = {}
    if (where === 'gps' && gps) props._gps_accuracy_m = Math.round(gps.coords.accuracy * 10) / 10
    setDraft({ id: null, geometry: { type: 'Point', coordinates: c }, props })
  }

  const addVertex = (where: 'gps' | 'center') => {
    const c = where === 'gps' ? gpsCoord() : centerCoord()
    if (!c)
      return void alertDialog(tx('Lokasi GPS belum tersedia.', 'GPS location not available yet.'))
    setVertices((v) => [...(v ?? []), c])
  }

  const finishShape = () => {
    const v = vertices ?? []
    if (geomKind === 'line' && v.length < 2)
      return void alertDialog(tx('Garis butuh minimal 2 titik.', 'A line needs at least 2 points.'))
    if (geomKind === 'polygon' && v.length < 3)
      return void alertDialog(
        tx('Poligon butuh minimal 3 titik.', 'A polygon needs at least 3 points.')
      )
    const geometry: GeoJSON.Geometry =
      geomKind === 'polygon'
        ? { type: 'Polygon', coordinates: [[...v, v[0]]] }
        : { type: 'LineString', coordinates: v }
    setVertices(null)
    setDraft({ id: null, geometry, props: {} })
  }

  return (
    <div className="field-collect">
      <div className="field-map" ref={container} />
      <div className="field-crosshair">
        <Crosshair size={26} strokeWidth={1.5} />
      </div>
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
      <div className="field-chip left">
        {dataset.title} · {tx('{n} fitur', '{n} features', { n: features.length })}{' '}
        {dataset.canWrite ? '' : tx('· hanya-baca', '· read-only')}
      </div>

      {dataset.canWrite && !draft && (
        <div className="field-actions">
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
                Selesai ({vertices.length})
              </button>
              <button className="field-btn ghost" onClick={() => setVertices(null)}>
                {tx('Batal', 'Cancel')}
              </button>
            </>
          ) : (
            <button className="field-btn" onClick={() => setVertices([])}>
              <PenLine size={16} strokeWidth={1.75} /> Gambar{' '}
              {geomKind === 'polygon' ? 'poligon' : 'garis'}
            </button>
          )}
        </div>
      )}

      {draft && (
        <FeatureForm
          dataset={dataset}
          features={features}
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={async () => {
            setDraft(null)
            await load()
            onChanged()
            void syncAll()
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------- form

function inputType(f: FieldField) {
  switch (f.dataType) {
    case 'integer':
    case 'decimal':
      return 'number'
    case 'date':
      return 'date'
    case 'boolean':
      return 'checkbox'
    default:
      return 'text'
  }
}

function FeatureForm({
  dataset,
  features,
  draft,
  onClose,
  onSaved
}: {
  dataset: DatasetMeta
  features: CachedFeature[]
  draft: Draft
  onClose: () => void
  onSaved: () => void
}) {
  // New features start with the schema's default values.
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    draft.id
      ? draft.props
      : {
          ...Object.fromEntries(
            (dataset.schema ?? [])
              .filter((f) => f.defaultValue !== undefined && f.defaultValue !== null)
              .map((f) => [f.name, f.defaultValue])
          ),
          ...draft.props
        }
  )
  const [photos, setPhotos] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)

  // Schema from the dataset definition; otherwise infer from cached rows.
  const fields: FieldField[] = useMemo(() => {
    let list: FieldField[] = dataset.schema?.length
      ? dataset.schema
      : Array.from(new Set(features.flatMap((f) => Object.keys(f.feature.properties ?? {})))).map(
          (name) => ({ name })
        )
    list = list.filter((f) => !f.name.startsWith('_') && !f.relation)
    // Hidden fields (field-level policy) are not editable.
    if (dataset.fields) list = list.filter((f) => dataset.fields!.includes(f.name))
    return list
  }, [dataset, features])

  const set = (k: string, v: unknown) => setValues((p) => ({ ...p, [k]: v }))

  const save = async () => {
    const missing = fields.filter(
      (f) => f.nullable === false && (values[f.name] === undefined || values[f.name] === '')
    )
    if (missing.length)
      return setError(
        tx('Wajib diisi: {f}', 'Required: {f}', {
          f: missing.map((m) => m.alias || m.name).join(', ')
        })
      )
    const outOfRange = fields.filter((f) => {
      if (f.domain?.type !== 'range') return false
      const v = values[f.name]
      if (v === undefined || v === null || v === '') return false
      const n = Number(v)
      return (
        (f.domain.min != null && n < f.domain.min) || (f.domain.max != null && n > f.domain.max)
      )
    })
    if (outOfRange.length)
      return setError(
        tx('Di luar rentang: {f}', 'Out of range: {f}', {
          f: outOfRange.map((m) => m.alias || m.name).join(', ')
        })
      )
    const props: Record<string, unknown> = {}
    for (const f of fields) {
      const v = values[f.name]
      if (v === undefined) continue
      props[f.name] =
        (f.dataType === 'integer' || f.dataType === 'decimal') && v !== '' ? Number(v) : v
    }
    for (const [k, v] of Object.entries(values)) if (k.startsWith('_gps')) props[k] = v
    // Relation keys are filled by the parent form (hidden); sent only when creating.
    if (!draft.id)
      for (const f of dataset.schema ?? [])
        if (f.relation && values[f.name] != null) props[f.name] = values[f.name]
    if (!draft.id) props._collected_at = new Date().toISOString()
    const id = await saveFeature(dataset.id, draft.id, draft.geometry, props)
    for (const p of photos) await attach(dataset.id, id, p, p.name || `foto-${Date.now()}.jpg`)
    onSaved()
  }

  const remove = async () => {
    if (
      !draft.id ||
      !(await confirmDialog({
        title: tx('Hapus fitur ini?', 'Delete this feature?'),
        confirmLabel: tx('Hapus', 'Delete'),
        danger: true
      }))
    )
      return
    await deleteFeature(dataset.id, draft.id)
    onSaved()
  }

  return (
    <div className="field-sheet">
      <div className="field-sheet-head">
        <strong>
          {draft.id ? tx('Ubah fitur', 'Edit feature') : tx('Fitur baru', 'New feature')}
        </strong>
        <button className="field-btn ghost small" onClick={onClose}>
          {tx('Tutup', 'Close')}
        </button>
      </div>
      <div className="field-form">
        {fields.length === 0 && (
          <p className="muted small">
            {tx('Dataset tanpa skema atribut.', 'Dataset has no attribute schema.')}
          </p>
        )}
        {fields.map((f) => {
          const t = inputType(f)
          return (
            <label key={f.name} className={t === 'checkbox' ? 'check' : ''}>
              <span>
                {f.alias || f.name}
                {f.nullable === false && ' *'}
              </span>
              {f.domain?.type === 'coded' ? (
                <select
                  disabled={!dataset.canWrite}
                  value={
                    values[f.name] === undefined || values[f.name] === null
                      ? ''
                      : String(values[f.name])
                  }
                  onChange={(e) => {
                    const hit =
                      f.domain?.type === 'coded'
                        ? f.domain.values.find((v) => String(v.code) === e.target.value)
                        : undefined
                    set(f.name, hit ? hit.code : e.target.value === '' ? null : e.target.value)
                  }}
                >
                  <option value="">{tx('— pilih —', '— choose —')}</option>
                  {f.domain.values.map((v) => (
                    <option key={String(v.code)} value={String(v.code)}>
                      {v.label || String(v.code)}
                    </option>
                  ))}
                </select>
              ) : t === 'checkbox' ? (
                <input
                  type="checkbox"
                  disabled={!dataset.canWrite}
                  checked={Boolean(values[f.name])}
                  onChange={(e) => set(f.name, e.target.checked)}
                />
              ) : (
                <input
                  type={t}
                  step={f.dataType === 'decimal' ? 'any' : undefined}
                  min={f.domain?.type === 'range' ? (f.domain.min ?? undefined) : undefined}
                  max={f.domain?.type === 'range' ? (f.domain.max ?? undefined) : undefined}
                  disabled={!dataset.canWrite}
                  value={
                    values[f.name] === undefined || values[f.name] === null
                      ? ''
                      : String(values[f.name])
                  }
                  onChange={(e) => set(f.name, e.target.value)}
                />
              )}
              {f.description && <small className="muted small">{f.description}</small>}
            </label>
          )
        })}
        {dataset.canWrite && (
          <label>
            <span>{tx('Foto / lampiran', 'Photo / attachment')}</span>
            <input
              type="file"
              accept="image/*,audio/*,application/pdf"
              capture="environment"
              multiple
              onChange={(e) => setPhotos(Array.from(e.target.files ?? []))}
            />
            {photos.length > 0 && (
              <span className="muted small">{photos.length} file akan diunggah saat sinkron</span>
            )}
          </label>
        )}
        {error && <div className="field-note err">{error}</div>}
        {(dataset.relations ?? []).map((r) =>
          draft.id ? (
            <RelatedSection key={r.id} relation={r} parentId={draft.id} />
          ) : (
            <p key={r.id} className="muted small">
              {tx(
                'Simpan fitur ini dulu untuk menambah {n}.',
                'Save this feature first to add {n}.',
                { n: r.name }
              )}
            </p>
          )
        )}
      </div>
      {dataset.canWrite && (
        <div className="field-sheet-foot">
          {draft.id && (
            <button className="field-btn danger" onClick={() => void remove()}>
              {tx('Hapus', 'Delete')}
            </button>
          )}
          <button className="field-btn" onClick={() => void save()}>
            {tx('Simpan', 'Save')}
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- related records (child tables)

/** "Inspeksi (3)": the parent's latest child records and "+ new", all offline. */
function RelatedSection({ relation, parentId }: { relation: FieldRelation; parentId: string }) {
  const [child, setChild] = useState<DatasetMeta | null>(null)
  const [rows, setRows] = useState<CachedFeature[]>([])
  const [open, setOpen] = useState<Draft | null>(null)
  const load = useCallback(async () => {
    setChild((await db.get<DatasetMeta>('datasets', relation.childId)) ?? null)
    const all = await db.byIndex<CachedFeature>('features', 'assetId', relation.childId)
    const mine = all.filter((f) => f.feature.properties?.[relation.childKey] === parentId)
    const at = (f: CachedFeature) => String(f.feature.properties?._collected_at ?? '')
    setRows(mine.sort((a, b) => at(b).localeCompare(at(a))))
  }, [relation.childId, relation.childKey, parentId])
  useEffect(() => void load(), [load])
  if (!child) return null
  const shown = (child.schema ?? [])
    .filter((f) => !f.relation && !f.name.startsWith('_'))
    .slice(0, 2)
  return (
    <div className="field-related">
      <div className="field-related-head">
        <strong>
          {relation.name} ({rows.length})
        </strong>
        {child.canWrite && (
          <button
            className="field-btn small"
            onClick={() =>
              setOpen({ id: null, geometry: null, props: { [relation.childKey]: parentId } })
            }
          >
            <Plus size={14} strokeWidth={1.75} /> {relation.name} {tx('baru', 'new')}
          </button>
        )}
      </div>
      {rows.slice(0, 5).map((f) => (
        <button
          key={f.id}
          className="field-related-row"
          onClick={() =>
            setOpen({ id: f.id, geometry: null, props: { ...(f.feature.properties ?? {}) } })
          }
        >
          {shown.map((s) => String(f.feature.properties?.[s.name] ?? '—')).join(' · ') ||
            f.id.slice(0, 8)}
          {f.dirty && <span className="ui-badge warning">{tx('belum sinkron', 'not synced')}</span>}
        </button>
      ))}
      {open && (
        <FeatureForm
          dataset={child}
          features={rows}
          draft={open}
          onClose={() => setOpen(null)}
          onSaved={async () => {
            setOpen(null)
            await load()
            void syncAll()
          }}
        />
      )}
    </div>
  )
}
