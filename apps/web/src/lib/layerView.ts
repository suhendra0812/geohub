/**
 * Layer "view" pipeline for Map Studio: field metadata and formatting,
 * calculated fields, filters, label/pop-up templates, symbology
 * (single / unique values / graduated) and legends.
 *
 * Hosted and imported layers are GeoJSON in memory, so the pipeline runs
 * client-side and hands MapLibre a prepared FeatureCollection whose
 * features carry a few internal properties:
 *   __fid   index into layer.data.features (pop-ups, table, highlight)
 *   __label label text (template already rendered)
 *   __c     category value for unique-value symbology
 *   __v     numeric value for graduated symbology
 */
import type {
  ClassBreak,
  DatasetFieldSchema,
  FieldFormat,
  FilterCondition,
  FilterOp,
  LayerFilter,
  LayerItem,
  LayerLabels,
  LayerPopup,
  LayerRenderer,
  UniqueClass
} from '../types/map'
import { compileExpression } from './layerExpr'
import { getLocale, tx } from '../i18n'

export type FieldType = 'number' | 'string' | 'date' | 'boolean'

export interface FieldInfo {
  name: string
  alias: string
  type: FieldType
  computed: boolean
  visible: boolean
  format: FieldFormat
  /** schema data type, when known */
  dataType?: string
}

const INTERNAL = /^__/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/

/* ------------------------------------------------------------------ */
/* fields                                                              */
/* ------------------------------------------------------------------ */

function schemaType(t?: string): FieldType | null {
  if (!t) return null
  if (t === 'integer' || t === 'decimal' || t === 'number' || t === 'double' || t === 'float')
    return 'number'
  if (t === 'boolean') return 'boolean'
  if (t === 'date' || t === 'datetime' || t === 'timestamp') return 'date'
  if (t === 'text' || t === 'string') return 'string'
  return null
}

function sniffType(values: unknown[]): FieldType {
  let n = 0
  let num = 0
  let date = 0
  let bool = 0
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue
    n++
    if (typeof v === 'number') num++
    else if (typeof v === 'boolean') bool++
    else if (typeof v === 'string' && ISO_DATE.test(v)) date++
    if (n >= 200) break
  }
  if (!n) return 'string'
  if (num === n) return 'number'
  if (bool === n) return 'boolean'
  if (date === n) return 'date'
  return 'string'
}

const fieldCache = new WeakMap<object, { key: string; out: FieldInfo[] }>()

/** All fields of a layer (source + calculated), in display order, with alias/format/visibility applied. */
export function layerFields(layer: LayerItem): FieldInfo[] {
  const anchor = (layer.data ?? layer) as object
  const key = JSON.stringify([layer.schema, layer.fields, layer.expressions])
  const hit = fieldCache.get(anchor)
  if (hit && hit.key === key) return hit.out

  const feats = layer.data?.features ?? []
  const names: string[] = []
  const seen = new Set<string>()
  const push = (n: string) => {
    if (!seen.has(n) && !INTERNAL.test(n)) {
      seen.add(n)
      names.push(n)
    }
  }
  ;(layer.schema ?? []).forEach((s) => push(s.name))
  for (let i = 0; i < Math.min(feats.length, 500); i++)
    Object.keys(feats[i].properties ?? {}).forEach(push)

  const bySchema = new Map<string, DatasetFieldSchema>((layer.schema ?? []).map((s) => [s.name, s]))
  const settings = new Map((layer.fields ?? []).map((f) => [f.name, f]))
  const sample = feats.slice(0, 300)

  const infos: FieldInfo[] = names.map((name) => {
    const s = bySchema.get(name)
    const set = settings.get(name)
    const type = schemaType(s?.dataType) ?? sniffType(sample.map((f) => f.properties?.[name]))
    return {
      name,
      alias: set?.alias || s?.alias || name,
      type,
      computed: false,
      // system fields (_collected_at, _gps_accuracy_m, …) start hidden
      visible: set?.visible ?? !name.startsWith('_'),
      format: set?.format ?? { kind: 'auto' },
      dataType: s?.dataType
    }
  })
  for (const e of layer.expressions ?? []) {
    if (seen.has(e.name)) continue
    const set = settings.get(e.name)
    infos.push({
      name: e.name,
      alias: set?.alias || e.alias || e.name,
      type: e.type,
      computed: true,
      visible: set?.visible !== false,
      format: set?.format ?? { kind: 'auto' }
    })
  }
  // Explicit order from field settings first, the rest keep source order.
  const order = new Map((layer.fields ?? []).map((f, i) => [f.name, i]))
  const out = infos
    .map((f, i) => ({ f, i }))
    .sort((a, b) => (order.get(a.f.name) ?? 1e6 + a.i) - (order.get(b.f.name) ?? 1e6 + b.i))
    .map((x) => x.f)
  fieldCache.set(anchor, { key, out })
  return out
}

