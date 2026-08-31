export type GeometryType = 'Point' | 'LineString' | 'Polygon' | 'MultiPoint' | 'MultiLineString' | 'MultiPolygon';

export interface LayerStyle {
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  strokeWidth: number;
  circleColor: string;
  circleRadius: number;
  circleStrokeColor: string;
  circleStrokeWidth: number;
  extrusionHeight?: number;
  labelField?: string;
  showLabels?: boolean;
}

export interface LayerItem {
  id: string;
  name: string;
  description?: string;
  itemType: 'vector' | 'raster' | 'live';
  sourceType?: 'geojson' | 'vector';
  geometryType: GeometryType;
  visible: boolean;
  opacity: number;
  style: LayerStyle;
  data?: GeoJSON.FeatureCollection;
  tileUrl?: string;
  sourceLayer?: string;
  url?: string;
  isLive?: boolean;
  lastUpdated?: string;
}

export interface GeoDataset {
  id: string;
  title: string;
  description: string;
  category: 'Administrative' | 'Infrastructure' | 'Environment' | 'Hazards' | 'Energy' | 'User';
  itemType: 'vector' | 'raster' | 'live';
  sourceType?: 'geojson' | 'vector';
  geometryType: GeometryType;
  tags: string[];
  featureCount: number;
  defaultStyle: LayerStyle;
  tileUrl?: string;
  sourceLayer?: string;
  fetchData: () => Promise<GeoJSON.FeatureCollection> | GeoJSON.FeatureCollection;
}

export interface BasemapOption {
  id: string;
  name: string;
  description: string;
  category: 'Vector' | 'Raster' | 'Satellite' | 'Dark' | 'Terrain';
  previewColor: string;
  styleSpec: any;
}

export type MeasurementMode = 'none' | 'distance' | 'area';
export type DrawMode = 'none' | 'point' | 'line' | 'polygon';

export interface SpatialBookmark {
  id: string;
  name: string;
  flag?: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface FeatureProperties {
  [key: string]: any;
}

export interface MapProjectConfig {
  title: string;
  description: string;
  version: string;
  createdAt: string;
  basemapId: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  layers: Array<{
    id: string;
    name: string;
    visible: boolean;
    opacity: number;
    style: LayerStyle;
    data: GeoJSON.FeatureCollection;
  }>;
}
