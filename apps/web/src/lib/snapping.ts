// Snapping to the features on the map, used by the Edit panel of Map Studio and by Field.
// Any visible layer counts: the nearest vertex within reach wins, else the nearest edge.
// The map only tells which features are near; the coordinates come from the layer's own data,
// so a shared corner is the same number in both features and not one rounded by the renderer.
import type * as maplibregl from 'maplibre-gl'
import type { LayerItem } from '../types/map'
import { queryableLayerIds } from './mapSync'

type Pos = [number, number]

/** How far a vertex or an edge pulls, in screen pixels. */
export const SNAP_REACH = 12

export interface Snap {
  at: Pos
  kind: 'vertex' | 'edge'
  /** The shape it snapped to. */
  target: GeoJSON.Geometry
}

export interface SnapOptions {
  /** The feature being edited: its old shape is still drawn, and would hold every vertex back. */
  skip?: { layerId: string; fid: number } | null
  /** Shapes that are on no layer, such as the line being drawn. */
  extra?: GeoJSON.Geometry[]
}

/** Every run of positions in a geometry; `joined` when the positions form a line. */
function runs(g: GeoJSON.Geometry): { points: Pos[]; joined: boolean }[] {
  switch (g.type) {
    case 'Point':
      return [{ points: [g.coordinates as Pos], joined: false }]
    case 'MultiPoint':
      return [{ points: g.coordinates as Pos[], joined: false }]
    case 'LineString':
      return [{ points: g.coordinates as Pos[], joined: true }]
    case 'MultiLineString':
    case 'Polygon':
      return g.coordinates.map((c) => ({ points: c as Pos[], joined: true }))
    case 'MultiPolygon':
      return g.coordinates.flat().map((c) => ({ points: c as Pos[], joined: true }))
    default:
      return g.geometries.flatMap(runs)
  }
}

/** The shapes drawn within reach of a screen point. */
function shapesNear(
  map: maplibregl.Map,
  layers: LayerItem[],
  p: { x: number; y: number },
  skip: SnapOptions['skip']
): GeoJSON.Geometry[] {
  const ids = queryableLayerIds(
    map,
    layers.filter((l) => l.visible).map((l) => l.id)
  )
  if (!ids.length) return []
  const byId = new Map(layers.map((l) => [l.id, l]))
  const found = new Map<string, GeoJSON.Geometry>()
  const box: [maplibregl.PointLike, maplibregl.PointLike] = [
    [p.x - SNAP_REACH, p.y - SNAP_REACH],
    [p.x + SNAP_REACH, p.y + SNAP_REACH]
  ]
  map.queryRenderedFeatures(box, { layers: ids }).forEach((f, i) => {
    const layerId = f.layer.id.replace(/-(fill|stroke|circle|line)$/, '')
    const fid = Number(f.properties?.__fid ?? NaN)
    if (skip && skip.layerId === layerId && skip.fid === fid) return
    // Vector tiles have no stored copy here: the drawn one has to do.
    const stored = byId.get(layerId)?.data?.features[fid]?.geometry
    found.set(stored ? `${layerId}:${fid}` : `${layerId}#${i}`, stored ?? f.geometry)
  })
  return [...found.values()]
}

/** Where a screen point snaps to, or null when nothing is within reach. */
export function findSnap(
  map: maplibregl.Map,
  layers: LayerItem[],
  p: { x: number; y: number },
  { skip = null, extra = [] }: SnapOptions = {}
): Snap | null {
  const shapes = [...extra, ...shapesNear(map, layers, p, skip)]
  if (!shapes.length) return null

  // A cheap look at the area first: a shape can have thousands of vertices out of reach.
  const r = SNAP_REACH
  const corners = [
    [p.x - r, p.y - r],
    [p.x + r, p.y - r],
    [p.x + r, p.y + r],
    [p.x - r, p.y + r]
  ].map((c) => map.unproject(c as Pos))
  const west = Math.min(...corners.map((c) => c.lng))
  const east = Math.max(...corners.map((c) => c.lng))
  const south = Math.min(...corners.map((c) => c.lat))
  const north = Math.max(...corners.map((c) => c.lat))
  const distance = (at: Pos) => {
    const s = map.project(at)
    return Math.hypot(s.x - p.x, s.y - p.y)
  }

  let best: Snap | null = null
  let nearest = r
  const offer = (at: Pos, kind: Snap['kind'], target: GeoJSON.Geometry) => {
    const d = distance(at)
    if (d > nearest || (best && d === nearest)) return
    nearest = d
    best = { at, kind, target }
  }

  for (const target of shapes)
    for (const { points } of runs(target))
      for (const [x, y] of points)
        if (x >= west && x <= east && y >= south && y <= north) offer([x, y], 'vertex', target)
  if (best) return best

  const c = map.unproject([p.x, p.y])
  const k = Math.cos((c.lat * Math.PI) / 180) // a degree of longitude is shorter than one of latitude
  for (const target of shapes)
    for (const { points, joined } of runs(target)) {
      if (!joined) continue
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]]
        if (Math.max(a[0], b[0]) < west || Math.min(a[0], b[0]) > east) continue
        if (Math.max(a[1], b[1]) < south || Math.min(a[1], b[1]) > north) continue
        const dx = (b[0] - a[0]) * k
        const dy = b[1] - a[1]
        const long = dx * dx + dy * dy
        if (!long) continue
        const t = ((c.lng - a[0]) * k * dx + (c.lat - a[1]) * dy) / long
        const s = Math.max(0, Math.min(1, t))
        offer([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s], 'edge', target)
      }
    }
  return best
}

