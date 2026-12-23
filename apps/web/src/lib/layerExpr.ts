/**
 * Small, safe expression language for calculated fields (no eval).
 *
 *   ROUND($feature.kapasitas / 1000, 1)
 *   IIF(tekanan_bar >= 4, 'Baik', 'Rendah')
 *   CONCAT(UPPER(nama), ' (', kecamatan, ')')
 *   $area / 10000          // hectares
 *
 * Field references: bare identifiers, $feature.name, $feature["name with space"], [name].
 * Operators: + - * / % ^, == = != <> < <= > >=, && AND, || OR, ! NOT, unary -.
 * `+` concatenates when either side is a string.
 * Geometry variables: $area (m²), $length (m), $perimeter (m), $x, $y (centroid), $geometry (type).
 */

import { getLocale, tx } from '../i18n'

type Value = number | string | boolean | null | Date

type Node =
  | { k: 'lit'; v: Value }
  | { k: 'field'; name: string }
  | { k: 'var'; name: string }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] }

export interface ExprContext {
  props: Record<string, unknown>
  geometry?: GeoJSON.Geometry | null
}

export class ExprError extends Error {}

/* ------------------------------- lexer ------------------------------- */

interface Tok {
  t: 'num' | 'str' | 'id' | 'var' | 'op' | '(' | ')' | ',' | 'field' | 'eof'
  v: string
  pos: number
}

const OPS = [
  '==',
  '!=',
  '<>',
  '<=',
  '>=',
  '&&',
  '||',
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '<',
  '>',
  '=',
  '!'
]

