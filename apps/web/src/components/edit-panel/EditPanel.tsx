// Map Studio "Edit" panel (Map Viewer style workflow, GeoHub look):
//   * Create: pick a feature template (one per style category, or one per
//     layer) → draw on the map → fill in the attribute form → Create.
//   * Edit: click a feature on the map → attribute form + geometry handles →
//     Update / Delete. Several features under the cursor → choose from a list.
// Edits are applied one feature at a time through `onApply` (App decides how
// each layer is saved).
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Crosshair,
  Lock,
  Magnet,
  MapPin,
  MousePointerClick,
  Pencil,
  Plus,
  Search,
  Spline,
  Hexagon,
  Trash2,
  X,
  ZoomIn,
  Loader2,
  ChevronRight
} from 'lucide-react'
import type { DatasetFieldSchema, LayerItem } from '../../types/map'
import { baseColor, layerRenderer } from '../../lib/layerView'
import {
  coerce,
  editFields,
  isEditableLayer,
  isHostedLayer,
  validate,
  type EditField,
  type FeatureEdit
} from '../../lib/featureEdits'
import { effectiveAccess, fetchAsset } from '../../services/api'
import { tx } from '../../i18n'
import { confirmDialog } from '../dialogs'
import '../../styles/edit-panel.css'

export type GeomKind = 'point' | 'line' | 'polygon'

export interface EditMapApi {
  /** Arm the draw tool for a new sketch (any previous sketch is cleared). */
  startDraw: (kind: GeomKind) => void
  /** Put one feature's geometry under edit handles. */
  editGeometry: (feature: GeoJSON.Feature) => void
  /** Current geometry of the sketch / feature under edit. */
  readGeometry: () => GeoJSON.Geometry | null
  /** Stop drawing/editing and clear the sketch layer. */
  stop: () => void
}

export interface EditHit {
  layerId: string
  fid: number
}

interface Template {
  key: string
  label: string
  color: string
  preset: Record<string, unknown>
}

type Mode =
  | { kind: 'home' }
  | { kind: 'drawing'; layerId: string; tpl: Template }
  | { kind: 'create'; layerId: string; tpl: Template; values: Record<string, unknown> }
  | { kind: 'pick'; hits: EditHit[] }
  | {
      kind: 'update'
      layerId: string
      fid: number
      values: Record<string, unknown>
      original: Record<string, unknown>
    }

const geomKind = (l: LayerItem): GeomKind => {
  const g = String(l.geometryType ?? 'Point')
  return /Line/.test(g) ? 'line' : /Polygon/.test(g) ? 'polygon' : 'point'
}
const geomName = (k: GeomKind) =>
  k === 'point'
    ? tx('titik', 'point')
    : k === 'line'
      ? tx('garis', 'line')
      : tx('poligon', 'polygon')

function templatesOf(layer: LayerItem): Template[] {
  const r = layerRenderer(layer)
  if (r.type === 'unique' && r.field && r.classes?.length) {
    const field = editFields(layer).find((f) => f.name === r.field)
    return r.classes.map((c) => ({
      key: `${layer.id}:${c.value}`,
      label: c.label || c.value,
      color: c.color,
      preset: { [r.field!]: field ? coerce(field, c.value) : c.value }
    }))
  }
  return [{ key: layer.id, label: layer.name, color: baseColor(layer), preset: {} }]
}

function Swatch({ kind, color }: { kind: GeomKind; color: string }) {
  return (
    <svg className="ep-swatch" width="22" height="22" viewBox="0 0 22 22" aria-hidden>
      {kind === 'point' && (
        <circle cx="11" cy="11" r="6" fill={color} stroke="#fff" strokeWidth="1.6" />
      )}
      {kind === 'line' && (
        <path
          d="M3 16 C8 4, 13 18, 19 6"
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeLinecap="round"
        />
      )}
      {kind === 'polygon' && (
        <path
          d="M4 7 L12 3 L19 8 L17 18 L6 17 Z"
          fill={color}
          fillOpacity="0.55"
          stroke={color}
          strokeWidth="1.6"
        />
      )}
    </svg>
  )
}

