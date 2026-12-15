// Hosted rasters: Cloud Optimized GeoTIFFs in EPSG:3857, read in the browser with range requests
// through the API (`/api/assets/{id}/raster/cog`), which checks the asset's access on each request.

import * as maplibregl from 'maplibre-gl';
import { cogProtocol, setRequestHeaders } from '@geomatico/maplibre-cog-protocol';
import { getToken, onRefresh } from '../services/api/http';

export { cogPath, isCogLayer } from './cogUrl';

let registered = false;

/** The protocol reads the COG with its own fetch, so it needs the session token as a header. */
export function syncCogAuth(): void {
  const token = getToken();
  setRequestHeaders(token ? { Authorization: `Bearer ${token}` } : {});
}

/** Registers the `cog://` protocol once per page and keeps its token current. */
export function registerCogProtocol(): void {
  if (!registered) {
    registered = true;
    maplibregl.addProtocol('cog', cogProtocol);
    onRefresh(() => syncCogAuth());
  }
  syncCogAuth();
}

/** The MapLibre source URL of a hosted raster. */
export function cogSourceUrl(path: string): string {
  return 'cog://' + window.location.origin + path;
}