function lex(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    const start = i
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      while (i < src.length && /[0-9._eE]/.test(src[i])) {
        if ((src[i] === 'e' || src[i] === 'E') && /[+-]/.test(src[i + 1])) i++
        i++
      }
      out.push({ t: 'num', v: src.slice(start, i).replace(/_/g, ''), pos: start })
      continue
    }
    if (c === '"' || c === "'") {
      i++
      let s = ''
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\' && i + 1 < src.length) {
          const n = src[i + 1]
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n
          i += 2
        } else s += src[i++]
      }
      if (src[i] !== c)
        throw new ExprError(
          tx('String tidak ditutup (posisi {p})', 'Unterminated string (position {p})', {
            p: start + 1
          })
        )
      i++
      out.push({ t: 'str', v: s, pos: start })
      continue
    }
    if (c === '[') {
      const end = src.indexOf(']', i)
      if (end < 0)
        throw new ExprError(
          tx('Kurung siku tidak ditutup (posisi {p})', 'Unclosed square bracket (position {p})', {
            p: start + 1
          })
        )
      out.push({
        t: 'field',
        v: src
          .slice(i + 1, end)
          .trim()
          .replace(/^(["'])(.*)\1$/, '$2'),
        pos: start
      })
      i = end + 1
      continue
    }
    if (c === '$') {
      i++
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++
      out.push({ t: 'var', v: src.slice(start + 1, i).toLowerCase(), pos: start })
      continue
    }
    if (/[A-Za-z_À-￿]/.test(c)) {
      while (i < src.length && /[A-Za-z0-9_À-￿]/.test(src[i])) i++
      out.push({ t: 'id', v: src.slice(start, i), pos: start })
      continue
    }
    if (c === '(' || c === ')' || c === ',') {
      out.push({ t: c, v: c, pos: start })
      i++
      continue
    }
    if (c === '.') {
      out.push({ t: 'op', v: '.', pos: start })
      i++
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (!op)
      throw new ExprError(
        tx('Karakter tidak dikenal "{c}" (posisi {p})', 'Unknown character "{c}" (position {p})', {
          c,
          p: start + 1
        })
      )
    out.push({ t: 'op', v: op, pos: start })
    i += op.length
  }
  out.push({ t: 'eof', v: '', pos: src.length })
  return out
}

/* ------------------------------- parser ------------------------------ */

const BIN: Record<string, number> = {
  '||': 1,
  or: 1,
  '&&': 2,
  and: 2,
  '==': 3,
  '=': 3,
  '!=': 3,
  '<>': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
  '^': 8
}

export function parseExpression(src: string): Node {
  const toks = lex(src)
  let p = 0
  const peek = () => toks[p]
  const next = () => toks[p++]
  const opOf = (t: Tok) =>
    t.t === 'op' ? t.v : t.t === 'id' && /^(and|or)$/i.test(t.v) ? t.v.toLowerCase() : null

  function expr(minPrec: number): Node {
    let left = unary()
    for (;;) {
      const op = opOf(peek())
      if (!op || BIN[op] === undefined || BIN[op] < minPrec) break
      next()
      const prec = BIN[op]
      const right = expr(op === '^' ? prec : prec + 1)
      left = { k: 'bin', op, a: left, b: right }
    }
    return left
  }

  function unary(): Node {
    const t = peek()
    if (t.t === 'op' && (t.v === '-' || t.v === '!' || t.v === '+')) {
      next()
      return { k: 'un', op: t.v, a: expr(7) }
    }
    if (t.t === 'id' && /^not$/i.test(t.v)) {
      next()
      return { k: 'un', op: '!', a: expr(3) }
    }
    return primary()
  }

  function primary(): Node {
    const t = next()
    switch (t.t) {
      case 'num': {
        const n = Number(t.v)
        if (!Number.isFinite(n))
          throw new ExprError(tx('Angka tidak valid "{v}"', 'Invalid number "{v}"', { v: t.v }))
        return { k: 'lit', v: n }
      }
      case 'str':
        return { k: 'lit', v: t.v }
      case 'field':
        return { k: 'field', name: t.v }
      case '(': {
        const e = expr(0)
        if (next().t !== ')')
          throw new ExprError(
            tx('Kurung ")" kurang (posisi {p})', 'Missing ")" (position {p})', { p: t.pos + 1 })
          )
        return e
      }
      case 'var': {
        if (t.v === 'feature') {
          const dot = peek()
          if (dot.t === 'op' && dot.v === '.') {
            next()
            const id = next()
            if (id.t !== 'id')
              throw new ExprError(
                tx('Nama kolom setelah $feature. tidak valid', 'Invalid field name after $feature.')
              )
            return { k: 'field', name: id.v }
          }
          if (dot.t === 'field') {
            next()
            return { k: 'field', name: dot.v }
          }
          throw new ExprError(
            tx(
              'Gunakan $feature.nama atau $feature["nama"]',
              'Use $feature.name or $feature["name"]'
            )
          )
        }
        if (!GEOM_VARS.has(t.v))
          throw new ExprError(
            tx('Variabel tidak dikenal ${v}', 'Unknown variable ${v}', { v: t.v })
          )
        return { k: 'var', name: t.v }
      }
      case 'id': {
        const low = t.v.toLowerCase()
        if (low === 'true') return { k: 'lit', v: true }
        if (low === 'false') return { k: 'lit', v: false }
        if (low === 'null') return { k: 'lit', v: null }
        if (peek().t === '(') {
          next()
          const fn = low
          if (!FUNCS[fn])
            throw new ExprError(
              tx('Fungsi tidak dikenal {f}()', 'Unknown function {f}()', { f: t.v })
            )
          const args: Node[] = []
          if (peek().t !== ')') {
            for (;;) {
              args.push(expr(0))
              if (peek().t === ',') {
                next()
                continue
              }
              break
            }
          }
          if (next().t !== ')')
            throw new ExprError(
              tx(
                'Kurung ")" kurang setelah argumen {f}()',
                'Missing ")" after the arguments of {f}()',
                { f: t.v }
              )
            )
          const [min, max] = FUNCS[fn].arity
          if (args.length < min || args.length > max)
            throw new ExprError(
              tx('{f}() butuh {n} argumen', '{f}() takes {n} arguments', {
                f: t.v.toUpperCase(),
                n: min === max ? min : `${min}–${max === Infinity ? 'n' : max}`
              })
            )
          return { k: 'call', fn, args }
        }
        return { k: 'field', name: t.v }
      }
      case 'eof':
        throw new ExprError(tx('Ekspresi tidak lengkap', 'Incomplete expression'))
      default:
        throw new ExprError(
          tx('Token tak terduga "{v}" (posisi {p})', 'Unexpected token "{v}" (position {p})', {
            v: t.v,
            p: t.pos + 1
          })
        )
    }
  }

  const tree = expr(0)
  if (peek().t !== 'eof')
    throw new ExprError(
      tx('Token tak terduga "{v}" (posisi {p})', 'Unexpected token "{v}" (position {p})', {
        v: peek().v,
        p: peek().pos + 1
      })
    )
  return tree
}

/** Field names referenced by an expression (for validation against the schema). */
export function referencedFields(node: Node, out = new Set<string>()): Set<string> {
  if (node.k === 'field') out.add(node.name)
  else if (node.k === 'un') referencedFields(node.a, out)
  else if (node.k === 'bin') {
    referencedFields(node.a, out)
    referencedFields(node.b, out)
  } else if (node.k === 'call') node.args.forEach((a) => referencedFields(a, out))
  return out
}

/* ------------------------------ evaluator ---------------------------- */

const num = (v: Value): number => {
  if (v === null || v === '') return NaN
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v instanceof Date) return v.getTime()
  const n = Number(String(v).replace(',', '.'))
  return n
}
const str = (v: Value): string =>
  v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v)
