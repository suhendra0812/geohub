// A Map Studio map linked into an app: loaded at runtime (never copied), so the
// app always shows the map as it was last saved. Dataset layers take their
// features from the app's dataset cache so app filters apply to them.
import { useEffect, useMemo, useState } from 'react';
import { fetchAsset } from '../services/api';
import type { LayerItem, MapProjectConfig } from '../types/map';
import { normalizeLayers } from '../lib/mapProject';
import { filterRows, useAppData } from './data';

export interface LinkedMap {
  status: 'idle' | 'loading' | 'ready' | 'error';
  config?: MapProjectConfig;
  layers: LayerItem[];
  error?: string;
}

const IDLE: LinkedMap = { status: 'idle', layers: [] };
// Shared by the Map, Legend and Layers widgets; one fetch per map per page load.
const cache = new Map<string, Promise<LinkedMap>>();

function load(mapId: string): Promise<LinkedMap> {
  let p = cache.get(mapId);
  if (!p) {
    p = fetchAsset(mapId).then(
      (a) => {
        const config = a.config as unknown as MapProjectConfig;
        return { status: 'ready' as const, config, layers: normalizeLayers(Array.isArray(config?.layers) ? config.layers : []) };
      },
      (e: Error) => {
        cache.delete(mapId);
        return { status: 'error' as const, layers: [], error: e.message };
      },
    );
    cache.set(mapId, p);
  }
  return p;
}

export function useLinkedMap(mapId?: string): LinkedMap {
  const [state, setState] = useState<LinkedMap>(IDLE);
  useEffect(() => {
    if (!mapId) return setState(IDLE);
    let live = true;
    setState({ status: 'loading', layers: [] });
    void load(mapId).then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [mapId]);
  return state;
}

/** The linked map's layers as they should be drawn now: dataset layers filtered by the app, hidden ones off. */
export function useLinkedLayers(mapId?: string): LayerItem[] {
  const { layers } = useLinkedMap(mapId);
  const { datasets, ensure, filters, hidden } = useAppData();
  const ids = useMemo(() => [...new Set(layers.map((l) => l.assetId).filter((x): x is string => !!x))], [layers]);
  useEffect(() => ids.forEach(ensure), [ids, ensure]);
  return useMemo(
    () =>
      layers
        .filter((l) => !l.assetId || datasets[l.assetId]?.status !== 'error')
        .map((l) => {
          const visible = l.visible && !hidden[l.id];
          if (!l.assetId) return { ...l, visible };
          const rows = filterRows(datasets[l.assetId]?.features ?? [], filters, l.assetId).filter((f) => f.geometry);
          return { ...l, visible, data: { type: 'FeatureCollection', features: rows as GeoJSON.Feature[] } };
        }),
    [layers, datasets, filters, hidden],
  );
}