const GeomIcon = ({ kind }: { kind: GeomKind }) =>
  kind === 'point' ? (
    <MapPin size={14} strokeWidth={1.75} />
  ) : kind === 'line' ? (
    <Spline size={14} strokeWidth={1.75} />
  ) : (
    <Hexagon size={14} strokeWidth={1.75} />
  )

function featureTitle(layer: LayerItem, fid: number): string {
  const props = layer.data?.features[fid]?.properties ?? {}
  const fields = editFields(layer)
  const textField = fields.find(
    (f) => f.type === 'text' && props[f.name] != null && props[f.name] !== ''
  )
  return textField
    ? String(props[textField.name])
    : tx('Fitur #{n}', 'Feature #{n}', { n: fid + 1 })
}

const defaultsFor = (fields: EditField[], preset: Record<string, unknown>) => {
  const v: Record<string, unknown> = {}
  for (const f of fields)
    if (f.defaultValue !== undefined && f.defaultValue !== null) v[f.name] = f.defaultValue
  return { ...v, ...preset }
}

export function EditPanel(props: {
  layers: LayerItem[]
  focusLayerId: string | null
  sketch: GeoJSON.Feature | null
  pickHits: EditHit[] | null
  onPickConsumed: () => void
  map: EditMapApi
  snapping: boolean
  onSnapping: (on: boolean) => void
  onApply: (layerId: string, edit: FeatureEdit) => Promise<void>
  onHighlight: (hit: EditHit | null) => void
  onZoom: (feature: GeoJSON.Feature) => void
  onClose: () => void
}) {
  const { map } = props
  const [mode, setMode] = useState<Mode>({ kind: 'home' })
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [access, setAccess] = useState<Record<string, boolean | 'loading'>>({})
  // Live dataset schema (aliases, required, pick-lists, defaults) — a saved
  // map may carry an older copy.
  const [schemas, setSchemas] = useState<Record<string, DatasetFieldSchema[]>>({})
  const layers = useMemo(
    () =>
      props.layers.map((l) =>
        isHostedLayer(l) && schemas[l.assetId!] ? { ...l, schema: schemas[l.assetId!] } : l
      ),
    [props.layers, schemas]
  )
  const focusRef = useRef<HTMLDivElement | null>(null)

  const editable = useMemo(() => layers.filter(isEditableLayer), [layers])
  const layerOf = (id: string) => layers.find((l) => l.id === id)

  // Hosted datasets: ask the API once whether I may edit them, and for the
  // current field schema.
  useEffect(() => {
    for (const l of editable) {
      if (!isHostedLayer(l) || access[l.assetId!] !== undefined) continue
      const id = l.assetId!
      setAccess((a) => ({ ...a, [id]: 'loading' }))
      effectiveAccess(id)
        .then((r) => setAccess((a) => ({ ...a, [id]: !!r.can_write })))
        .catch(() => setAccess((a) => ({ ...a, [id]: false })))
      fetchAsset(id)
        .then((a) => {
          const sc = a.config?.schema
          if (Array.isArray(sc) && sc.length)
            setSchemas((m) => ({ ...m, [id]: sc as DatasetFieldSchema[] }))
        })
        .catch(() => {})
    }
  }, [editable, access])
  const canWrite = (l: LayerItem): boolean | 'loading' =>
    isHostedLayer(l) ? (access[l.assetId!] ?? 'loading') : true

  useEffect(() => {
    if (props.focusLayerId) focusRef.current?.scrollIntoView({ block: 'nearest' })
  }, [props.focusLayerId])

  // Leaving the panel always clears sketches and highlights.
  useEffect(
    () => () => {
      map.stop()
      props.onHighlight(null)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  const reset = () => {
    map.stop()
    props.onHighlight(null)
    setError(null)
    setErrors({})
    setMode({ kind: 'home' })
  }

  const openFeature = (hit: EditHit) => {
    const layer = layerOf(hit.layerId)
    const f = layer?.data?.features[hit.fid]
    if (!layer || !f) return
    if (canWrite(layer) !== true) {
      setError(
        tx('Anda hanya bisa melihat layer “{l}”.', 'You can only view layer “{l}”.', {
          l: layer.name
        })
      )
      return
    }
    const values = { ...(f.properties ?? {}) }
    setError(null)
    setErrors({})
    props.onHighlight(hit)
    map.editGeometry(f)
    setMode({ kind: 'update', layerId: hit.layerId, fid: hit.fid, values, original: values })
  }

  // Features clicked on the map.
  useEffect(() => {
    const hits = props.pickHits
    if (!hits) return
    props.onPickConsumed()
    if (mode.kind === 'drawing' || mode.kind === 'create') return
    const usable = hits.filter((h) => {
      const l = layerOf(h.layerId)
      return l && isEditableLayer(l)
    })
    if (!usable.length) return
    map.stop()
    if (usable.length === 1) openFeature(usable[0])
    else {
      props.onHighlight(null)
      setMode({ kind: 'pick', hits: usable })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pickHits])

  // A sketch was finished on the map → show the attribute form.
  useEffect(() => {
    if (!props.sketch || mode.kind !== 'drawing') return
    const layer = layerOf(mode.layerId)
    if (!layer) return
    map.editGeometry(props.sketch)
    setMode({
      kind: 'create',
      layerId: mode.layerId,
      tpl: mode.tpl,
      values: defaultsFor(editFields(layer), mode.tpl.preset)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.sketch])

  const startCreate = (layer: LayerItem, tpl: Template) => {
    setError(null)
    setErrors({})
    props.onHighlight(null)
    map.startDraw(geomKind(layer))
    setMode({ kind: 'drawing', layerId: layer.id, tpl })
  }

  const submit = async () => {
    if (mode.kind !== 'create' && mode.kind !== 'update') return
    const layer = layerOf(mode.layerId)
    if (!layer) return reset()
    const fields = editFields(layer)
    const errs = validate(fields, mode.values)
    setErrors(errs)
    if (Object.keys(errs).length) return
    const geometry = map.readGeometry()
    if (!geometry) return setError(tx('Geometri belum digambar.', 'No geometry drawn yet.'))
    const properties: Record<string, unknown> = { ...mode.values }
    for (const f of fields) properties[f.name] = coerce(f, mode.values[f.name])
    setBusy(true)
    setError(null)
    try {
      if (mode.kind === 'create') {
        await props.onApply(layer.id, {
          type: 'add',
          feature: { type: 'Feature', geometry, properties }
        })
        // Keep the template armed so several features can be added in a row.
        map.stop()
        map.startDraw(geomKind(layer))
        setMode({ kind: 'drawing', layerId: layer.id, tpl: mode.tpl })
      } else {
        const cur = layer.data?.features[mode.fid]
        await props.onApply(layer.id, {
          type: 'update',
          fid: mode.fid,
          feature: { ...(cur as GeoJSON.Feature), geometry, properties }
        })
        reset()
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (mode.kind !== 'update') return
    const layer = layerOf(mode.layerId)
    if (!layer) return
    const ok = await confirmDialog({
      title: tx('Hapus fitur ini?', 'Delete this feature?'),
      message: tx('“{t}” dihapus dari layer {l}.', '“{t}” is removed from layer {l}.', {
        t: featureTitle(layer, mode.fid),
        l: layer.name
      }),
      confirmLabel: tx('Hapus', 'Delete'),
      danger: true
    })
    if (!ok) return
    setBusy(true)
    try {
      await props.onApply(layer.id, { type: 'delete', fid: mode.fid })
      reset()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // ------------------------------------------------------------ views

  const head = (kicker: string, title: string, back?: () => void) => (
    <header className="lp-head">
      {back && (
        <button className="lp-icon" onClick={back} aria-label={tx('Kembali', 'Back')}>
          <ArrowLeft size={16} />
        </button>
      )}
      <div className="lp-head-title">
        <span className="lp-head-kicker">
          <Pencil size={13} strokeWidth={1.75} /> {kicker}
        </span>
        <strong title={title}>{title}</strong>
      </div>
      <button
        className="lp-icon"
        onClick={props.onClose}
        aria-label={tx('Tutup panel', 'Close panel')}
      >
        <X size={16} />
      </button>
    </header>
  )

  const snapSwitch = (
    <label className="ep-snap">
      <Magnet size={15} strokeWidth={1.75} />
      <span>
        {tx('Tempel ke fitur lain', 'Snap to features')}
        <small>
          {tx(
            'Titik menempel ke sudut atau sisi terdekat dari layer yang tampil.',
            'Points snap to the nearest corner or edge of any visible layer.'
          )}
        </small>
      </span>
      <input
        type="checkbox"
        className="ep-switch"
        checked={props.snapping}
        onChange={(e) => props.onSnapping(e.target.checked)}
      />
    </label>
  )

  const errorBox = error && <div className="ep-error">{error}</div>

  if (mode.kind === 'drawing') {
    const layer = layerOf(mode.layerId)
    const k = layer ? geomKind(layer) : 'point'
    return (
      <aside className="lp-panel ep">
        {head(tx('Buat fitur', 'Create features'), layer?.name ?? '', reset)}
        <div className="lp-body">
          <div className="ep-drawing">
            <Swatch kind={k} color={mode.tpl.color} />
            <div>
              <strong>{mode.tpl.label}</strong>
              <span>
                {k === 'point'
                  ? tx('Klik di peta untuk menempatkan titik.', 'Click the map to place the point.')
                  : k === 'line'
                    ? tx(
                        'Klik untuk menambah verteks, klik verteks terakhir untuk selesai.',
                        'Click to add vertices; click the last vertex to finish.'
                      )
                    : tx(
                        'Klik untuk menambah verteks, klik verteks pertama untuk menutup poligon.',
                        'Click to add vertices; click the first vertex to close the polygon.'
                      )}
              </span>
            </div>
          </div>
          {snapSwitch}
          {errorBox}
          <button className="lp-btn ghost" onClick={reset}>
            {tx('Selesai menambah', 'Done adding')}
          </button>
        </div>
      </aside>
    )
  }

  if (mode.kind === 'create' || mode.kind === 'update') {
    const layer = layerOf(mode.layerId)
    if (!layer) return null
    const fields = editFields(layer)
    const setVal = (name: string, v: unknown) => {
      setMode({ ...mode, values: { ...mode.values, [name]: v } })
      if (errors[name]) setErrors((e) => ({ ...e, [name]: '' }))
    }
    const isNew = mode.kind === 'create'
    const k = geomKind(layer)
    return (
      <aside className="lp-panel ep">
        {head(
          isNew ? tx('Fitur baru', 'New feature') : tx('Edit fitur', 'Edit feature'),
          isNew ? mode.tpl.label : featureTitle(layer, mode.fid),
          reset
        )}
        <div className="ep-context">
          <span className="ep-layer-pill">
            <GeomIcon kind={k} /> {layer.name}
          </span>
          {!isNew && (
            <button
              className="lp-icon"
              title={tx('Perbesar ke fitur', 'Zoom to feature')}
              onClick={() => {
                const f = layer.data?.features[mode.fid]
                if (f) props.onZoom(f)
              }}
            >
              <ZoomIn size={15} strokeWidth={1.75} />
            </button>
          )}
        </div>
        <div className="ep-geom-hint">
          <Crosshair size={13} strokeWidth={1.75} />
          {k === 'point'
            ? tx('Seret titik di peta untuk memindahkan.', 'Drag the point on the map to move it.')
            : tx(
                'Seret verteks untuk mengubah bentuk; klik tengah segmen untuk menambah verteks.',
                'Drag vertices to reshape; click a segment midpoint to add one.'
              )}
        </div>
        <form
          className="lp-body ep-form"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {snapSwitch}
          {fields.length === 0 && (
            <p className="lp-empty">
              {tx('Layer ini belum punya kolom.', 'This layer has no fields yet.')}
            </p>
          )}
          {fields.map((f) => (
            <FieldInput
              key={f.name}
              field={f}
              value={mode.values[f.name]}
              error={errors[f.name]}
              onChange={(v) => setVal(f.name, v)}
            />
          ))}
          {errorBox}
        </form>
        <footer className="ep-foot">
          {!isNew && (
            <button
              className="lp-btn ghost ep-danger"
              onClick={() => void remove()}
              disabled={busy}
            >
              <Trash2 size={14} strokeWidth={1.75} /> {tx('Hapus', 'Delete')}
            </button>
          )}
          <span className="ep-spacer" />
          <button className="lp-btn ghost" onClick={reset} disabled={busy}>
            {tx('Batal', 'Cancel')}
          </button>
          <button className="lp-btn" onClick={() => void submit()} disabled={busy}>
            {busy && <Loader2 size={14} className="ep-spin" />}
            {isNew ? tx('Buat', 'Create') : tx('Perbarui', 'Update')}
          </button>
        </footer>
      </aside>
    )
  }

  if (mode.kind === 'pick') {
    return (
      <aside className="lp-panel ep">
        {head(
          tx('Pilih fitur', 'Select feature'),
          tx('{n} fitur di lokasi ini', '{n} features here', { n: mode.hits.length }),
          reset
        )}
        <div className="lp-body">
          <ul className="ep-picklist">
            {mode.hits.map((h) => {
              const l = layerOf(h.layerId)
              if (!l) return null
              return (
                <li key={h.layerId + ':' + h.fid}>
                  <button
                    onMouseEnter={() => props.onHighlight(h)}
                    onMouseLeave={() => props.onHighlight(null)}
                    onClick={() => openFeature(h)}
                  >
                    <GeomIcon kind={geomKind(l)} />
                    <span>
                      <strong>{featureTitle(l, h.fid)}</strong>
                      <small>{l.name}</small>
                    </span>
                    {canWrite(l) === true ? (
                      <ChevronRight size={15} strokeWidth={1.75} />
                    ) : (
                      <Lock size={13} strokeWidth={1.75} />
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
          {errorBox}
        </div>
      </aside>
    )
  }

  // home
  const needle = q.trim().toLowerCase()
  const groups = editable
    .map((l) => ({
      layer: l,
      tpls: templatesOf(l).filter(
        (t) =>
          !needle || t.label.toLowerCase().includes(needle) || l.name.toLowerCase().includes(needle)
      )
    }))
    .filter((g) => g.tpls.length)

  return (
    <aside className="lp-panel ep">
      {head(tx('Edit', 'Edit'), tx('Edit fitur', 'Edit features'))}
      <div className="lp-body">
        <div className="ep-select-hint">
          <MousePointerClick size={16} strokeWidth={1.75} />
          <span>
            {tx(
              'Klik fitur di peta untuk mengubah atribut atau geometrinya.',
              'Click a feature on the map to change its attributes or geometry.'
            )}
          </span>
        </div>
        {snapSwitch}
        {errorBox}

        <section className="ep-create">
          <div className="ep-create-head">
            <h4>
              <Plus size={14} strokeWidth={2} /> {tx('Buat fitur', 'Create features')}
            </h4>
          </div>
          {editable.length > 0 && (
            <label className="ep-search">
              <Search size={14} strokeWidth={1.75} />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={tx('Cari templat atau layer', 'Search templates or layers')}
              />
            </label>
          )}
          {editable.length === 0 ? (
            <p className="lp-empty">
              {tx(
                'Belum ada layer vektor yang bisa diedit. Tambahkan aset dari Katalog dulu.',
                'No editable vector layers yet. Add an asset from the Catalogue first.'
              )}
            </p>
          ) : groups.length === 0 ? (
            <p className="lp-empty">
              {tx('Tidak ada templat yang cocok.', 'No matching templates.')}
            </p>
          ) : (
            groups.map(({ layer, tpls }) => {
              const w = canWrite(layer)
              const k = geomKind(layer)
              return (
                <div
                  key={layer.id}
                  className={`ep-group ${props.focusLayerId === layer.id ? 'focus' : ''}`}
                  ref={props.focusLayerId === layer.id ? focusRef : undefined}
                >
                  <div className="ep-group-head">
                    <GeomIcon kind={k} />
                    <span title={layer.name}>{layer.name}</span>
                    {w === 'loading' ? (
                      <Loader2 size={13} className="ep-spin" />
                    ) : w ? null : (
                      <em>
                        <Lock size={11} strokeWidth={2} /> {tx('hanya lihat', 'view only')}
                      </em>
                    )}
                  </div>
                  <div className="ep-tpls">
                    {tpls.map((t) => (
                      <button
                        key={t.key}
                        className="ep-tpl"
                        disabled={w !== true}
                        onClick={() => startCreate(layer, t)}
                        title={tx('Gambar {g} baru', 'Draw a new {g}', { g: geomName(k) })}
                      >
                        <Swatch kind={k} color={t.color} />
                        <span>{t.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })
          )}
        </section>
      </div>
    </aside>
  )
}

function FieldInput({
  field,
  value,
  error,
  onChange
}: {
  field: EditField
  value: unknown
  error?: string
  onChange: (v: unknown) => void
}) {
  const id = 'ep-f-' + field.name
  const str = value === null || value === undefined ? '' : String(value)
  let control: React.ReactNode
  if (field.domain?.type === 'coded') {
    control = (
      <select
        id={id}
        className="lp-input"
        value={str}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
      >
        <option value="">{tx('— pilih —', '— choose —')}</option>
        {field.domain.values.map((v) => (
          <option key={String(v.code)} value={String(v.code)}>
            {v.label || String(v.code)}
          </option>
        ))}
        {str && !field.domain.values.some((v) => String(v.code) === str) && (
          <option value={str}>{str}</option>
        )}
      </select>
    )
  } else if (field.type === 'boolean') {
    control = (
      <select
        id={id}
        className="lp-input"
        value={value === true ? 'true' : value === false ? 'false' : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'true')}
      >
        <option value="">—</option>
        <option value="true">{tx('Ya', 'Yes')}</option>
        <option value="false">{tx('Tidak', 'No')}</option>
      </select>
    )
  } else if (field.type === 'integer' || field.type === 'decimal') {
    control = (
      <input
        id={id}
        className="lp-input"
        type="number"
        inputMode="decimal"
        step={field.type === 'integer' ? 1 : 'any'}
        min={field.domain?.type === 'range' ? (field.domain.min ?? undefined) : undefined}
        max={field.domain?.type === 'range' ? (field.domain.max ?? undefined) : undefined}
        value={str}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  } else if (field.type === 'date') {
    control = (
      <input
        id={id}
        className="lp-input"
        type="date"
        value={str.slice(0, 10)}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  } else {
    const long = str.length > 60
    control = long ? (
      <textarea
        id={id}
        className="lp-input ep-textarea"
        rows={3}
        value={str}
        onChange={(e) => onChange(e.target.value)}
      />
    ) : (
      <input id={id} className="lp-input" value={str} onChange={(e) => onChange(e.target.value)} />
    )
  }
  return (
    <div className={`ep-field ${error ? 'invalid' : ''}`}>
      <label htmlFor={id}>
        {field.label}
        {field.nullable === false && <b aria-label={tx('wajib', 'required')}>*</b>}
        {field.label !== field.name && <code>{field.name}</code>}
      </label>
      {control}
      {error ? (
        <span className="ep-err">{error}</span>
      ) : field.description ? (
        <span className="ep-desc">{field.description}</span>
      ) : null}
    </div>
  )
}