const truthy = (v: Value): boolean =>
  !(v === null || v === false || v === 0 || v === '' || (typeof v === 'number' && Number.isNaN(v)))
const toDate = (v: Value): Date | null => {
  if (v instanceof Date) return v
  if (v === null || v === '') return null
  const d = typeof v === 'number' ? new Date(v) : new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d
}
const isNumLike = (v: Value) =>
  typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)))
const finite = (n: number): Value => (Number.isFinite(n) ? n : null)

function compare(a: Value, b: Value): number {
  if (isNumLike(a) && isNumLike(b)) return num(a) - num(b)
  const da = a instanceof Date ? a : null
  const db = b instanceof Date ? b : null
  if (da || db) return (toDate(a)?.getTime() ?? NaN) - (toDate(b)?.getTime() ?? NaN)
  return str(a).localeCompare(str(b))
}

const DAY = 86_400_000
const DIFF_UNITS: Record<string, number> = {
  milliseconds: 1,
  seconds: 1000,
  minutes: 60_000,
  hours: 3_600_000,
  days: DAY,
  weeks: 7 * DAY,
  detik: 1000,
  menit: 60_000,
  jam: 3_600_000,
  hari: DAY,
  minggu: 7 * DAY
}

export type FnGroup = 'math' | 'text' | 'logic' | 'date'

/** Function group labels (current UI language). */
export const FN_GROUPS: { id: FnGroup | 'geometry'; readonly label: string }[] = [
  {
    id: 'math',
    get label() {
      return tx('Matematika', 'Math')
    }
  },
  {
    id: 'text',
    get label() {
      return tx('Teks', 'Text')
    }
  },
  {
    id: 'logic',
    get label() {
      return tx('Logika', 'Logic')
    }
  },
  {
    id: 'date',
    get label() {
      return tx('Tanggal', 'Date')
    }
  },
  {
    id: 'geometry',
    get label() {
      return tx('Geometri', 'Geometry')
    }
  }
]

type Fn = {
  arity: [number, number]
  fn: (args: Value[]) => Value
  readonly doc: string
  group: FnGroup
}

