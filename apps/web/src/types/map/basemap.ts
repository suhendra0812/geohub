export interface BasemapOption {
  id: string;
  name: string;
  description: string;
  category: 'Vector' | 'Raster' | 'Satellite' | 'Dark' | 'Terrain';
  previewColor: string;
  styleSpec: any;
}
