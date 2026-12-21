// Data widgets: Feature table, Details, List, Filter, Editor and Export.
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Download,
  MapPin,
  MousePointerClick,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X
} from 'lucide-react'
import { send } from '../../services/api/http'
import {
  featureId,
  formatValue,
  useAppData,
  useDataset,
  useRows,
  type Feature,
  type FieldInfo,
  type Predicate
} from '../data'
import type { WidgetConfig } from '../types'
import { tx } from '../../i18n'
import { confirmDialog } from '../../components/dialogs'
import { PopupBody } from '../../components/FeaturePopup'
import { isHostedDataset, useLinkedMap } from '../linkedMap'
import { parseLayerSource } from '../layerSource'
import { layerFeatures } from '../../lib/layerView'
import { useMapWidget } from './map'

const SYSTEM = /^(_|id$|fid$|objectid$|gid$)/i
const visibleFields = (fields: FieldInfo[], pick?: string[]) =>
  pick?.length ? pick : fields.map((f) => f.name).filter((n) => !SYSTEM.test(n))

function Status({ status, error, source }: { status: string; error?: string; source?: string }) {
  if (!source)
    return (
      <div className="ab-placeholder">
        {tx(
          'Pilih sumber data di pengaturan widget',
          'Choose a data source in the widget settings'
        )}
      </div>
    )
  if (status === 'loading')
    return <div className="ab-placeholder">{tx('Memuat data…', 'Loading data…')}</div>
  if (status === 'error')
    return (
      <div className="ab-placeholder err">
        {error || tx('Gagal memuat data', 'Failed to load data')}
      </div>
    )
  return null
}

// ---------------------------------------------------------------- Table