export const FUNCS: Record<string, Fn> = {
  // math
  round: {
    group: 'math',
    arity: [1, 2],
    get doc() {
      return tx('ROUND(x, desimal)', 'ROUND(x, decimals)')
    },
    fn: ([x, d]) => {
      const p = 10 ** (num(d ?? 0) || 0)
      return finite(Math.round(num(x) * p) / p)
    }
  },
  floor: { group: 'math', arity: [1, 1], doc: 'FLOOR(x)', fn: ([x]) => finite(Math.floor(num(x))) },
  ceil: { group: 'math', arity: [1, 1], doc: 'CEIL(x)', fn: ([x]) => finite(Math.ceil(num(x))) },
  abs: { group: 'math', arity: [1, 1], doc: 'ABS(x)', fn: ([x]) => finite(Math.abs(num(x))) },
  sqrt: { group: 'math', arity: [1, 1], doc: 'SQRT(x)', fn: ([x]) => finite(Math.sqrt(num(x))) },
  pow: { group: 'math', arity: [2, 2], doc: 'POW(x, n)', fn: ([x, n]) => finite(num(x) ** num(n)) },
  log: {
    group: 'math',
    arity: [1, 1],
    doc: 'LOG(x) — natural',
    fn: ([x]) => finite(Math.log(num(x)))
  },
  log10: { group: 'math', arity: [1, 1], doc: 'LOG10(x)', fn: ([x]) => finite(Math.log10(num(x))) },
  min: {
    group: 'math',
    arity: [1, Infinity],
    doc: 'MIN(a, b, …)',
    fn: (a) => finite(Math.min(...a.map(num).filter((n) => !Number.isNaN(n))))
  },
  max: {
    group: 'math',
    arity: [1, Infinity],
    doc: 'MAX(a, b, …)',
    fn: (a) => finite(Math.max(...a.map(num).filter((n) => !Number.isNaN(n))))
  },
  number: {
    group: 'math',
    arity: [1, 2],
    doc: 'NUMBER(x, default)',
    fn: ([x, d]) => {
      const n = num(x)
      return Number.isFinite(n) ? n : (d ?? null)
    }
  },
  // text
  concat: {
    group: 'text',
    arity: [1, Infinity],
    doc: 'CONCAT(a, b, …)',
    fn: (a) => a.map(str).join('')
  },
  upper: { group: 'text', arity: [1, 1], doc: 'UPPER(s)', fn: ([s]) => str(s).toUpperCase() },
  lower: { group: 'text', arity: [1, 1], doc: 'LOWER(s)', fn: ([s]) => str(s).toLowerCase() },
  proper: {
    group: 'text',
    arity: [1, 1],
    get doc() {
      return tx('PROPER(s) — Huruf Awal Kapital', 'PROPER(s) — Title Case')
    },
    fn: ([s]) =>
      str(s)
        .toLowerCase()
        .replace(/(^|\s)\S/g, (m) => m.toUpperCase())
  },
  trim: { group: 'text', arity: [1, 1], doc: 'TRIM(s)', fn: ([s]) => str(s).trim() },
  left: {
    group: 'text',
    arity: [2, 2],
    doc: 'LEFT(s, n)',
    fn: ([s, n]) => str(s).slice(0, Math.max(0, num(n)))
  },
  right: {
    group: 'text',
    arity: [2, 2],
    doc: 'RIGHT(s, n)',
    fn: ([s, n]) => {
      const t = str(s)
      const k = Math.max(0, num(n))
      return k ? t.slice(-k) : ''
    }
  },
  mid: {
    group: 'text',
    arity: [2, 3],
    get doc() {
      return tx('MID(s, mulai, panjang) — mulai dari 0', 'MID(s, start, length) — start at 0')
    },
    fn: ([s, a, n]) => str(s).substr(num(a), n === undefined ? undefined : num(n))
  },
  len: { group: 'text', arity: [1, 1], doc: 'LEN(s)', fn: ([s]) => str(s).length },
  replace: {
    group: 'text',
    arity: [3, 3],
    get doc() {
      return tx('REPLACE(s, cari, ganti)', 'REPLACE(s, find, replace)')
    },
    fn: ([s, a, b]) => str(s).split(str(a)).join(str(b))
  },
  contains: {
    group: 'text',
    arity: [2, 2],
    doc: 'CONTAINS(s, sub)',
    fn: ([s, a]) => str(s).toLowerCase().includes(str(a).toLowerCase())
  },
  text: {
    group: 'text',
    arity: [1, 2],
    get doc() {
      return tx('TEXT(x, desimal)', 'TEXT(x, decimals)')
    },
    fn: ([x, d]) =>
      d === undefined
        ? str(x)
        : Number.isFinite(num(x))
          ? num(x).toLocaleString(getLocale(), {
              minimumFractionDigits: num(d),
              maximumFractionDigits: num(d)
            })
          : str(x)
  },
  // logic
  iif: {
    group: 'logic',
    arity: [3, 3],
    get doc() {
      return tx('IIF(kondisi, jika_benar, jika_salah)', 'IIF(condition, if_true, if_false)')
    },
    fn: ([c, a, b]) => (truthy(c) ? a : b)
  },
  when: {
    group: 'logic',
    arity: [3, Infinity],
    doc: 'WHEN(k1, v1, k2, v2, …, default)',
    fn: (a) => {
      for (let i = 0; i + 1 < a.length; i += 2) if (truthy(a[i])) return a[i + 1]
      return a.length % 2 ? a[a.length - 1] : null
    }
  },
  decode: {
    group: 'logic',
    arity: [3, Infinity],
    doc: 'DECODE(x, n1, v1, n2, v2, …, default)',
    fn: ([x, ...rest]) => {
      for (let i = 0; i + 1 < rest.length; i += 2) if (compare(x, rest[i]) === 0) return rest[i + 1]
      return rest.length % 2 ? rest[rest.length - 1] : null
    }
  },
  coalesce: {
    group: 'logic',
    arity: [1, Infinity],
    get doc() {
      return tx(
        'COALESCE(a, b, …) — nilai pertama yang tidak kosong',
        'COALESCE(a, b, …) — first non-empty value'
      )
    },
    fn: (a) => a.find((v) => v !== null && v !== '') ?? null
  },
  defaultvalue: {
    group: 'logic',
    arity: [2, 2],
    doc: 'DEFAULTVALUE(x, default)',
    fn: ([x, d]) => (x === null || x === '' ? d : x)
  },
  isempty: {
    group: 'logic',
    arity: [1, 1],
    doc: 'ISEMPTY(x)',
    fn: ([x]) => x === null || x === ''
  },
  // date
  now: { group: 'date', arity: [0, 0], doc: 'NOW()', fn: () => new Date() },
  date: {
    group: 'date',
    arity: [1, 1],
    get doc() {
      return tx('DATE(x) — ubah teks ke tanggal', 'DATE(x) — convert text to a date')
    },
    fn: ([x]) => toDate(x)
  },
  year: {
    group: 'date',
    arity: [1, 1],
    get doc() {
      return tx('YEAR(tgl)', 'YEAR(date)')
    },
    fn: ([x]) => toDate(x)?.getFullYear() ?? null
  },
  month: {
    group: 'date',
    arity: [1, 1],
    get doc() {
      return tx('MONTH(tgl) — 1–12', 'MONTH(date) — 1–12')
    },
    fn: ([x]) => {
      const d = toDate(x)
      return d ? d.getMonth() + 1 : null
    }
  },
  day: {
    group: 'date',
    arity: [1, 1],
    get doc() {
      return tx('DAY(tgl)', 'DAY(date)')
    },
    fn: ([x]) => toDate(x)?.getDate() ?? null
  },
  datediff: {
    group: 'date',
    arity: [2, 3],
    doc: "DATEDIFF(a, b, 'days') — a − b",
    fn: ([a, b, u]) => {
      const da = toDate(a)
      const db = toDate(b)
      if (!da || !db) return null
      const unit = DIFF_UNITS[str(u ?? 'days').toLowerCase()] ?? DAY
      return Math.floor((da.getTime() - db.getTime()) / unit)
    }
  }
}

