// App Builder runtime state: dataset cache, cross-widget filters, selection,
// shared map extent and a handle to the primary map. Every widget reads data
// through these hooks so filters/selections stay linked across the app.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { fetchAsset, fetchFeatures } from '../services/api'
import type { PortalAsset } from '../types/portal'
import type { Agg } from './types'
import { getLocale, tx } from '../i18n'
import { fetchLayerSource, parseLayerSource } from './layerSource'

export type FieldType = 'number' | 'string' | 'boolean' | 'date'
export interface FieldInfo {
  name: string
  type: FieldType
  distinct: number
}
export type Feature = GeoJSON.Feature<GeoJSON.Geometry | null, Record<string, unknown>> & {
  id?: string | number
  version?: number
}

export interface DatasetState {
  status: 'loading' | 'ready' | 'error'
  features: Feature[]
  fields: FieldInfo[]
  asset?: PortalAsset
  /** Calculated fields of a layer source: shown and filterable, never written back. */
  computed?: string[]
  error?: string
}

export interface Predicate {
  field: string
  op: 'eq' | 'in' | 'between' | 'contains' | 'gte' | 'lte'
  value: unknown
}
export interface FilterEntry {
  source: string
  preds: Predicate[]
}
export type BBox = [number, number, number, number]

export interface MapView {
  center: [number, number]
  zoom: number
  bearing?: number
  pitch?: number
}
export interface MapApi {
  flyTo: (view: Partial<MapView> & { center: [number, number] }) => void
  fitBounds: (b: BBox) => void
  getView: () => MapView
  /** Ask the user to click a location on the map; resolves null when cancelled. */
  pick: (hint: string) => Promise<[number, number] | null>
}

interface Ctx {
  datasets: Record<string, DatasetState>
  ensure: (id: string) => void
  reload: (id: string) => Promise<void>
  filters: Record<string, FilterEntry>
  setFilter: (widgetId: string, entry: FilterEntry | null) => void
  clearFilters: () => void
  selection: { source: string; id: string } | null
  select: (sel: { source: string; id: string } | null) => void
  extent: BBox | null
  setExtent: (b: BBox | null) => void
  hidden: Record<string, boolean>
  toggleHidden: (key: string, value?: boolean) => void
  basemap: string | null
  setBasemap: (id: string | null) => void
  registerMap: (api: MapApi | null) => void
  map: () => MapApi | null
  /** Edit mode in the builder: widgets render but app-level effects are muted. */
  design: boolean
}

const AppDataCtx = createContext<Ctx | null>(null)

// ---------------------------------------------------------------- pointer store
// Mouse coordinates change at 60 Hz; keep them out of React context.
let pointer: [number, number] | null = null
const pointerSubs = new Set<() => void>()
export function setPointer(p: [number, number] | null) {
  pointer = p
  pointerSubs.forEach((f) => f())
}
export function usePointer() {
  return useSyncExternalStore(
    (f) => (pointerSubs.add(f), () => pointerSubs.delete(f)),
    () => pointer
  )
}

// ---------------------------------------------------------------- schema

const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/

export function inferFields(features: Feature[]): FieldInfo[] {
  const stats = new Map<
    string,
    { n: number; s: number; b: number; d: number; vals: Set<unknown> }
  >()
  const sample = features.length > 2000 ? features.slice(0, 2000) : features
  for (const f of sample) {
    for (const [k, v] of Object.entries(f.properties ?? {})) {
      if (v === null || v === undefined || v === '') continue
      let st = stats.get(k)
      if (!st) stats.set(k, (st = { n: 0, s: 0, b: 0, d: 0, vals: new Set() }))
      if (typeof v === 'number') st.n++
      else if (typeof v === 'boolean') st.b++
      else if (typeof v === 'string' && DATE_RE.test(v)) st.d++
      else st.s++
      if (st.vals.size < 500) st.vals.add(v)
    }
  }
  return [...stats.entries()].map(([name, st]) => {
    const max = Math.max(st.n, st.s, st.b, st.d)
    const type: FieldType =
      max === st.n ? 'number' : max === st.d ? 'date' : max === st.b ? 'boolean' : 'string'
    return { name, type, distinct: st.vals.size }
  })
}

/** Best-guess fields for templates: a label, a category and a numeric measure. */
export function guessFields(fields: FieldInfo[]) {
  const label =
    fields.find((f) => f.type === 'string' && /name|nama|title|judul|label/i.test(f.name)) ??
    fields.find((f) => f.type === 'string')
  const category =
    fields.find((f) => f.type === 'string' && f !== label && f.distinct > 1 && f.distinct <= 24) ??
    fields.find((f) => (f.type === 'string' || f.type === 'boolean') && f.distinct <= 24)
  const number = fields.find((f) => f.type === 'number' && !/^(id|fid|objectid|gid)$/i.test(f.name))
  const date = fields.find((f) => f.type === 'date')
  return {
    label: label?.name ?? '',
    category: category?.name ?? '',
    number: number?.name ?? '',
    date: date?.name ?? ''
  }
}

