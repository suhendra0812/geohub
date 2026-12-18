import type { GeometryType } from './geometry';
import type { DatasetFieldSchema, ExternalServiceType, LayerStyle, OgcLayerSource } from './layer';

export interface GeoDataset {
  id: string;
  title: string;
  description: string;
  category: 'Administrative' | 'Infrastructure' | 'Environment' | 'Hazards' | 'Energy' | 'User' | 'dataset saya' | 'dataset sample';
  itemType: 'vector' | 'raster' | 'live';
  sourceType?: 'geojson' | 'vector';
  geometryType: GeometryType;
  tags: string[];
  featureCount: number;
  defaultStyle: LayerStyle;
  tileUrl?: string;
  sourceLayer?: string;
  assetId?: string;
  schema?: DatasetFieldSchema[];
  config?: Record<string, unknown>;
  serviceType?: ExternalServiceType;
  ogc?: OgcLayerSource;
  /** Hosted raster: the API path of its COG. */
  url?: string;
  /** Extent `[west, south, east, north]` in EPSG:4326, to zoom to. */
  bounds?: [number, number, number, number];
  fetchData: () => Promise<GeoJSON.FeatureCollection> | GeoJSON.FeatureCollection;
}
