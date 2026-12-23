import type * as maplibregl from 'maplibre-gl'
import { describe, expect, it, vi } from 'vitest'
import type { LayerItem } from '../types/map'
import { SNAP_REACH, Snapper, findSnap } from './snapping'

vi.mock('./mapSync', () => ({ queryableLayerIds: (_: unknown, ids: string[]) => ids }))

/** One degree is 1000 pixels; near the equator, so both directions are the same. */
const mapWith = (drawn: { layer: string; fid?: number; geometry?: GeoJSON.Geometry }[]) =>
  ({
    project: ([x, y]: [number, number]) => ({ x: x * 1000, y: -y * 1000 }),
    unproject: ([x, y]: [number, number]) => ({ lng: x / 1000, lat: -y / 1000 }),
    queryRenderedFeatures: (_: unknown, { layers }: { layers: string[] }) =>
      drawn
        .filter((d) => layers.includes(d.layer))
        .map((d) => ({
          layer: { id: `${d.layer}-fill` },
          properties: { __fid: d.fid },
          geometry: d.geometry
        })),
    getSource: () => undefined,
    addSource: () => {},
    getLayersOrder: () => ['snap-live']
  }) as unknown as maplibregl.Map
const layer = (id: string, geometries: GeoJSON.Geometry[], visible = true) =>
  ({
    id,
    visible,
    data: {
      type: 'FeatureCollection',
      features: geometries.map((geometry) => ({ type: 'Feature', properties: {}, geometry }))
    }
  }) as unknown as LayerItem
const at = (x: number, y: number) => ({ x: x * 1000, y: -y * 1000 })

const square: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0]
    ]
  ]
}

describe('findSnap', () => {
  const map = mapWith([{ layer: 'a', fid: 0 }])
  const layers = [layer('a', [square])]

  it('takes the corner, also when an edge is closer', () => {
    expect(findSnap(map, layers, at(0.99, 0.001))).toMatchObject({ kind: 'vertex', at: [1, 0] })
  })
  it('takes the nearest place on an edge when no corner is within reach', () => {
    const snap = findSnap(map, layers, at(0.5, 0.005))!
    expect(snap.kind).toBe('edge')
    expect(snap.at[0]).toBeCloseTo(0.5, 9)
    expect(snap.at[1]).toBe(0)
  })
  it('leaves a point alone when nothing is within reach', () => {
    expect(findSnap(map, layers, at(0.5, (SNAP_REACH + 1) / 1000))).toBeNull()
  })
  it('uses the stored corner, not the one rounded by the renderer', () => {
    const exact: [number, number] = [0.123456789012, 0.1]
    const rounded = mapWith([
      { layer: 'a', fid: 0, geometry: { type: 'Point', coordinates: [0.1235, 0.1] } }
    ])
    const stored = [layer('a', [{ type: 'Point', coordinates: exact }])]
    expect(findSnap(rounded, stored, at(0.1235, 0.1))!.at).toEqual(exact)
  })
  it('ignores hidden layers and the feature being edited', () => {
    expect(findSnap(map, [layer('a', [square], false)], at(1, 0))).toBeNull()
    expect(findSnap(map, layers, at(1, 0), { skip: { layerId: 'a', fid: 0 } })).toBeNull()
  })
  it('snaps to shapes that are on no layer', () => {
    const extra: GeoJSON.Geometry[] = [{ type: 'Point', coordinates: [5, 5] }]
    expect(findSnap(mapWith([]), [], at(5.001, 5), { extra })).toMatchObject({ at: [5, 5] })
  })
})

describe('Snapper', () => {
  it('gives snapped points their full precision back after rounding', () => {
    const exact: [number, number] = [0.123456789012, 0.1]
    const snapper = new Snapper(mapWith([{ layer: 'a', fid: 0 }]))
    snapper.snap([layer('a', [{ type: 'Point', coordinates: exact }])], at(0.1235, 0.1))
    const line = (x: number): GeoJSON.LineString => ({
      type: 'LineString',
      coordinates: [
        [x, 0.1],
        [9, 9]
      ]
    })
    expect(snapper.exact(line(0.1234568))).toEqual(line(exact[0]))
    snapper.reset()
    expect(snapper.exact(line(0.1234568))).toEqual(line(0.1234568))
  })
})