/* ------------------------------------------------------------------ */
/* formatting                                                          */
/* ------------------------------------------------------------------ */

const YEAR_WORD = /^(tahun|thn|year|yr)$/i
/** A year is a number, but nobody writes 2,019. Told by the field's name and a plausible value. */
function isYear(n: number, info?: Partial<Pick<FieldInfo, 'name' | 'alias'>>): boolean {
  if (!Number.isInteger(n) || n < 1000 || n > 2999) return false
  return [info?.name, info?.alias].some((s) =>
    s
      ?.replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/[^A-Za-z]+/)
      .some((word) => YEAR_WORD.test(word))
  )
}

/** Whether a number is written with a thousands separator: the setting, else all but years. */
export const usesSeparator = (v: unknown, info: Partial<FieldInfo>) =>
  info.format?.separator ?? !((info.format?.kind ?? 'auto') === 'auto' && isYear(Number(v), info))

export function formatValue(
  v: unknown,
  info?: Pick<FieldInfo, 'type' | 'format'> & Partial<Pick<FieldInfo, 'name' | 'alias'>>
): string {
  if (v === null || v === undefined || v === '') return '—'
  const fmt = info?.format ?? { kind: 'auto' as const }
  const pre = fmt.prefix ?? ''
  const suf = fmt.suffix ?? ''
  const kind =
    fmt.kind === 'auto'
      ? info?.type === 'number'
        ? 'number'
        : info?.type === 'date'
          ? 'date'
          : 'text'
      : fmt.kind
  const asNum = typeof v === 'number' ? v : Number(v)
  switch (kind) {
    case 'number':
    case 'percent':
    case 'currency': {
      if (!Number.isFinite(asNum)) return pre + String(v) + suf
      const d = fmt.decimals
      const base = kind === 'percent' ? asNum * 100 : asNum
      const opts: Intl.NumberFormatOptions = {
        useGrouping: usesSeparator(asNum, { ...info, format: fmt }),
        ...(d !== undefined
          ? { minimumFractionDigits: d, maximumFractionDigits: d }
          : { maximumFractionDigits: Math.abs(base) < 10 ? 3 : 2 })
      }
      const s =
        kind === 'currency'
          ? `Rp ${base.toLocaleString(getLocale(), { ...opts, ...(d === undefined ? { maximumFractionDigits: 0 } : {}) })}`
          : base.toLocaleString(getLocale(), opts)
      return pre + s + (kind === 'percent' ? '%' : '') + suf
    }
    case 'date':
    case 'datetime': {
      const d = new Date(typeof v === 'number' ? v : String(v))
      if (Number.isNaN(d.getTime())) return pre + String(v) + suf
      const hasTime =
        kind === 'datetime' ||
        (fmt.kind === 'auto' &&
          typeof v === 'string' &&
          /T\d{2}:\d{2}/.test(v) &&
          !/T00:00(:00)?/.test(v))
      return (
        pre +
        d.toLocaleString(
          getLocale(),
          hasTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }
        ) +
        suf
      )
    }
    default:
      if (typeof v === 'boolean') return pre + (v ? tx('Ya', 'Yes') : tx('Tidak', 'No')) + suf
      if (typeof v === 'object') return pre + JSON.stringify(v) + suf
      return pre + String(v) + suf
  }
}

/** Render "{field}" placeholders with formatted values ("{field:raw}" for the raw value). */
export function renderTemplate(
  tpl: string,
  props: Record<string, unknown>,
  fields: FieldInfo[]
): string {
  if (!tpl) return ''
  const byName = new Map(fields.map((f) => [f.name, f]))
  return tpl.replace(/\{([^{}:]+?)(:raw)?\}/g, (_, name: string, raw?: string) => {
    const key = name.trim()
    const v = props[key]
    if (raw) return v === null || v === undefined ? '' : String(v)
    const info = byName.get(key)
    const s = formatValue(v, info)
    return s === '—' ? '' : s
  })
}

/* ------------------------------------------------------------------ */
/* calculated fields + filter                                          */
/* ------------------------------------------------------------------ */