const GEOM_VARS = new Set(['area', 'length', 'perimeter', 'x', 'y', 'geometry'])

export const GEOMETRY_VARIABLES: { name: string; doc: string }[] = [
  {
    name: '$area',
    get doc() {
      return tx('Luas poligon (m²)', 'Polygon area (m²)')
    }
  },
  {
    name: '$length',
    get doc() {
      return tx('Panjang garis (m)', 'Line length (m)')
    }
  },
  {
    name: '$perimeter',
    get doc() {
      return tx('Keliling poligon (m)', 'Polygon perimeter (m)')
    }
  },
  {
    name: '$x',
    get doc() {
      return tx('Bujur titik tengah', 'Centroid longitude')
    }
  },
  {
    name: '$y',
    get doc() {
      return tx('Lintang titik tengah', 'Centroid latitude')
    }
  },
  {
    name: '$geometry',
    get doc() {
      return tx('Jenis geometri', 'Geometry type')
    }
  }
]

/* geodesic helpers (spherical; good enough for display) */
const R = 6_371_008.8
const rad = (d: number) => (d * Math.PI) / 180
function segLen(a: GeoJSON.Position, b: GeoJSON.Position) {
  const dLat = rad(b[1] - a[1])
  const dLon = rad(b[0] - a[0])
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}
const lineLen = (c: GeoJSON.Position[]) =>
  c.reduce((s, p, i) => (i ? s + segLen(c[i - 1], p) : 0), 0)
