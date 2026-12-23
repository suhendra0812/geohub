import { describe, expect, it } from 'vitest'
import {
  addPoint,
  canRemovePoint,
  describeGeometry,
  emptyGeometry,
  handlesOf,
  isComplete,
  moveHandle,
  ownTargets,
  removePoint
} from './geometryEdit'

const triangle: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [2, 0],
      [0, 2],
      [0, 0]
    ]
  ]
}
const point = (g: GeoJSON.Geometry, index: number, path = 0) =>
  handlesOf(g).find((h) => !h.mid && h.index === index && h.path === path)!

describe('editing points', () => {
  it('keeps a ring closed when its first point moves', () => {
    expect(moveHandle(triangle, point(triangle, 0), [-1, -1])).toEqual({
      type: 'Polygon',
      coordinates: [
        [
          [-1, -1],
          [2, 0],
          [0, 2],
          [-1, -1]
        ]
      ]
    })
    expect(triangle.coordinates[0][0]).toEqual([0, 0]) // the original is not touched
  })
  it('turns the middle of a segment into a point', () => {
    const mid = handlesOf(triangle).find((h) => h.mid && h.index === 0)!
    expect(mid.at).toEqual([1, 0])
    expect(moveHandle(triangle, mid, [1, -1])).toMatchObject({
      coordinates: [
        [
          [0, 0],
          [1, -1],
          [2, 0],
          [0, 2],
          [0, 0]
        ]
      ]
    })
  })
  it('changes only the part that was touched', () => {
    const two: GeoJSON.MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [triangle.coordinates, triangle.coordinates]
    }
    const moved = moveHandle(two, point(two, 1, 1), [5, 0]) as GeoJSON.MultiPolygon
    expect(moved.coordinates[0]).toEqual(triangle.coordinates)
    expect(moved.coordinates[1][0][1]).toEqual([5, 0])
  })
  it('does not go below the fewest points of a shape', () => {
    expect(canRemovePoint(triangle, point(triangle, 0))).toBe(false)
    const { geometry } = addPoint(triangle, point(triangle, 2), [-1, 1])
    expect(canRemovePoint(geometry, point(geometry, 0))).toBe(true)
    expect(removePoint(geometry, point(geometry, 0))).toMatchObject({
      coordinates: [
        [
          [2, 0],
          [0, 2],
          [-1, 1],
          [2, 0]
        ]
      ]
    })
  })
  it('builds a line from nothing', () => {
    const first = addPoint(emptyGeometry('line'), null, [0, 0])
    expect(isComplete(first.geometry)).toBe(false)
    const second = addPoint(first.geometry, first.handle, [1, 0])
    expect(second.geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [0, 0],
        [1, 0]
      ]
    })
    expect(isComplete(second.geometry)).toBe(true)
  })
  it('lets a line snap to itself but not to the point being moved', () => {
    const line: GeoJSON.LineString = {
      type: 'LineString',
      coordinates: [
        [0, 0],
        [1, 0],
        [2, 0]
      ]
    }
    expect(ownTargets(line, point(line, 2))).toEqual([
      { type: 'LineString', coordinates: line.coordinates.slice(0, 2) }
    ])
    expect(ownTargets(triangle, point(triangle, 0))).toEqual([])
  })
})

describe('describeGeometry', () => {
  // PostGIS on `geography`: ST_Length and ST_Area of the same shapes.
  it('agrees with the ellipsoid', () => {
    const line: GeoJSON.LineString = {
      type: 'LineString',
      coordinates: [
        [107, -6],
        [107.001, -6]
      ]
    }
    expect(describeGeometry(line)?.value).toMatch(/^110[.,]7 m$/)
  })
})