export interface ViewFeature {
  feature: GeoJSON.Feature
  /** index into layer.data.features */
  index: number
  /** properties incl. calculated fields */
  props: Record<string, unknown>
}

const viewCache = new WeakMap<object, { key: string; all: ViewFeature[]; shown: ViewFeature[] }>()

function withExpressions(layer: LayerItem): ViewFeature[] {
  const feats = layer.data?.features ?? []
  const exprs = (layer.expressions ?? [])
    .map((e) => {
      try {
        return { name: e.name, type: e.type, fn: compileExpression(e.expression) }
      } catch {
        return null
      }
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
  return feats.map((feature, index) => {
    const props: Record<string, unknown> = { ...(feature.properties ?? {}) }
    for (const e of exprs) {
      let v = e.fn({ props, geometry: feature.geometry })
      if (e.type === 'number' && v !== null && typeof v !== 'number')
        v = Number.isFinite(Number(v)) ? Number(v) : null
      else if (e.type === 'string' && v !== null) v = String(v)
      else if (e.type === 'boolean' && v !== null) v = !!v
      props[e.name] = v
    }
    return { feature, index, props }
  })
}

const lc = (v: unknown) => (v === null || v === undefined ? '' : String(v)).toLowerCase()
const isEmpty = (v: unknown) => v === null || v === undefined || v === ''

function cmp(a: unknown, b: string, type: FieldType): number {
  if (type === 'number') return Number(a) - Number(b)
  if (type === 'date') return new Date(String(a)).getTime() - new Date(b).getTime()
  return lc(a).localeCompare(b.toLowerCase())
}

export function testCondition(
  c: FilterCondition,
  props: Record<string, unknown>,
  type: FieldType
): boolean {
  const v = props[c.field]
  const val = c.value ?? ''
  switch (c.op) {
    case 'empty':
      return isEmpty(v)
    case 'not_empty':
      return !isEmpty(v)
    case 'eq':
      return type === 'string' || type === 'boolean'
        ? lc(v) === val.toLowerCase()
        : !isEmpty(v) && cmp(v, val, type) === 0
    case 'ne':
      return type === 'string' || type === 'boolean'
        ? lc(v) !== val.toLowerCase()
        : isEmpty(v) || cmp(v, val, type) !== 0
    case 'gt':
      return !isEmpty(v) && cmp(v, val, type) > 0
    case 'gte':
      return !isEmpty(v) && cmp(v, val, type) >= 0
    case 'lt':
      return !isEmpty(v) && cmp(v, val, type) < 0
    case 'lte':
      return !isEmpty(v) && cmp(v, val, type) <= 0
    case 'between':
      return !isEmpty(v) && cmp(v, val, type) >= 0 && cmp(v, c.value2 ?? '', type) <= 0
    case 'contains':
      return lc(v).includes(val.toLowerCase())
    case 'not_contains':
      return !lc(v).includes(val.toLowerCase())
    case 'starts':
      return lc(v).startsWith(val.toLowerCase())
    case 'ends':
      return lc(v).endsWith(val.toLowerCase())
    case 'in':
    case 'not_in': {
      const set = new Set(splitList(val).map((s) => s.toLowerCase()))
      const hit = set.has(lc(v))
      return c.op === 'in' ? hit : !hit
    }
  }
  return true
}

export const splitList = (s: string) =>
  s
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean)

export function filterActive(f?: LayerFilter): boolean {
  return !!f && f.enabled && f.conditions.some((c) => c.field)
}

function passes(
  filter: LayerFilter | undefined,
  props: Record<string, unknown>,
  types: Map<string, FieldType>
): boolean {
  if (!filterActive(filter)) return true
  const conds = filter!.conditions.filter((c) => c.field)
  const test = (c: FilterCondition) => testCondition(c, props, types.get(c.field) ?? 'string')
  return filter!.match === 'any' ? conds.some(test) : conds.every(test)
}

/** Features with calculated fields; `shown` respects the layer filter. Cached per data + config. */
export function layerFeatures(layer: LayerItem): { all: ViewFeature[]; shown: ViewFeature[] } {
  const anchor = (layer.data ?? layer) as object
  const key = JSON.stringify([layer.expressions, layer.filter])
  const hit = viewCache.get(anchor)
  if (hit && hit.key === key) return hit
  const all = withExpressions(layer)
  const types = new Map(layerFields(layer).map((f) => [f.name, f.type]))
  const shown = filterActive(layer.filter)
    ? all.filter((vf) => passes(layer.filter, vf.props, types))
    : all
  const out = { key, all, shown }
  viewCache.set(anchor, out)
  return out
}

/** Distinct values of a field (with counts), most frequent first. */
export function distinctValues(
  layer: LayerItem,
  field: string,
  limit = 200
): { value: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const vf of layerFeatures(layer).all) {
    const v = vf.props[field]
    const k = isEmpty(v) ? '' : String(v)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, limit)
}

