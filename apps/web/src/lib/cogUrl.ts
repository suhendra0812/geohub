// Where a hosted raster's Cloud Optimized GeoTIFF is served (see lib/cog.ts for rendering).

import type { LayerItem } from '../types/map';

// An optional `#color:...` fragment asks the protocol for a color ramp.
const COG_PATH = /^\/api\/assets\/[0-9a-f-]{36}\/raster\/cog(#.*)?$/;

export function cogPath(assetId: string): string {
  return `/api/assets/${assetId}/raster/cog`;
}

/** A layer that shows a hosted raster. */
export function isCogLayer(layer: Pick<LayerItem, 'itemType' | 'url'>): boolean {
  return layer.itemType === 'raster' && !!layer.url && COG_PATH.test(layer.url);
}
