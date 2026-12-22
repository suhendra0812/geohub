// Moving, adding and removing the points of a geometry, and measuring it.
// Works on every part and ring; a geometry collection has no editable points.
import { calculatePolygonArea } from '../services/gisUtils'
import { getLocale, tx } from '../i18n'

type Pos = [number, number]

/** A run of points inside a geometry: a line, a ring, or all points of a (multi)point. */
interface Path {
  /** Where the run is in `coordinates`: [] for a line, [ring] for a polygon, [part, ring]… */
  at: number[]
  /** Without the repeated last point of a ring. */
  points: Pos[]
  kind: 'points' | 'line' | 'ring'
}

/** A point of the geometry, or the middle of a segment (`mid`: between `index` and the next). */
export interface Handle {
  path: number
  index: number
  mid: boolean
  at: Pos
}

const open = (ring: GeoJSON.Position[]) => ring.slice(0, -1) as Pos[]

export function pathsOf(g: GeoJSON.Geometry): Path[] {
  switch (g.type) {
    case 'Point':
      return [
        { at: [], points: g.coordinates.length ? [g.coordinates as Pos] : [], kind: 'points' }
      ]
    case 'MultiPoint':
      return [{ at: [], points: g.coordinates as Pos[], kind: 'points' }]
    case 'LineString':
      return [{ at: [], points: g.coordinates as Pos[], kind: 'line' }]
    case 'MultiLineString':
      return g.coordinates.map((c, i) => ({ at: [i], points: c as Pos[], kind: 'line' }))
    case 'Polygon':
      return g.coordinates.map((c, i) => ({ at: [i], points: open(c), kind: 'ring' }))
    case 'MultiPolygon':
      return g.coordinates.flatMap((rings, p) =>
        rings.map((c, i): Path => ({ at: [p, i], points: open(c), kind: 'ring' }))
      )
    default:
      return []
  }
}

const FEWEST = { points: 1, line: 2, ring: 3 }

/** A shape with no points yet, for a feature that is still to be placed. */
export const emptyGeometry = (kind: 'point' | 'line' | 'polygon'): GeoJSON.Geometry =>
  kind === 'point'
    ? { type: 'Point', coordinates: [] }
    : kind === 'line'
      ? { type: 'LineString', coordinates: [] }
      : { type: 'Polygon', coordinates: [[]] }

/**
 * What a point of a line may snap to on its own line: every other point, and the segments it is
 * not an end of. A line can so end where it began. A polygon has none: it would touch itself.
 */
export function ownTargets(g: GeoJSON.Geometry, moving: Handle | null): GeoJSON.Geometry[] {
  return pathsOf(g).flatMap(({ points, kind }, path): GeoJSON.Geometry[] => {
    if (kind !== 'line') return []
    const cut = moving?.path === path && !moving.mid ? moving.index : points.length
    return [points.slice(0, cut), points.slice(cut + 1)]
      .filter((run) => run.length)
      .map((run) =>
        run.length > 1
          ? { type: 'LineString', coordinates: run }
          : { type: 'Point', coordinates: run[0] }
      )
  })
}

export const isComplete = (g: GeoJSON.Geometry) =>
  pathsOf(g).every((p) => p.points.length >= FEWEST[p.kind])

/** Adds a point after `after`, or as the first one. Gives the new point's handle too. */
export function addPoint(
  g: GeoJSON.Geometry,
  after: Handle | null,
  to: Pos
): { geometry: GeoJSON.Geometry; handle: Handle } {
  const handle = { path: after?.path ?? 0, index: after ? after.index + 1 : 0, mid: false, at: to }
  const points = [...pathsOf(g)[handle.path].points]
  points.splice(handle.index, 0, to)
  return { geometry: withPoints(g, handle.path, points), handle }
}

export function handlesOf(g: GeoJSON.Geometry): Handle[] {
  return pathsOf(g).flatMap(({ points, kind }, path) => {
    const own = points.map((at, index): Handle => ({ path, index, mid: false, at }))
    if (kind === 'points') return own
    const segments = kind === 'ring' && points.length > 2 ? points.length : points.length - 1
    const mids = points.slice(0, Math.max(segments, 0)).map((a, index): Handle => {
      const b = points[(index + 1) % points.length]
      return { path, index, mid: true, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }
    })
    return [...mids, ...own]
  })
}