export function numericValues(layer: LayerItem, field: string): number[] {
  const out: number[] = []
  for (const vf of layerFeatures(layer).all) {
    const v = vf.props[field]
    if (isEmpty(v)) continue
    const n = typeof v === 'number' ? v : Number(v)
    if (Number.isFinite(n)) out.push(n)
  }
  return out
}

/* ------------------------------------------------------------------ */
/* colour ramps & palettes                                             */
/* ------------------------------------------------------------------ */

export const PALETTES: Record<string, { name: string; colors: string[] }> = {
  vivid: {
    name: 'Vivid',
    colors: [
      '#2563eb',
      '#f97316',
      '#16a34a',
      '#dc2626',
      '#9333ea',
      '#0891b2',
      '#ca8a04',
      '#db2777',
      '#4b5563',
      '#65a30d',
      '#7c3aed',
      '#0d9488'
    ]
  },
  tableau: {
    name: 'Tableau',
    colors: [
      '#4e79a7',
      '#f28e2b',
      '#e15759',
      '#76b7b2',
      '#59a14f',
      '#edc948',
      '#b07aa1',
      '#ff9da7',
      '#9c755f',
      '#bab0ac'
    ]
  },
  pastel: {
    name: 'Pastel',
    colors: [
      '#8dd3c7',
      '#ffffb3',
      '#bebada',
      '#fb8072',
      '#80b1d3',
      '#fdb462',
      '#b3de69',
      '#fccde5',
      '#d9d9d9',
      '#bc80bd',
      '#ccebc5',
      '#ffed6f'
    ]
  },
  earth: {
    name: 'Earth',
    colors: [
      '#8c510a',
      '#bf812d',
      '#dfc27d',
      '#80cdc1',
      '#35978f',
      '#01665e',
      '#543005',
      '#c7eae5',
      '#f6e8c3',
      '#003c30'
    ]
  },
  bold: {
    name: 'Bold',
    colors: [
      '#e41a1c',
      '#377eb8',
      '#4daf4a',
      '#984ea3',
      '#ff7f00',
      '#a65628',
      '#f781bf',
      '#999999',
      '#ffff33'
    ]
  }
}

