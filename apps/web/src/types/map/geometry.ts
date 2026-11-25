export type GeometryType = 'Point' | 'LineString' | 'Polygon' | 'MultiPoint' | 'MultiLineString' | 'MultiPolygon';

export type MeasurementMode = 'none' | 'distance' | 'area';

export type DrawMode = 'none' | 'point' | 'line' | 'polygon';

// Geoman simple-editing tools exposed in the Map Studio toolbox.
export type EditorGeomanTool = 'point' | 'line' | 'polygon' | 'edit' | 'delete';

export interface FeatureProperties {
  [key: string]: any;
}

export interface SpatialBookmark {
  id: string;
  name: string;
  flag?: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}
