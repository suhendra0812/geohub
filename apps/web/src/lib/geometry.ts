export type SketchMode = 'none' | 'point' | 'line' | 'polygon' | 'distance' | 'area';

/**
 * Builds the measurement GeoJSON (line/polygon path + numbered vertices) from
 * an ordered list of clicked coordinates.
 */
export function buildMeasurementGeoJson(
  points: [number, number][],
  mode: 'none' | 'distance' | 'area'
): GeoJSON.FeatureCollection {
  return buildSketchGeoJson(points, mode === 'area' ? 'polygon' : 'line');
}

/**
 * Builds the drawing GeoJSON (line/polygon path + numbered vertices) from an
 * ordered list of placed coordinates.
 */
export function buildDrawingGeoJson(
  points: [number, number][],
  mode: 'none' | 'point' | 'line' | 'polygon'
): GeoJSON.FeatureCollection {
  return buildSketchGeoJson(points, mode === 'polygon' ? 'polygon' : 'line');
}

export function buildSketchGeoJson(
  points: [number, number][],
  mode: 'line' | 'polygon'
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [
    ...(points.length >= 2
      ? [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: mode === 'polygon' ? ('Polygon' as const) : ('LineString' as const),
              coordinates:
                mode === 'polygon'
                  ? ([...points, points[0]] as [number, number][])
                  : points
            }
          } as GeoJSON.Feature
        ]
      : []),
    ...points.map((pt, i) => ({
      type: 'Feature' as const,
      properties: { index: i + 1 },
      geometry: { type: 'Point' as const, coordinates: pt }
    }))
  ] as GeoJSON.Feature[];

  return { type: 'FeatureCollection', features };
}