// ---------------------------------------------------------------- geometry helpers

const bboxCache = new WeakMap<object, BBox | null>()
export function featureBBox(f: Feature): BBox | null {
  if (!f.geometry) return null
  const hit = bboxCache.get(f)
  if (hit !== undefined) return hit
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as number[]
      if (x < w) w = x
      if (x > e) e = x
      if (y < s) s = y
      if (y > n) n = y
    } else if (Array.isArray(c)) c.forEach(walk)
  }
  const g = f.geometry
  if (g.type === 'GeometryCollection')
    g.geometries.forEach((x) => 'coordinates' in x && walk(x.coordinates))
  else walk(g.coordinates)
  const out: BBox | null = w === Infinity ? null : [w, s, e, n]
  bboxCache.set(f, out)
  return out
}

export function collectionBBox(features: Feature[]): BBox | null {
  let out: BBox | null = null
  for (const f of features) {
    const b = featureBBox(f)
    if (!b) continue
    out = out
      ? [
          Math.min(out[0], b[0]),
          Math.min(out[1], b[1]),
          Math.max(out[2], b[2]),
          Math.max(out[3], b[3])
        ]
      : [...b]
  }
  return out
}

const intersects = (a: BBox, b: BBox) =>
  a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]

// ---------------------------------------------------------------- predicates

function test(p: Predicate, v: unknown): boolean {
  switch (p.op) {
    case 'eq':
      return String(v ?? '') === String(p.value ?? '')
    case 'in':
      return Array.isArray(p.value) && (p.value as unknown[]).map(String).includes(String(v ?? ''))
    case 'contains':
      return String(v ?? '')
        .toLowerCase()
        .includes(String(p.value ?? '').toLowerCase())
    case 'gte':
      return v !== null && v !== undefined && (v as number) >= (p.value as number)
    case 'lte':
      return v !== null && v !== undefined && (v as number) <= (p.value as number)
    case 'between': {
      const [a, b] = p.value as [unknown, unknown]
      if (v === null || v === undefined || v === '') return false
      return (
        (a === null || a === '' || (v as number) >= (a as number)) &&
        (b === null || b === '' || (v as number) <= (b as number))
      )
    }
  }
}

export const featureId = (f: Feature) => String(f.id ?? f.properties?.id ?? '')

// ---------------------------------------------------------------- provider

export function AppDataProvider({
  children,
  design = false
}: {
  children: ReactNode
  design?: boolean
}) {
  const [datasets, setDatasets] = useState<Record<string, DatasetState>>({})
  const inflight = useRef(new Set<string>())
  const [filters, setFilters] = useState<Record<string, FilterEntry>>({})
  const [selection, select] = useState<{ source: string; id: string } | null>(null)
  const [extent, setExtent] = useState<BBox | null>(null)
  const [hidden, setHidden] = useState<Record<string, boolean>>({})
  const [basemap, setBasemap] = useState<string | null>(null)
  const mapRef = useRef<MapApi | null>(null)

  const load = useCallback(async (id: string) => {
    inflight.current.add(id)
    setDatasets((d) => ({
      ...d,
      [id]: {
        ...(d[id] ?? { features: [], fields: [] }),
        status: d[id]?.status === 'ready' ? 'ready' : 'loading'
      }
    }))
    try {
      const ref = parseLayerSource(id)
      const { features, asset, computed } = ref
        ? await fetchLayerSource(id).then((r) => ({
            ...r,
            computed: (r.layer.expressions ?? []).map((e) => e.name)
          }))
        : await Promise.all([fetchAsset(id).catch(() => undefined), fetchFeatures(id)]).then(
            ([asset, fc]) => ({ asset, features: fc.features as Feature[], computed: undefined })
          )
      setDatasets((d) => ({
        ...d,
        [id]: { status: 'ready', features, fields: inferFields(features), asset, computed }
      }))
    } catch (e) {
      setDatasets((d) => ({
        ...d,
        [id]: { status: 'error', features: [], fields: [], error: (e as Error).message }
      }))
    } finally {
      inflight.current.delete(id)
    }
  }, [])

  const known = useRef(new Set<string>())
  const ensure = useCallback(
    (id: string) => {
      if (!id || known.current.has(id) || inflight.current.has(id)) return
      known.current.add(id)
      void load(id)
    },
    [load]
  )

  const setFilter = useCallback((wid: string, entry: FilterEntry | null) => {
    setFilters((f) => {
      if (!entry || entry.preds.length === 0) {
        if (!(wid in f)) return f
        const { [wid]: _, ...rest } = f // eslint-disable-line @typescript-eslint/no-unused-vars
        return rest
      }
      return { ...f, [wid]: entry }
    })
  }, [])

  const value = useMemo<Ctx>(
    () => ({
      datasets,
      ensure,
      reload: load,
      filters,
      setFilter,
      clearFilters: () => setFilters({}),
      selection,
      select,
      extent,
      setExtent,
      hidden,
      toggleHidden: (k, v) => setHidden((h) => ({ ...h, [k]: v ?? !h[k] })),
      basemap,
      setBasemap,
      registerMap: (api) => {
        mapRef.current = api
      },
      map: () => mapRef.current,
      design
    }),
    [datasets, ensure, load, filters, setFilter, selection, extent, hidden, basemap, design]
  )
  return <AppDataCtx.Provider value={value}>{children}</AppDataCtx.Provider>
}