export const RAMPS: Record<string, { name: string; colors: string[] }> = {
  blues: {
    get name() {
      return tx('Biru', 'Blues')
    },
    colors: ['#eff6ff', '#bfdbfe', '#60a5fa', '#2563eb', '#1e3a8a']
  },
  greens: {
    get name() {
      return tx('Hijau', 'Greens')
    },
    colors: ['#f0fdf4', '#bbf7d0', '#4ade80', '#16a34a', '#14532d']
  },
  oranges: {
    get name() {
      return tx('Oranye', 'Oranges')
    },
    colors: ['#fff7ed', '#fed7aa', '#fb923c', '#ea580c', '#7c2d12']
  },
  reds: {
    get name() {
      return tx('Merah', 'Reds')
    },
    colors: ['#fef2f2', '#fecaca', '#f87171', '#dc2626', '#7f1d1d']
  },
  purples: {
    get name() {
      return tx('Ungu', 'Purples')
    },
    colors: ['#faf5ff', '#e9d5ff', '#c084fc', '#9333ea', '#581c87']
  },
  ylorrd: {
    get name() {
      return tx('Kuning–Merah', 'Yellow–Red')
    },
    colors: ['#ffffcc', '#fed976', '#fd8d3c', '#e31a1c', '#800026']
  },
  viridis: { name: 'Viridis', colors: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'] },
  magma: { name: 'Magma', colors: ['#000004', '#51127c', '#b73779', '#fc8961', '#fcfdbf'] },
  rdylgn: {
    get name() {
      return tx('Merah–Hijau', 'Red–Green')
    },
    colors: ['#d7191c', '#fdae61', '#ffffbf', '#a6d96a', '#1a9641']
  },
  spectral: {
    get name() {
      return tx('Spektral', 'Spectral')
    },
    colors: ['#9e0142', '#f46d43', '#fee08b', '#abdda4', '#3288bd', '#5e4fa2']
  },
  rdbu: {
    get name() {
      return tx('Merah–Biru', 'Red–Blue')
    },
    colors: ['#b2182b', '#ef8a62', '#f7f7f7', '#67a9cf', '#2166ac']
  }
}

const hex = (c: string) => {
  const m = c.replace('#', '')
  const v =
    m.length === 3
      ? m
          .split('')
          .map((x) => x + x)
          .join('')
      : m
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16))
}
const toHex = (rgb: number[]) =>
  '#' +
  rgb
    .map((x) =>
      Math.round(Math.max(0, Math.min(255, x)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')

export function rampColor(stops: string[], t: number): string {
  if (stops.length === 1) return stops[0]
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(x))
  const f = x - i
  const a = hex(stops[i])
  const b = hex(stops[i + 1])
  return toHex(a.map((v, k) => v + (b[k] - v) * f))
}

export function rampColors(ramp: string, n: number, reverse = false): string[] {
  const stops = [...(RAMPS[ramp]?.colors ?? RAMPS.blues.colors)]
  if (reverse) stops.reverse()
  if (n <= 1) return [rampColor(stops, 0.75)]
  return Array.from({ length: n }, (_, i) => rampColor(stops, i / (n - 1)))
}

export function paletteColor(palette: string | undefined, i: number): string {
  const p = PALETTES[palette ?? 'vivid'] ?? PALETTES.vivid
  return p.colors[i % p.colors.length]
}

/* ------------------------------------------------------------------ */
/* classification                                                      */
/* ------------------------------------------------------------------ */

function jenks(data: number[], k: number): number[] {
  // Fisher–Jenks on a sorted sample (≤ 1000 values) — returns k+1 bounds.
  const sorted = [...data].sort((a, b) => a - b)
  const step = Math.max(1, Math.floor(sorted.length / 1000))
  const v = sorted.filter((_, i) => i % step === 0)
  if (v[v.length - 1] !== sorted[sorted.length - 1]) v.push(sorted[sorted.length - 1])
  const n = v.length
  if (n <= k) return [...new Set(v)]
  const lower: number[][] = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(0))
  const vari: number[][] = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(Infinity))
  for (let j = 1; j <= k; j++) {
    lower[1][j] = 1
    vari[1][j] = 0
  }
  for (let l = 2; l <= n; l++) {
    let s1 = 0
    let s2 = 0
    let w = 0
    let va = 0
    for (let m = 1; m <= l; m++) {
      const i3 = l - m + 1
      const val = v[i3 - 1]
      s2 += val * val
      s1 += val
      w++
      va = s2 - (s1 * s1) / w
      const i4 = i3 - 1
      if (i4 !== 0) {
        for (let j = 2; j <= k; j++) {
          if (vari[l][j] >= va + vari[i4][j - 1]) {
            lower[l][j] = i3
            vari[l][j] = va + vari[i4][j - 1]
          }
        }
      }
    }
    lower[l][1] = 1
    vari[l][1] = va
  }
  const bounds = new Array(k + 1).fill(0)
  bounds[k] = v[n - 1]
  bounds[0] = v[0]
  let c = n
  for (let j = k; j >= 2; j--) {
    const id = lower[c][j] - 2
    bounds[j - 1] = v[Math.max(0, id)]
    c = lower[c][j] - 1
  }
  return bounds
}

/** Class bounds (k+1 numbers, ascending) for the chosen method. */
export function classBounds(
  values: number[],
  method: 'equal' | 'quantile' | 'jenks',
  k: number
): number[] {
  if (!values.length) return [0, 1]
  const min = Math.min(...values)
  const max = Math.max(...values)
  if (min === max) return [min, max]
  if (method === 'equal')
    return Array.from({ length: k + 1 }, (_, i) => min + ((max - min) * i) / k)
  if (method === 'quantile') {
    const s = [...values].sort((a, b) => a - b)
    const q = Array.from(
      { length: k + 1 },
      (_, i) => s[Math.min(s.length - 1, Math.round((i / k) * (s.length - 1)))]
    )
    return [...new Set(q)]
  }
  return [...new Set(jenks(values, k))]
}

const nice = (n: number) => {
  const a = Math.abs(n)
  const d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : 4
  return Number(n.toFixed(d))
}