export function TableWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { rows, fields, status, error } = useRows(p.source, { followMap: p.followMap })
  const ds = useDataset(p.source)
  const { selection, select } = useAppData()
  const cols = visibleFields(fields, p.fields)
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null)
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const size = p.pageSize || 50

  const list = useMemo(() => {
    let out = rows
    const s = q.trim().toLowerCase()
    if (s)
      out = out.filter((f) =>
        cols.some((c) =>
          String(f.properties?.[c] ?? '')
            .toLowerCase()
            .includes(s)
        )
      )
    if (sort) {
      out = [...out].sort((a, b) => {
        const x = a.properties?.[sort.k] as string | number | null
        const y = b.properties?.[sort.k] as string | number | null
        if (x === y) return 0
        if (x === null || x === undefined) return 1
        if (y === null || y === undefined) return -1
        return (x > y ? 1 : -1) * sort.dir
      })
    }
    return out
  }, [rows, q, sort, cols])
  useEffect(() => setPage(0), [q, sort, rows])

  const st = Status({ status, error, source: p.source })
  if (st) return st
  const pages = Math.max(1, Math.ceil(list.length / size))
  const shown = list.slice(page * size, page * size + size)

  return (
    <div className="ab-table">
      {p.search !== false && (
        <div className="ab-table-bar">
          <input
            className="ab-input sm"
            placeholder={tx('Cari di tabel…', 'Search the table…')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <span className="ab-muted">
            {list.length} / {ds.features.length}
          </span>
        </div>
      )}
      <div className="ab-table-scroll">
        <table>
          <thead>
            <tr>
              {cols.map((c) => (
                <th
                  key={c}
                  onClick={() =>
                    setSort((s) =>
                      s?.k === c ? (s.dir === 1 ? { k: c, dir: -1 } : null) : { k: c, dir: 1 }
                    )
                  }
                >
                  {c}
                  {sort?.k === c &&
                    (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((f) => {
              const id = featureId(f)
              return (
                <tr
                  key={id}
                  className={
                    selection && selection.source === p.source && selection.id === id ? 'sel' : ''
                  }
                  onClick={() => select({ source: p.source, id })}
                >
                  {cols.map((c) => (
                    <td key={c}>{formatValue(f.properties?.[c])}</td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
        {!shown.length && <div className="ab-placeholder">{tx('Tidak ada baris', 'No rows')}</div>}
      </div>
      {pages > 1 && (
        <div className="ab-table-foot">
          <button className="ab-mini" disabled={page === 0} onClick={() => setPage(page - 1)}>
            ‹
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button
            className="ab-mini"
            disabled={page >= pages - 1}
            onClick={() => setPage(page + 1)}
          >
            ›
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Details

export function DetailsWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { selection, select } = useAppData()
  const source = p.source || selection?.source
  const ds = useDataset(source)
  const f =
    selection && (!p.source || selection.source === p.source)
      ? ds.features.find((x) => featureId(x) === selection.id)
      : undefined
  const mapId = useMapWidget()?.props.mapId as string | undefined
  const linkedLayers = useLinkedMap(mapId).layers
  // A linked dataset layer with an enabled Map Studio pop-up shows that pop-up. The layer
  // gets the dataset's features so its field list and calculated fields resolve.
  const ref = source ? parseLayerSource(source) : null
  const saved =
    ref && ref.mapId === mapId
      ? linkedLayers.find((l) => isHostedDataset(l) && l.id === ref.layerId && l.popup?.enabled)
      : undefined
  const layer = useMemo(
    () =>
      saved && {
        ...saved,
        data: { type: 'FeatureCollection' as const, features: ds.features as GeoJSON.Feature[] }
      },
    [saved, ds.features]
  )
  if (!f)
    return (
      <div className="ab-placeholder">
        <MousePointerClick size={18} strokeWidth={1.5} />
        {tx(
          'Pilih fitur di peta, tabel, atau daftar',
          'Select a feature on the map, table or list'
        )}
      </div>
    )
  const props = layer && layerFeatures(layer).all[ds.features.indexOf(f)]?.props
  if (layer && props)
    return (
      <div className="ab-details">
        <div className="ab-details-head">
          <span />
          <button
            className="ab-mini"
            onClick={() => select(null)}
            aria-label={tx('Tutup', 'Close')}
          >
            <X size={14} />
          </button>
        </div>
        <PopupBody layer={layer} props={props} />
      </div>
    )
  const cols = visibleFields(ds.fields, p.fields)
  const title = p.titleField ? formatValue(f.properties?.[p.titleField]) : ds.asset?.title
  return (
    <div className="ab-details">
      <div className="ab-details-head">
        <strong>{title}</strong>
        <button className="ab-mini" onClick={() => select(null)} aria-label={tx('Tutup', 'Close')}>
          <X size={14} />
        </button>
      </div>
      <dl>
        {cols.map((c) => (
          <div key={c}>
            <dt>{c}</dt>
            <dd>{formatValue(f.properties?.[c])}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

// ---------------------------------------------------------------- List

export function ListWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { rows, status, error, fields } = useRows(p.source, { followMap: p.followMap })
  const { selection, select } = useAppData()
  const title = p.titleField || fields.find((f) => f.type === 'string')?.name || ''
  const sorted = useMemo(() => {
    if (!p.sortField) return rows
    const dir = p.sortDir === 'desc' ? -1 : 1
    return [...rows].sort((a, b) =>
      (a.properties?.[p.sortField] as number) > (b.properties?.[p.sortField] as number) ? dir : -dir
    )
  }, [rows, p.sortField, p.sortDir])
  const st = Status({ status, error, source: p.source })
  if (st) return st
  return (
    <div className="ab-list">
      {sorted.slice(0, p.limit || 200).map((f) => {
        const id = featureId(f)
        return (
          <button
            key={id}
            className={`ab-list-item ${selection?.id === id ? 'sel' : ''}`}
            onClick={() => select({ source: p.source, id })}
          >
            <span className="ab-list-text">
              <strong>{formatValue(f.properties?.[title])}</strong>
              {p.subtitleField && <span>{formatValue(f.properties?.[p.subtitleField])}</span>}
            </span>
            {p.badgeField && (
              <span className="ui-badge">{formatValue(f.properties?.[p.badgeField])}</span>
            )}
          </button>
        )
      })}
      {!rows.length && <div className="ab-placeholder">{tx('Tidak ada data', 'No data')}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- Filter

export function FilterWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const ds = useDataset(p.source)
  const { setFilter, filters } = useAppData()
  const field = ds.fields.find((f) => f.name === p.field)
  const mode: string =
    p.mode && p.mode !== 'auto'
      ? p.mode
      : field?.type === 'number'
        ? 'range'
        : field?.type === 'date'
          ? 'date'
          : (field?.distinct ?? 0) <= 8
            ? 'chips'
            : 'dropdown'
  const current = filters[w.id]?.preds[0]

  const options = useMemo(() => {
    if (!p.field) return [] as { v: string; n: number }[]
    const m = new Map<string, number>()
    for (const f of ds.features) {
      const v = f.properties?.[p.field]
      if (v === null || v === undefined || v === '') continue
      m.set(String(v), (m.get(String(v)) ?? 0) + 1)
    }
    return [...m.entries()]
      .map(([v, n]) => ({ v, n }))
      .sort((a, b) => a.v.localeCompare(b.v, 'id', { numeric: true }))
  }, [ds.features, p.field])

  const range = useMemo(() => {
    let lo = Infinity,
      hi = -Infinity
    for (const f of ds.features) {
      const v = Number(f.properties?.[p.field])
      if (f.properties?.[p.field] === null || Number.isNaN(v)) continue
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    return lo === Infinity ? null : ([lo, hi] as [number, number])
  }, [ds.features, p.field])

  const apply = (pred: Predicate | null) =>
    setFilter(w.id, pred ? { source: p.source, preds: [pred] } : null)
  useEffect(() => () => setFilter(w.id, null), [w.id, setFilter])

  if (!p.source || !p.field)
    return (
      <div className="ab-placeholder">
        {tx('Pilih sumber data dan field filter', 'Choose a data source and filter field')}
      </div>
    )
  if (ds.status !== 'ready') return <Status status={ds.status} error={ds.error} source={p.source} />

  const sel = (current?.op === 'in' ? (current.value as string[]) : []) ?? []
  const reset = current && (
    <button
      className="ab-mini"
      title={tx('Reset', tx('Reset', tx('Reset', tx('Reset', 'Reset'))))}
      onClick={() => apply(null)}
    >
      <RotateCcw size={14} strokeWidth={1.75} />
    </button>
  )

  if (mode === 'chips')
    return (
      <div className="ab-filter">
        <div className="ab-filter-chips">
          {options.map((o) => {
            const on = sel.includes(o.v)
            return (
              <button
                key={o.v}
                className={on ? 'on' : ''}
                onClick={() => {
                  const next = on
                    ? sel.filter((x) => x !== o.v)
                    : p.multiple === false
                      ? [o.v]
                      : [...sel, o.v]
                  apply(next.length ? { field: p.field, op: 'in', value: next } : null)
                }}
              >
                {o.v} <small>{o.n}</small>
              </button>
            )
          })}
          {reset}
        </div>
      </div>
    )

  if (mode === 'dropdown')
    return (
      <div className="ab-filter row">
        <select
          className="ab-input"
          value={sel[0] ?? ''}
          onChange={(e) =>
            apply(e.target.value ? { field: p.field, op: 'in', value: [e.target.value] } : null)
          }
        >
          <option value="">
            {tx('Semua', 'All')} {p.field}
          </option>
          {options.map((o) => (
            <option key={o.v} value={o.v}>
              {o.v} ({o.n})
            </option>
          ))}
        </select>
        {reset}
      </div>
    )

  if (mode === 'text')
    return (
      <div className="ab-filter row">
        <input
          className="ab-input"
          placeholder={`Saring ${p.field}…`}
          value={(current?.value as string) ?? ''}
          onChange={(e) =>
            apply(e.target.value ? { field: p.field, op: 'contains', value: e.target.value } : null)
          }
        />
        {reset}
      </div>
    )

  const [a, b] = (
    current?.op === 'between' ? (current.value as [unknown, unknown]) : [null, null]
  ) as [string | number | null, string | number | null]
  if (mode === 'date')
    return (
      <div className="ab-filter row">
        <input
          className="ab-input"
          type="date"
          value={(a as string) ?? ''}
          onChange={(e) =>
            apply(
              e.target.value || b
                ? { field: p.field, op: 'between', value: [e.target.value || null, b] }
                : null
            )
          }
        />
        <span className="ab-muted">{tx('s/d', 'to')}</span>
        <input
          className="ab-input"
          type="date"
          value={(b as string) ?? ''}
          onChange={(e) =>
            apply(
              a || e.target.value
                ? {
                    field: p.field,
                    op: 'between',
                    value: [a, e.target.value ? e.target.value + 'T23:59:59' : null]
                  }
                : null
            )
          }
        />
        {reset}
      </div>
    )

  // numeric range
  if (!range)
    return (
      <div className="ab-placeholder">
        {tx('Field tidak bernilai angka', 'Field has no numeric values')}
      </div>
    )
  const lo = (a as number) ?? range[0]
  const hi = (b as number) ?? range[1]
  const step = (range[1] - range[0]) / 100 || 1
  return (
    <div className="ab-filter">
      <div className="ab-range">
        <input
          type="range"
          min={range[0]}
          max={range[1]}
          step={step}
          value={lo}
          onChange={(e) =>
            apply({ field: p.field, op: 'between', value: [Math.min(+e.target.value, hi), hi] })
          }
        />
        <input
          type="range"
          min={range[0]}
          max={range[1]}
          step={step}
          value={hi}
          onChange={(e) =>
            apply({ field: p.field, op: 'between', value: [lo, Math.max(+e.target.value, lo)] })
          }
        />
      </div>
      <div className="ab-filter row">
        <input
          className="ab-input sm"
          type="number"
          value={+lo.toFixed(4)}
          onChange={(e) => apply({ field: p.field, op: 'between', value: [+e.target.value, hi] })}
        />
        <span className="ab-muted">–</span>
        <input
          className="ab-input sm"
          type="number"
          value={+hi.toFixed(4)}
          onChange={(e) => apply({ field: p.field, op: 'between', value: [lo, +e.target.value] })}
        />
        {reset}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Editor

interface OpResult {
  id: string
  status: string
  message?: string
}

export function EditorWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const ds = useDataset(p.source)
  const { selection, select, reload, map, design } = useAppData()
  const [draft, setDraft] = useState<{
    id: string
    isNew: boolean
    geometry: GeoJSON.Geometry | null
    props: Record<string, unknown>
    version?: number
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const canEdit = ds.asset?.permission === 'edit' || ds.asset?.permission === 'manage'
  // A layer source writes to its dataset; its calculated fields are never sent.
  const target = parseLayerSource(p.source ?? '') ? ds.asset?.id : p.source
  const computed = new Set(ds.computed ?? [])
  const cols = visibleFields(ds.fields, p.fields).filter((c) => !computed.has(c))

  // Load the selected feature into the form.
  useEffect(() => {
    if (!selection || selection.source !== p.source) return
    const f = ds.features.find((x) => featureId(x) === selection.id)
    if (f)
      setDraft({
        id: featureId(f),
        isNew: false,
        geometry: f.geometry,
        props: Object.fromEntries(
          Object.entries(f.properties ?? {}).filter(([k]) => !ds.computed?.includes(k))
        ),
        version: (f as Feature).version
      })
  }, [selection, ds.features, ds.computed, p.source])

  if (!p.source)
    return (
      <div className="ab-placeholder">
        {tx('Pilih dataset yang dapat diedit', 'Choose an editable dataset')}
      </div>
    )
  if (ds.status !== 'ready') return <Status status={ds.status} error={ds.error} source={p.source} />
  if (!canEdit)
    return (
      <div className="ab-placeholder">
        {tx(
          'Anda hanya punya akses lihat ke dataset ini',
          'You only have view access to this dataset'
        )}
      </div>
    )

  const add = async () => {
    if (design) return
    const pt = await map()?.pick(
      tx('Klik peta untuk menempatkan titik baru', 'Click the map to place a new point')
    )
    if (!pt) return
    select(null)
    setMsg(null)
    setDraft({
      id: crypto.randomUUID(),
      isNew: true,
      geometry: { type: 'Point', coordinates: pt },
      props: Object.fromEntries(cols.map((c) => [c, null]))
    })
  }

  const save = async (del = false) => {
    if (!draft) return
    if (
      del &&
      !(await confirmDialog({
        title: tx('Hapus fitur ini?', 'Delete this feature?'),
        message: tx(
          'Fitur dihapus dari dataset untuk semua pengguna.',
          'The feature is removed from the dataset for everyone.'
        ),
        confirmLabel: tx('Hapus', 'Delete'),
        danger: true
      }))
    )
      return
    setBusy(true)
    setMsg(null)
    try {
      const op = del
        ? { op: 'delete', id: draft.id, base_version: draft.version }
        : {
            op: 'upsert',
            id: draft.id,
            base_version: draft.isNew ? undefined : draft.version,
            geometry: draft.geometry,
            properties: draft.props
          }
      const { results } = await send<{ results: OpResult[] }>(
        'POST',
        `/api/assets/${target}/sync`,
        { ops: [op] }
      )
      const r = results[0]
      if (r?.status !== 'ok')
        throw new Error(
          r?.message ||
            (r?.status === 'conflict'
              ? tx(
                  'Fitur telah diubah orang lain; muat ulang.',
                  'Someone else changed this feature; reload.'
                )
              : tx('Ditolak oleh kebijakan akses', 'Rejected by the access policy'))
        )
      await reload(p.source)
      setMsg({
        ok: true,
        text: del ? tx('Fitur dihapus', 'Feature deleted') : tx('Tersimpan', 'Saved')
      })
      if (del) {
        setDraft(null)
        select(null)
      } else {
        setDraft((d) => (d ? { ...d, isNew: false } : d))
        select({ source: p.source, id: draft.id })
      }
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const typeOf = (c: string) => ds.fields.find((f) => f.name === c)?.type ?? 'string'

  return (
    <div className="ab-editor">
      <div className="ab-editor-bar">
        {p.allowAdd !== false && (
          <button className="gh-btn small" onClick={() => void add()} disabled={busy}>
            <Plus size={14} strokeWidth={1.75} /> {tx('Tambah titik', 'Add point')}
          </button>
        )}
        {draft && (
          <span className="ab-muted">
            <MapPin size={13} strokeWidth={1.75} />{' '}
            {draft.isNew
              ? tx('Fitur baru', 'New feature')
              : tx('Mengedit fitur', 'Editing feature')}
          </span>
        )}
      </div>
      {msg && <div className={`ab-msg ${msg.ok ? '' : 'err'}`}>{msg.text}</div>}
      {!draft ? (
        <div className="ab-placeholder">
          <MousePointerClick size={18} strokeWidth={1.5} />
          {p.allowAdd !== false
            ? tx(
                'Pilih fitur untuk diedit atau tambah titik baru',
                'Select a feature to edit or add a new point'
              )
            : tx('Pilih fitur untuk diedit', 'Select a feature to edit')}
        </div>
      ) : (
        <form
          className="ab-editor-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {cols.map((c) => {
            const t = typeOf(c)
            const v = draft.props[c]
            const set = (nv: unknown) => setDraft({ ...draft, props: { ...draft.props, [c]: nv } })
            return (
              <label key={c} className={t === 'boolean' ? 'check' : ''}>
                <span>{c}</span>
                {t === 'boolean' ? (
                  <input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} />
                ) : t === 'number' ? (
                  <input
                    className="ab-input"
                    type="number"
                    step="any"
                    value={v === null || v === undefined ? '' : String(v)}
                    onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))}
                  />
                ) : t === 'date' ? (
                  <input
                    className="ab-input"
                    type="date"
                    value={typeof v === 'string' ? v.slice(0, 10) : ''}
                    onChange={(e) => set(e.target.value || null)}
                  />
                ) : (
                  <input
                    className="ab-input"
                    value={v === null || v === undefined ? '' : String(v)}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
              </label>
            )
          })}
          <div className="ab-editor-actions">
            {!draft.isNew && p.allowDelete !== false && (
              <button
                type="button"
                className="gh-btn ghost small"
                onClick={() => void save(true)}
                disabled={busy}
              >
                <Trash2 size={14} strokeWidth={1.75} /> {tx('Hapus', 'Delete')}
              </button>
            )}
            <span className="push" />
            <button
              type="button"
              className="gh-btn ghost small"
              onClick={() => (setDraft(null), select(null))}
              disabled={busy}
            >
              {tx('Batal', 'Cancel')}
            </button>
            <button type="submit" className="gh-btn small" disabled={busy}>
              <Save size={14} strokeWidth={1.75} />{' '}
              {busy ? tx('Menyimpan…', 'Saving…') : tx('Simpan', 'Save')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Export

function download(name: string, type: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ExportWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { rows, fields, status, error, asset, filtered } = useRows(p.source, {
    followMap: p.followMap
  })
  const st = Status({ status, error, source: p.source })
  if (st) return st
  const base = (asset?.title || 'data').replace(/[^\w-]+/g, '_')
  const csv = () => {
    const cols = fields.map((f) => f.name)
    const esc = (v: unknown) => {
      const s =
        v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const lines = [[...cols, 'longitude', 'latitude'].join(',')]
    for (const f of rows) {
      const c = f.geometry?.type === 'Point' ? (f.geometry.coordinates as number[]) : []
      lines.push([...cols.map((k) => esc(f.properties?.[k])), c[0] ?? '', c[1] ?? ''].join(','))
    }
    download(`${base}.csv`, 'text/csv;charset=utf-8', '﻿' + lines.join('\n'))
  }
  const geojson = () =>
    download(
      `${base}.geojson`,
      'application/geo+json',
      JSON.stringify({ type: 'FeatureCollection', features: rows })
    )
  return (
    <div className="ab-export">
      <span className="ab-muted">
        {filtered
          ? tx('{n} fitur (tersaring)', '{n} features (filtered)', { n: rows.length })
          : tx('{n} fitur', '{n} features', { n: rows.length })}
      </span>
      <div className="ab-export-btns">
        {p.csv !== false && (
          <button className="gh-btn ghost small" onClick={csv}>
            <Download size={14} strokeWidth={1.75} /> CSV
          </button>
        )}
        {p.geojson !== false && (
          <button className="gh-btn ghost small" onClick={geojson}>
            <Download size={14} strokeWidth={1.75} /> GeoJSON
          </button>
        )}
      </div>
    </div>
  )
}