export function useAppData(): Ctx {
  const c = useContext(AppDataCtx)
  if (!c) throw new Error('useAppData outside AppDataProvider')
  return c
}

const EMPTY: DatasetState = { status: 'loading', features: [], fields: [] }

export function useDataset(id: string | undefined): DatasetState {
  const { datasets, ensure } = useAppData()
  useEffect(() => {
    if (id) ensure(id)
  }, [id, ensure])
  if (!id) return { status: 'ready', features: [], fields: [] }
  return datasets[id] ?? EMPTY
}

/** Features of `source` after every other widget's filter (and optionally the map extent). */
export function useRows(
  source: string | undefined,
  opts: { exclude?: string; followMap?: boolean } = {}
) {
  const ds = useDataset(source)
  const { filters, extent } = useAppData()
  const rows = useMemo(
    () =>
      source
        ? filterRows(ds.features, filters, source, opts.exclude, opts.followMap ? extent : null)
        : [],
    [ds.features, filters, extent, source, opts.exclude, opts.followMap]
  )
  return { ...ds, rows, filtered: rows.length !== ds.features.length }
}

/** `features` of `source` that pass every filter (except widget `exclude`) and, if given, the extent. */
export function filterRows(
  features: Feature[],
  filters: Record<string, FilterEntry>,
  source: string,
  exclude?: string,
  ext?: BBox | null
): Feature[] {
  const active = Object.entries(filters).filter(([k, f]) => f.source === source && k !== exclude)
  if (!active.length && !ext) return features
  return features.filter((f) => {
    for (const [, entry] of active)
      for (const p of entry.preds) if (!test(p, f.properties?.[p.field])) return false
    if (ext) {
      const b = featureBBox(f)
      if (!b || !intersects(b, ext)) return false
    }
    return true
  })
}

// ---------------------------------------------------------------- aggregation

export function aggregate(rows: Feature[], agg: Agg, field?: string): number {
  if (agg === 'count' || !field) return rows.length
  if (agg === 'distinct') return new Set(rows.map((r) => r.properties?.[field])).size
  let n = 0,
    sum = 0,
    min = Infinity,
    max = -Infinity
  for (const r of rows) {
    const v = Number(r.properties?.[field])
    if (r.properties?.[field] === null || r.properties?.[field] === '' || Number.isNaN(v)) continue
    n++
    sum += v
    if (v < min) min = v
    if (v > max) max = v
  }
  if (!n) return 0
  return agg === 'sum' ? sum : agg === 'avg' ? sum / n : agg === 'min' ? min : max
}

export function groupRows(
  rows: Feature[],
  by: string,
  bucket?: 'day' | 'month' | 'year'
): Map<string, Feature[]> {
  const m = new Map<string, Feature[]>()
  for (const r of rows) {
    let k = r.properties?.[by]
    if (bucket && typeof k === 'string')
      k = bucket === 'year' ? k.slice(0, 4) : bucket === 'month' ? k.slice(0, 7) : k.slice(0, 10)
    const key = k === null || k === undefined || k === '' ? EMPTY_LABEL() : String(k)
    const list = m.get(key)
    if (list) list.push(r)
    else m.set(key, [r])
  }
  return m
}

/** Group label for empty values and for the tail beyond a category limit (current UI language). */
export const EMPTY_LABEL = () => tx('(kosong)', '(empty)')
export const OTHER_LABEL = () => tx('Lainnya', 'Other')

export function formatNumber(v: number, decimals?: number, compact = false): string {
  if (!Number.isFinite(v)) return '–'
  const d = decimals ?? (Math.abs(v) >= 100 || Number.isInteger(v) ? 0 : 2)
  return new Intl.NumberFormat(
    getLocale(),
    compact
      ? { notation: 'compact', maximumFractionDigits: 1 }
      : { maximumFractionDigits: d, minimumFractionDigits: d }
  ).format(v)
}

export function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '–'
  if (typeof v === 'number') return formatNumber(v)
  if (typeof v === 'boolean') return v ? tx('Ya', 'Yes') : tx('Tidak', 'No')
  if (typeof v === 'string' && DATE_RE.test(v)) {
    const d = new Date(v)
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString(getLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
  }
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}
