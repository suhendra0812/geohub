import type { LayerStyle } from './layer';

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
    data?: GeoJSON.FeatureCollection;
  }>;
}