const SOURCE = 'snap-marks'
const COLOR = '#d946ef'
const isPoint = ['==', ['geometry-type'], 'Point']
const role = (r: string) => ['==', ['get', 'role'], r]
const MARKS = [
  {
    id: 'snap-target-line',
    type: 'line',
    filter: ['all', role('target'), ['!', isPoint]],
    paint: { 'line-color': COLOR, 'line-width': 3, 'line-opacity': 0.7 }
  },
  {
    id: 'snap-placed',
    type: 'circle',
    filter: role('placed'),
    paint: {
      'circle-radius': 4,
      'circle-color': COLOR,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 1.5
    }
  },
  {
    // A vertex has a filled centre, an edge only the ring.
    id: 'snap-live',
    type: 'circle',
    filter: role('live'),
    paint: {
      'circle-radius': 9,
      'circle-color': COLOR,
      'circle-opacity': ['match', ['get', 'kind'], 'vertex', 0.45, 0],
      'circle-stroke-color': COLOR,
      'circle-stroke-width': 3
    }
  }
]

/** The drawing library of Map Studio rounds to 7 decimals (1 cm), so points are compared at that. */
const keyOf = (at: GeoJSON.Position) => `${at[0].toFixed(7)},${at[1].toFixed(7)}`

/**
 * Finds snaps and shows them on a map: what the pointer snaps to now, and which points of the
 * shape were put on a snap, so they can be told from points that are only close.
 */
export class Snapper {
  private live: Snap | null = null
  private placed: Pos[] = []
  /** Every snap handed out while this shape is edited. */
  private given = new Map<string, Pos>()
  /** The points the shape already had. */
  private kept = new Map<string, Pos>()

  constructor(private map: maplibregl.Map) {}

  snap(layers: LayerItem[], p: { x: number; y: number }, options?: SnapOptions): Snap | null {
    const hit = findSnap(this.map, layers, p, options)
    if (hit) this.given.set(keyOf(hit.at), hit.at)
    if (hit || this.live) {
      this.live = hit
      this.draw()
    }
    return hit
  }

  /** The pointer is not placing anything now. */
  clearLive() {
    if (!this.live) return
    this.live = null
    this.draw()
  }

  /** The shape as it was before the drawing library rounded it; see `exact`. */
  keep(shape: GeoJSON.Geometry) {
    for (const { points } of runs(shape)) for (const at of points) this.kept.set(keyOf(at), at)
  }

  /** Gives snapped and untouched points their full precision back: a shared corner stays shared. */
  exact(shape: GeoJSON.Geometry): GeoJSON.Geometry {
    const restore = (node: unknown): unknown => {
      if (!Array.isArray(node)) return node
      if (typeof node[0] !== 'number') return node.map(restore)
      const at = this.given.get(keyOf(node)) ?? this.kept.get(keyOf(node))
      return at ? [...at, ...node.slice(2)] : node
    }
    if (shape.type === 'GeometryCollection') return shape
    return { ...shape, coordinates: restore(shape.coordinates) } as GeoJSON.Geometry
  }

  /** The shape as it is now: marks its points that are on a snap. */
  mark(shape: GeoJSON.Geometry[]) {
    const points = this.given.size
      ? shape.flatMap(runs).flatMap((run) => run.points.filter((at) => at.length))
      : []
    const placed = new Map(
      points.map((at): [string, Pos] => [keyOf(at), at]).filter(([key]) => this.given.has(key))
    )
    const before = this.placed.map(keyOf).join()
    this.placed = [...placed.values()]
    if ([...placed.keys()].join() !== before) this.draw()
  }

  /** The shape is done: forget its snaps. */
  reset() {
    this.given.clear()
    this.kept.clear()
    this.live = null
    this.placed = []
    this.draw()
  }

  private draw() {
    const feature = (
      geometry: GeoJSON.Geometry,
      properties: Record<string, string>
    ): GeoJSON.Feature => ({ type: 'Feature', geometry, properties })
    const point = (at: Pos): GeoJSON.Point => ({ type: 'Point', coordinates: at })
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        ...(this.live ? [feature(this.live.target, { role: 'target' })] : []),
        ...this.placed.map((at) => feature(point(at), { role: 'placed' })),
        ...(this.live ? [feature(point(this.live.at), { role: 'live', kind: this.live.kind })] : [])
      ]
    }
    try {
      const source = this.map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined
      if (source) source.setData(data)
      else if (!data.features.length) return
      else this.map.addSource(SOURCE, { type: 'geojson', data })
      // Layers added later (a new map layer, the editor's own) must not cover the marks.
      if (this.map.getLayersOrder().pop() === MARKS[MARKS.length - 1].id) return
      for (const layer of MARKS)
        if (this.map.getLayer(layer.id)) this.map.moveLayer(layer.id)
        else this.map.addLayer({ ...layer, source: SOURCE } as maplibregl.LayerSpecification)
    } catch {
      // The style is being switched or the map is gone; the next snap draws again.
    }
  }
}

/** Snapping on or off, remembered on this device; on until someone turns it off. */
export const snappingSetting = (key: 'geohub_studio_snapping' | 'geohub_field_snapping') => ({
  read: () => localStorage.getItem(key) !== 'off',
  write: (on: boolean) => localStorage.setItem(key, on ? 'on' : 'off')
})
