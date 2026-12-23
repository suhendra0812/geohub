// Small form controls used by widget settings panels.
import { ChevronDown } from 'lucide-react'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { isTable, searchAssets } from '../services/api'
import type { PortalAsset } from '../types/portal'
import { useDataset, type FieldType } from './data'
import { isHostedDataset, layerSourceId, loadMap, parseLayerSource } from './layerSource'
import { PALETTES } from './palette'
import type { AppConfig } from './types'
import { tx } from '../i18n'

export const AppConfigCtx = createContext<AppConfig | null>(null)
export const useAppConfig = () => useContext(AppConfigCtx)

let datasetCache: Promise<PortalAsset[]> | null = null
export function useDatasetOptions(): PortalAsset[] {
  const [list, setList] = useState<PortalAsset[]>([])
  useEffect(() => {
    datasetCache ??= searchAssets({ type: 'dataset', limit: 200, sort: 'title' })
      .then((r) => r.items.filter((a) => !isTable(a)))
      .catch(() => {
        datasetCache = null
        return []
      })
    void datasetCache.then(setList)
  }, [])
  return list
}
export const invalidateDatasetOptions = () => {
  datasetCache = null
  mapLayerCache = null
}

export interface MapLayerOption {
  mapId: string
  title: string
  layers: { id: string; name: string }[]
}
let mapLayerCache: Promise<MapLayerOption[]> | null = null
/** Saved maps with at least one dataset layer, for picking a layer as a data source. Loads (one request per map) only once `enabled`. */
export function useMapLayerOptions(enabled = true): MapLayerOption[] {
  const [list, setList] = useState<MapLayerOption[]>([])
  useEffect(() => {
    if (!enabled) return
    mapLayerCache ??= searchAssets({ type: 'map', limit: 200, sort: 'title' })
      .then((r) =>
        Promise.allSettled(
          r.items.map((a) =>
            loadMap(a.id).then((m) => ({
              mapId: a.id,
              title: a.title,
              layers: m.layers.filter(isHostedDataset).map((l) => ({ id: l.id, name: l.name }))
            }))
          )
        )
      )
      .then((rs) =>
        rs.flatMap((x) => (x.status === 'fulfilled' && x.value.layers.length ? [x.value] : []))
      )
      .catch(() => {
        mapLayerCache = null
        return []
      })
    void mapLayerCache.then(setList)
  }, [enabled])
  return list
}

export function Row({
  label,
  hint,
  children
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <label className="ab-field">
      <span className="ab-field-label">{label}</span>
      {children}
      {hint && <span className="ab-field-hint">{hint}</span>}
    </label>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="ab-sec" open>
      <summary>
        {title}
        <ChevronDown size={14} strokeWidth={2} aria-hidden />
      </summary>
      <div className="ab-sec-body">{children}</div>
    </details>
  )
}

