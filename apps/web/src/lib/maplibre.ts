// Configure MapLibre once, from the lazily-loaded map chunks only, so the
// portal shell does not download the map engine.
import * as maplibregl from 'maplibre-gl';
import maplibreGlWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { getToken } from '../services/api/http';

maplibregl.setWorkerUrl(maplibreGlWorkerUrl);

/** Attach the access token to same-origin API tile requests (private datasets). */
export function transformRequest(url: string): maplibregl.RequestParameters {
  if (url.startsWith(window.location.origin + '/api/') || url.startsWith('/api/')) {
    const token = getToken();
    return token ? { url, headers: { Authorization: `Bearer ${token}` } } : { url };
  }
  return { url };
}

export { maplibregl };