export function breaksFrom(
  bounds: number[],
  colors: string[],
  sizes?: [number, number]
): ClassBreak[] {
  const n = Math.max(1, bounds.length - 1)
  return Array.from({ length: n }, (_, i) => {
    const min = nice(bounds[i])
    const max = nice(bounds[i + 1] ?? bounds[i])
    return {
      min,
      max,
      label: `${min.toLocaleString(getLocale())} – ${max.toLocaleString(getLocale())}`,
      color: colors[Math.min(colors.length - 1, i)],
      ...(sizes
        ? { size: Number((sizes[0] + ((sizes[1] - sizes[0]) * i) / Math.max(1, n - 1)).toFixed(1)) }
        : {})
    }
  })
}

/** Build/refresh a renderer's classes from the data (used when field/method/ramp changes). */
export function autoRenderer(layer: LayerItem, r: LayerRenderer): LayerRenderer {
  if (r.type === 'unique' && r.field) {
    const vals = distinctValues(layer, r.field, 60).filter((v) => v.value !== '')
    const prev = new Map((r.classes ?? []).map((c) => [c.value, c]))
    const classes: UniqueClass[] = vals.slice(0, 24).map((v, i) => ({
      value: v.value,
      label: prev.get(v.value)?.label ?? v.value,
      color: paletteColor(r.palette, i)
    }))
    return { ...r, classes }
  }
  if (r.type === 'graduated' && r.field) {
    const values = numericValues(layer, r.field)
    const k = Math.max(2, Math.min(9, r.count ?? 5))
    const method = r.method ?? 'jenks'
    if (method === 'continuous' || method === 'manual') {
      if (method === 'manual' && r.breaks?.length) return r
      const min = values.length ? Math.min(...values) : 0
      const max = values.length ? Math.max(...values) : 1
      const bounds = method === 'continuous' ? [min, max] : classBounds(values, 'equal', k)
      const n = bounds.length - 1
      return {
        ...r,
        breaks: breaksFrom(
          bounds,
          rampColors(r.ramp ?? 'blues', method === 'continuous' ? 2 : n, r.reverse),
          [r.sizeMin ?? 4, r.sizeMax ?? 18]
        )
      }
    }
    const bounds = classBounds(values, method, k)
    return {
      ...r,
      breaks: breaksFrom(bounds, rampColors(r.ramp ?? 'blues', bounds.length - 1, r.reverse), [
        r.sizeMin ?? 4,
        r.sizeMax ?? 18
      ])
    }
  }
  return r
}

/* ------------------------------------------------------------------ */
/* labels & pop-ups (with legacy style.showLabels/labelField)          */
/* ------------------------------------------------------------------ */

export function layerLabels(layer: LayerItem): LayerLabels {
  if (layer.labels) return layer.labels
  const poly = layer.geometryType.includes('Polygon')
  const line = layer.geometryType.includes('Line')
  return {
    enabled: !!layer.style?.showLabels && !!layer.style?.labelField,
    template: layer.style?.labelField ? `{${layer.style.labelField}}` : '',
    size: 12,
    color: '#1f2937',
    haloColor: '#ffffff',
    haloWidth: 1.5,
    placement: line ? 'line' : poly ? 'center' : 'below'
  }
}

export function layerPopup(layer: LayerItem): LayerPopup {
  if (layer.popup) return layer.popup
  const fields = layerFields(layer)
  const title =
    fields.find((f) => /^(nama|name|title|judul|label)$/i.test(f.name)) ??
    fields.find((f) => f.type === 'string')
  return {
    enabled: true,
    title: title ? `{${title.name}}` : layer.name,
    mode: 'fields',
    text: '',
    showCoords: false
  }
}

export function layerRenderer(layer: LayerItem): LayerRenderer {
  return layer.renderer ?? { type: 'single' }
}

/* ------------------------------------------------------------------ */
/* render data + MapLibre paint                                        */
/* ------------------------------------------------------------------ */

const renderCache = new WeakMap<object, { key: string; fc: GeoJSON.FeatureCollection }>()