function withPoints(g: GeoJSON.Geometry, path: number, points: Pos[]): GeoJSON.Geometry {
  if (g.type === 'GeometryCollection') return g
  if (g.type === 'Point') return { ...g, coordinates: points[0] ?? [] }
  const { at, kind } = pathsOf(g)[path]
  const run = kind === 'ring' && points.length ? [...points, points[0]] : points
  const put = (node: unknown, [i, ...rest]: number[]): unknown =>
    i === undefined ? run : (node as unknown[]).map((n, k) => (k === i ? put(n, rest) : n))
  return { ...g, coordinates: put(g.coordinates, at) } as GeoJSON.Geometry
}

/** Moves a point; the middle of a segment becomes a new point there. */
export function moveHandle(g: GeoJSON.Geometry, h: Handle, to: Pos): GeoJSON.Geometry {
  const points = [...pathsOf(g)[h.path].points]
  if (h.mid) points.splice(h.index + 1, 0, to)
  else points[h.index] = to
  return withPoints(g, h.path, points)
}

export const canRemovePoint = (g: GeoJSON.Geometry, h: Handle) => {
  const p = pathsOf(g)[h.path]
  return !h.mid && p.points.length > FEWEST[p.kind]
}

export const removePoint = (g: GeoJSON.Geometry, h: Handle): GeoJSON.Geometry =>
  withPoints(
    g,
    h.path,
    pathsOf(g)[h.path].points.filter((_, i) => i !== h.index)
  )

const RAD = Math.PI / 180
const A = 6378137
const E2 = 0.00669437999014

/** Radii of the WGS84 ellipsoid at a latitude: north-south and east-west. */
function radii(lat: number) {
  const w = 1 - E2 * Math.sin(lat * RAD) ** 2
  return { m: (A * (1 - E2)) / w ** 1.5, n: A / Math.sqrt(w) }
}

/** Metres. On the ellipsoid, so it agrees with the server; for segments up to some tens of km. */
function lengthOf(points: Pos[]): number {
  let sum = 0
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]]
    const lat = (a[1] + b[1]) / 2
    const { m, n } = radii(lat)
    sum += Math.hypot((b[1] - a[1]) * RAD * m, (b[0] - a[0]) * RAD * n * Math.cos(lat * RAD))
  }
  return sum
}

/** Square metres: the area on a sphere, corrected to the ellipsoid at the ring's latitude. */
function areaOf(ring: Pos[]): number {
  const { m, n } = radii(ring.reduce((sum, p) => sum + p[1], 0) / ring.length)
  return (calculatePolygonArea(ring) * 1e6 * m * n) / A ** 2
}

const number = (n: number, digits: number) =>
  n.toLocaleString(getLocale(), { maximumFractionDigits: digits })

/** What a geometry measures: coordinates of a point, length of a line, area of a polygon. */
export function describeGeometry(g: GeoJSON.Geometry): { label: string; value: string } | null {
  const paths = pathsOf(g)
  if (!paths.length) return null
  if (paths[0].kind === 'points') {
    const { points } = paths[0]
    if (!points.length)
      return { label: tx('Lokasi', 'Location'), value: tx('Belum diatur', 'Not set') }
    if (points.length !== 1)
      return { label: tx('Jumlah titik', 'Points'), value: number(points.length, 0) }
    return {
      label: tx('Koordinat (lintang, bujur)', 'Coordinates (latitude, longitude)'),
      value: `${points[0][1].toFixed(6)}, ${points[0][0].toFixed(6)}`
    }
  }
  const count = paths.reduce((sum, p) => sum + p.points.length, 0)
  if (!isComplete(g))
    return {
      label: tx('Bentuk', 'Shape'),
      value: count ? tx('{n} titik', '{n} points', { n: count }) : tx('Belum digambar', 'Not drawn')
    }
  if (paths[0].kind === 'line') {
    const m = paths.reduce((sum, p) => sum + lengthOf(p.points), 0)
    return {
      label: tx('Panjang', 'Length'),
      value: m < 1000 ? `${number(m, 1)} m` : `${number(m / 1000, 3)} km`
    }
  }
  // The first ring of a part is its outline, the others are holes.
  const m2 = paths.reduce((sum, p) => sum + areaOf(p.points) * (p.at[p.at.length - 1] ? -1 : 1), 0)
  return {
    label: tx('Luas', 'Area'),
    value:
      m2 < 10_000
        ? `${number(m2, 1)} m²`
        : m2 < 1e6
          ? `${number(m2 / 10_000, 2)} ha`
          : `${number(m2 / 1e6, 3)} km²`
  }
}