export function Text({
  label,
  value,
  onChange,
  placeholder,
  multiline,
  hint
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  multiline?: boolean
  hint?: ReactNode
}) {
  return (
    <Row label={label} hint={hint}>
      {multiline ? (
        <textarea
          className="ab-input"
          rows={6}
          value={value ?? ''}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          className="ab-input"
          value={value ?? ''}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Row>
  )
}

export function Num({
  label,
  value,
  onChange,
  min,
  max,
  step,
  placeholder
}: {
  label: string
  value: number | null | undefined
  onChange: (v: number | null) => void
  min?: number
  max?: number
  step?: number
  placeholder?: string
}) {
  return (
    <Row label={label}>
      <input
        className="ab-input"
        type="number"
        value={value ?? ''}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      />
    </Row>
  )
}

export function Pick<T extends string>({
  label,
  value,
  onChange,
  options,
  hint
}: {
  label: string
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  hint?: ReactNode
}) {
  return (
    <Row label={label} hint={hint}>
      <select className="ab-input" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  )
}

export function Seg<T extends string>({
  label,
  value,
  onChange,
  options
}: {
  label: string
  value: T
  onChange: (v: T) => void
  options: { value: T; label: ReactNode; title?: string }[]
}) {
  return (
    <div className="ab-field">
      <span className="ab-field-label">{label}</span>
      <div className="ab-seg" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            title={o.title}
            className={value === o.value ? 'active' : ''}
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Toggle({
  label,
  value,
  onChange,
  hint
}: {
  label: string
  value: boolean
  onChange: (v: boolean) => void
  hint?: ReactNode
}) {
  return (
    <label className="ab-toggle">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={!!value}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )
}

export function Color({
  label,
  value,
  onChange
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <Row label={label}>
      <span className="ab-color">
        <input
          type="color"
          value={value || PALETTES.light[0]}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          className="ab-input"
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
        />
      </span>
    </Row>
  )
}

export function SourcePick({
  value,
  onChange,
  label = tx('Sumber data', 'Data source')
}: {
  value: string
  onChange: (v: string) => void
  label?: string
}) {
  const list = useDatasetOptions()
  // Map layers load on first open of the picker, or right away when a layer is the current value.
  const [open, setOpen] = useState(false)
  const maps = useMapLayerOptions(open || !!parseLayerSource(value ?? ''))
  const known =
    list.some((a) => a.id === value) ||
    maps.some((m) => m.layers.some((l) => layerSourceId(m.mapId, l.id) === value))
  return (
    <Row label={label}>
      <select
        className="ab-input"
        value={value ?? ''}
        onFocus={() => setOpen(true)}
        onMouseDown={() => setOpen(true)}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{tx('— pilih sumber data —', '— choose data source —')}</option>
        <optgroup label={tx('Dataset', 'Datasets')}>
          {list.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
        </optgroup>
        {maps.map((m) => (
          <optgroup key={m.mapId} label={tx('Peta: {t}', 'Map: {t}', { t: m.title })}>
            {m.layers.map((l) => (
              <option key={l.id} value={layerSourceId(m.mapId, l.id)}>
                {l.name}
              </option>
            ))}
          </optgroup>
        ))}
        {value && !known && (
          <option value={value}>{tx('(sumber tidak tersedia)', '(source unavailable)')}</option>
        )}
      </select>
    </Row>
  )
}

const TYPE_HINT: Record<FieldType, string> = {
  number: '123',
  string: 'Aa',
  date: 'tgl',
  boolean: 'y/n'
}

export function FieldPick({
  source,
  value,
  onChange,
  label = tx('Kolom', 'Field'),
  types,
  allowEmpty = true,
  emptyLabel = tx('— tidak ada —', '— none —')
}: {
  source: string
  value: string
  onChange: (v: string) => void
  label?: string
  types?: FieldType[]
  allowEmpty?: boolean
  emptyLabel?: string
}) {
  const ds = useDataset(source)
  const fields = ds.fields.filter((f) => !types || types.includes(f.type))
  return (
    <Row label={label}>
      <select
        className="ab-input"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        disabled={!source}
      >
        {allowEmpty && <option value="">{emptyLabel}</option>}
        {fields.map((f) => (
          <option key={f.name} value={f.name}>
            {f.name} · {TYPE_HINT[f.type]}
          </option>
        ))}
      </select>
    </Row>
  )
}

export function FieldsPick({
  source,
  value,
  onChange,
  label = tx('Kolom', 'Fields'),
  hint = tx('Kosong = semua kolom', 'Empty = all fields')
}: {
  source: string
  value: string[]
  onChange: (v: string[]) => void
  label?: string
  hint?: string
}) {
  const ds = useDataset(source)
  const sel = new Set(value ?? [])
  return (
    <div className="ab-field">
      <span className="ab-field-label">{label}</span>
      <div className="ab-chips">
        {ds.fields.map((f) => (
          <button
            key={f.name}
            type="button"
            className={sel.has(f.name) ? 'on' : ''}
            onClick={() =>
              onChange(
                sel.has(f.name) ? value.filter((x) => x !== f.name) : [...(value ?? []), f.name]
              )
            }
          >
            {f.name}
          </button>
        ))}
        {!ds.fields.length && (
          <span className="ab-field-hint">
            {source
              ? tx('Memuat kolom…', 'Loading fields…')
              : tx('Pilih sumber data dulu', 'Choose a data source first')}
          </span>
        )}
      </div>
      <span className="ab-field-hint">{hint}</span>
    </div>
  )
}

export const AGG_OPTIONS = [
  {
    value: 'count',
    get label() {
      return tx('Jumlah fitur', 'Feature count')
    }
  },
  {
    value: 'sum',
    get label() {
      return tx('Total (sum)', 'Total (sum)')
    }
  },
  {
    value: 'avg',
    get label() {
      return tx('Rata-rata', 'Average')
    }
  },
  {
    value: 'min',
    get label() {
      return tx('Minimum', 'Minimum')
    }
  },
  {
    value: 'max',
    get label() {
      return tx('Maksimum', 'Maximum')
    }
  },
  {
    value: 'distinct',
    get label() {
      return tx('Nilai unik', 'Distinct values')
    }
  }
] as const