/** FeatureCollection handed to MapLibre: filtered, with calculated fields and internal render props. */
export function buildRenderData(layer: LayerItem): GeoJSON.FeatureCollection {
  const anchor = (layer.data ?? layer) as object
  const r = layerRenderer(layer)
  const lab = layerLabels(layer)
  const key = JSON.stringify([
    layer.expressions,
    layer.filter,
    r,
    lab.enabled && lab.template,
    layer.fields
  ])
  const hit = renderCache.get(anchor)
  if (hit && hit.key === key) return hit.fc

  const fields = layerFields(layer)
  const { shown } = layerFeatures(layer)
  const known =
    r.type === 'unique' && r.showOther === false
      ? new Set((r.classes ?? []).map((c) => c.value))
      : null
  const features: GeoJSON.Feature[] = []
  for (const vf of shown) {
    const props: Record<string, unknown> = { ...vf.props, __fid: vf.index }
    if (r.field && r.type === 'unique') {
      const v = vf.props[r.field]
      const c = isEmpty(v) ? '' : String(v)
      if (known && !known.has(c)) continue
      props.__c = c
    }
    if (r.field && r.type === 'graduated') {
      const v = vf.props[r.field]
      const n = isEmpty(v) ? NaN : Number(v)
      if (Number.isFinite(n)) props.__v = n
    }
    if (lab.enabled && lab.template) props.__label = renderTemplate(lab.template, vf.props, fields)
    // nested objects are not valid MapLibre property values
    for (const k of Object.keys(props))
      if (props[k] !== null && typeof props[k] === 'object') props[k] = JSON.stringify(props[k])
    features.push({
      type: 'Feature',
      id: vf.index,
      geometry: vf.feature.geometry,
      properties: props
    })
  }
  const fc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features }
  renderCache.set(anchor, { key, fc })
  return fc
}

type Expr = unknown

/** Colour expression for the layer's main symbol, given the base (single-symbol) colour. */
export function colorExpression(layer: LayerItem, base: string): Expr {
  const r = layerRenderer(layer)
  if (!r.field) return base
  if (r.type === 'unique') {
    const classes = r.classes ?? []
    if (!classes.length) return base
    const other = r.otherColor ?? '#9ca3af'
    const pairs: unknown[] = []
    const seen = new Set<string>()
    for (const c of classes) {
      if (seen.has(c.value)) continue
      seen.add(c.value)
      pairs.push(c.value, c.color)
    }
    return ['match', ['to-string', ['get', '__c']], ...pairs, other]
  }
  if (r.type === 'graduated' && (r.vary ?? 'color') === 'color') {
    const b = r.breaks ?? []
    if (!b.length) return base
    const nodata = r.otherColor ?? '#d1d5db'
    if ((r.method ?? 'jenks') === 'continuous') {
      const lo = b[0]
      const hi = b[b.length - 1]
      if (lo.min === hi.max) return ['case', ['has', '__v'], lo.color, nodata]
      return [
        'case',
        ['has', '__v'],
        ['interpolate', ['linear'], ['get', '__v'], lo.min, lo.color, hi.max, hi.color],
        nodata
      ]
    }
    const step: unknown[] = ['step', ['get', '__v'], b[0].color]
    for (let i = 1; i < b.length; i++) if (b[i].min > b[i - 1].min) step.push(b[i].min, b[i].color)
    return ['case', ['has', '__v'], step, nodata]
  }
  return base
}

/** Size expression (circle radius / line width) for graduated-size renderers. */
export function sizeExpression(layer: LayerItem, base: number): Expr {
  const r = layerRenderer(layer)
  if (r.type !== 'graduated' || r.vary !== 'size' || !r.field) return base
  const b = r.breaks ?? []
  if (!b.length) return base
  const lo = r.sizeMin ?? 4
  const hi = r.sizeMax ?? 18
  if ((r.method ?? 'jenks') === 'continuous') {
    const a = b[0].min
    const z = b[b.length - 1].max
    if (a === z) return ['case', ['has', '__v'], (lo + hi) / 2, lo / 2]
    return [
      'case',
      ['has', '__v'],
      ['interpolate', ['linear'], ['get', '__v'], a, lo, z, hi],
      lo / 2
    ]
  }
  const step: unknown[] = ['step', ['get', '__v'], b[0].size ?? lo]
  for (let i = 1; i < b.length; i++)
    if (b[i].min > b[i - 1].min) step.push(b[i].min, b[i].size ?? lo)
  return ['case', ['has', '__v'], step, lo / 2]
}

/* ------------------------------------------------------------------ */
/* legend                                                              */
/* ------------------------------------------------------------------ */

export interface LegendEntry {
  label: string
  color: string
  size?: number
}

export interface Legend {
  title?: string
  entries: LegendEntry[]
  /** continuous colour ramp (CSS gradient) */
  gradient?: { from: string; to: string; min: string; max: string }
}

export function baseColor(layer: LayerItem): string {
  const s = layer.style ?? ({} as LayerItem['style'])
  if (layer.geometryType.includes('Point')) return s.circleColor || '#ec4899'
  if (layer.geometryType.includes('Line')) return s.strokeColor || '#6366f1'
  return s.fillColor || '#0ea5e9'
}