function ringArea(c: GeoJSON.Position[]) {
  let t = 0
  for (let i = 0; i < c.length; i++) {
    const p1 = c[i]
    const p2 = c[(i + 1) % c.length]
    t += rad(p2[0] - p1[0]) * (2 + Math.sin(rad(p1[1])) + Math.sin(rad(p2[1])))
  }
  return Math.abs((t * 6_378_137 * 6_378_137) / 2)
}
const polyArea = (p: GeoJSON.Position[][]) =>
  p.reduce((s, r, i) => s + (i ? -ringArea(r) : ringArea(r)), 0)

export function geomMeasure(g: GeoJSON.Geometry | null | undefined, what: string): Value {
  if (!g) return null
  switch (what) {
    case 'geometry':
      return g.type
    case 'area':
      if (g.type === 'Polygon') return polyArea(g.coordinates)
      if (g.type === 'MultiPolygon') return g.coordinates.reduce((s, p) => s + polyArea(p), 0)
      return 0
    case 'perimeter':
      if (g.type === 'Polygon') return lineLen(g.coordinates[0])
      if (g.type === 'MultiPolygon') return g.coordinates.reduce((s, p) => s + lineLen(p[0]), 0)
      return 0
    case 'length':
      if (g.type === 'LineString') return lineLen(g.coordinates)
      if (g.type === 'MultiLineString') return g.coordinates.reduce((s, l) => s + lineLen(l), 0)
      return 0
    case 'x':
    case 'y': {
      const pts: GeoJSON.Position[] = []
      const walk = (c: unknown): void => {
        if (Array.isArray(c) && typeof c[0] === 'number') pts.push(c as GeoJSON.Position)
        else if (Array.isArray(c)) c.forEach(walk)
      }
      if (g.type === 'GeometryCollection')
        g.geometries.forEach((x) => walk((x as GeoJSON.Point).coordinates))
      else walk(g.coordinates)
      if (!pts.length) return null
      const i = what === 'x' ? 0 : 1
      return pts.reduce((s, p) => s + p[i], 0) / pts.length
    }
  }
  return null
}

