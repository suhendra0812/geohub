import type { GeometryType } from './geometry';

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

export interface DatasetFieldSchema {
  name: string;
  alias?: string;
  dataType?: 'text' | 'integer' | 'decimal' | 'boolean' | 'date' | string;
  nullable?: boolean;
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
  assetId?: string;
  schema?: DatasetFieldSchema[];
  isUserDataset?: boolean;
  config?: Record<string, unknown>;
}