export function legendOf(layer: LayerItem): Legend {
  const r = layerRenderer(layer)
  const base = baseColor(layer)
  const fields = layerFields(layer)
  const title = r.field ? (fields.find((f) => f.name === r.field)?.alias ?? r.field) : undefined
  if (r.type === 'unique' && r.field && r.classes?.length) {
    const entries = r.classes.map((c) => ({ label: c.label || c.value, color: c.color }))
    const more =
      distinctValues(layer, r.field, 10_000).filter((v) => v.value !== '').length > r.classes.length
    if (r.showOther !== false && more)
      entries.push({
        label: r.otherLabel || tx('Lainnya', 'Other'),
        color: r.otherColor ?? '#9ca3af'
      })
    return { title, entries }
  }
  if (r.type === 'graduated' && r.field && r.breaks?.length) {
    const b = r.breaks
    if ((r.method ?? 'jenks') === 'continuous' && (r.vary ?? 'color') === 'color') {
      return {
        title,
        entries: [],
        gradient: {
          from: b[0].color,
          to: b[b.length - 1].color,
          min: b[0].min.toLocaleString(getLocale()),
          max: b[b.length - 1].max.toLocaleString(getLocale())
        }
      }
    }
    if (r.vary === 'size') {
      if ((r.method ?? 'jenks') === 'continuous')
        return {
          title,
          entries: [
            { label: b[0].min.toLocaleString(getLocale()), color: base, size: r.sizeMin ?? 4 },
            {
              label: b[b.length - 1].max.toLocaleString(getLocale()),
              color: base,
              size: r.sizeMax ?? 18
            }
          ]
        }
      return { title, entries: b.map((x) => ({ label: x.label, color: base, size: x.size })) }
    }
    return { title, entries: b.map((x) => ({ label: x.label, color: x.color })) }
  }
  return { entries: [{ label: layer.name, color: base }] }
}

/* ------------------------------------------------------------------ */
/* operator metadata (filter UI)                                       */
/* ------------------------------------------------------------------ */

export const FILTER_OPS: { op: FilterOp; label: string; types: FieldType[]; arity: 0 | 1 | 2 }[] = [
  {
    op: 'eq',
    get label() {
      return tx('sama dengan', 'equals')
    },
    types: ['string', 'number', 'date', 'boolean'],
    arity: 1
  },
  {
    op: 'ne',
    get label() {
      return tx('tidak sama dengan', 'does not equal')
    },
    types: ['string', 'number', 'date', 'boolean'],
    arity: 1
  },
  {
    op: 'gt',
    get label() {
      return tx('lebih dari', 'greater than')
    },
    types: ['number', 'date'],
    arity: 1
  },
  {
    op: 'gte',
    get label() {
      return tx('minimal', 'at least')
    },
    types: ['number', 'date'],
    arity: 1
  },
  {
    op: 'lt',
    get label() {
      return tx('kurang dari', 'less than')
    },
    types: ['number', 'date'],
    arity: 1
  },
  {
    op: 'lte',
    get label() {
      return tx('maksimal', 'at most')
    },
    types: ['number', 'date'],
    arity: 1
  },
  {
    op: 'between',
    get label() {
      return tx('di antara', 'between')
    },
    types: ['number', 'date'],
    arity: 2
  },
  {
    op: 'contains',
    get label() {
      return tx('mengandung', 'contains')
    },
    types: ['string'],
    arity: 1
  },
  {
    op: 'not_contains',
    get label() {
      return tx('tidak mengandung', 'does not contain')
    },
    types: ['string'],
    arity: 1
  },
  {
    op: 'starts',
    get label() {
      return tx('diawali', 'starts with')
    },
    types: ['string'],
    arity: 1
  },
  {
    op: 'ends',
    get label() {
      return tx('diakhiri', 'ends with')
    },
    types: ['string'],
    arity: 1
  },
  {
    op: 'in',
    get label() {
      return tx('salah satu dari', 'is any of')
    },
    types: ['string', 'number'],
    arity: 1
  },
  {
    op: 'not_in',
    get label() {
      return tx('bukan salah satu dari', 'is none of')
    },
    types: ['string', 'number'],
    arity: 1
  },
  {
    op: 'empty',
    get label() {
      return tx('kosong', 'is empty')
    },
    types: ['string', 'number', 'date', 'boolean'],
    arity: 0
  },
  {
    op: 'not_empty',
    get label() {
      return tx('tidak kosong', 'is not empty')
    },
    types: ['string', 'number', 'date', 'boolean'],
    arity: 0
  }
]