function evalNode(n: Node, ctx: ExprContext): Value {
  switch (n.k) {
    case 'lit':
      return n.v
    case 'field': {
      const v = ctx.props[n.name]
      return v === undefined ? null : (v as Value)
    }
    case 'var':
      return geomMeasure(ctx.geometry, n.name)
    case 'un': {
      const a = evalNode(n.a, ctx)
      if (n.op === '-') return finite(-num(a))
      if (n.op === '+') return finite(num(a))
      return !truthy(a)
    }
    case 'bin': {
      if (n.op === '&&' || n.op === 'and')
        return truthy(evalNode(n.a, ctx)) && truthy(evalNode(n.b, ctx))
      if (n.op === '||' || n.op === 'or')
        return truthy(evalNode(n.a, ctx)) || truthy(evalNode(n.b, ctx))
      const a = evalNode(n.a, ctx)
      const b = evalNode(n.b, ctx)
      switch (n.op) {
        case '+':
          if ((typeof a === 'string' && !isNumLike(a)) || (typeof b === 'string' && !isNumLike(b)))
            return str(a) + str(b)
          if (a === null || b === null) return null
          return finite(num(a) + num(b))
        case '-':
          if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime()
          return a === null || b === null ? null : finite(num(a) - num(b))
        case '*':
          return a === null || b === null ? null : finite(num(a) * num(b))
        case '/':
          return a === null || b === null || num(b) === 0 ? null : finite(num(a) / num(b))
        case '%':
          return a === null || b === null || num(b) === 0 ? null : finite(num(a) % num(b))
        case '^':
          return a === null || b === null ? null : finite(num(a) ** num(b))
        case '==':
        case '=':
          if (a === null || b === null) return a === b
          return compare(a, b) === 0
        case '!=':
        case '<>':
          if (a === null || b === null) return a !== b
          return compare(a, b) !== 0
        case '<':
          return a !== null && b !== null && compare(a, b) < 0
        case '<=':
          return a !== null && b !== null && compare(a, b) <= 0
        case '>':
          return a !== null && b !== null && compare(a, b) > 0
        case '>=':
          return a !== null && b !== null && compare(a, b) >= 0
      }
      throw new ExprError(
        tx('Operator {o} tidak didukung', 'Operator {o} is not supported', { o: n.op })
      )
    }
    case 'call':
      return FUNCS[n.fn].fn(n.args.map((a) => evalNode(a, ctx)))
  }
}

const cache = new Map<string, Node | ExprError>()

/** Parse once (cached), evaluate per feature. Throws ExprError on syntax errors. */
export function compileExpression(src: string): (ctx: ExprContext) => Value {
  let tree = cache.get(src)
  if (!tree) {
    try {
      tree = parseExpression(src)
    } catch (e) {
      tree = e instanceof ExprError ? e : new ExprError(String((e as Error).message))
    }
    if (cache.size > 500) cache.clear()
    cache.set(src, tree)
  }
  if (tree instanceof ExprError) throw tree
  const t = tree
  return (ctx) => {
    try {
      const v = evalNode(t, ctx)
      return v instanceof Date
        ? v.toISOString()
        : typeof v === 'number' && !Number.isFinite(v)
          ? null
          : v
    } catch {
      return null
    }
  }
}

/** Returns an error message, or null when the expression is valid for these fields. */
export function validateExpression(src: string, fields: string[]): string | null {
  if (!src.trim()) return tx('Ekspresi masih kosong', 'Expression is empty')
  try {
    const tree = parseExpression(src)
    const known = new Set(fields)
    const missing = [...referencedFields(tree)].filter((f) => !known.has(f))
    if (missing.length)
      return tx('Kolom tidak ditemukan: {f}', 'Field not found: {f}', { f: missing.join(', ') })
    return null
  } catch (e) {
    return (e as Error).message
  }
}
