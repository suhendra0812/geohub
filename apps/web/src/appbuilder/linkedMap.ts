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
// In-flight loads only: widgets mounting together share one fetch, and every
// later mount refetches, so edits in Map Studio show up and nothing outlives a sign-out.
const inflight = new Map<string, Promise<LinkedMap>>();

function load(mapId: string): Promise<LinkedMap> {
  let p = inflight.get(mapId);
  if (!p) {
    p = fetchAsset(mapId)
      .then(
        (a) => {
          const config = a.config as unknown as MapProjectConfig;
          return { status: 'ready' as const, config, layers: normalizeLayers(Array.isArray(config?.layers) ? config.layers : []) };
        },
        (e: Error) => ({ status: 'error' as const, layers: [], error: e.message }),
      )
      .finally(() => inflight.delete(mapId));
    inflight.set(mapId, p);
  }
  return p;
}

/** A layer whose features live in a GeoHub dataset (Map Studio saves these without `data`). OGC service layers also carry an `assetId`, but of the service. */
export function isHostedDataset(l: LayerItem): boolean {
  return !!l.assetId && !l.data && !l.ogc && l.itemType !== 'raster';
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

/**
 * The linked map's layers as they should be drawn now: dataset layers filtered
 * by the app, hidden ones off. Only hosted dataset layers keep `assetId`
 * downstream: it marks a layer as an app dataset (selection, highlight).
 */
export function useLinkedLayers(mapId?: string): LayerItem[] {
  const { layers } = useLinkedMap(mapId);
  const { datasets, ensure, filters, hidden } = useAppData();
  const ids = useMemo(() => [...new Set(layers.filter(isHostedDataset).map((l) => l.assetId!))], [layers]);
  useEffect(() => ids.forEach(ensure), [ids, ensure]);
  return useMemo(
    () =>
      layers
        .filter((l) => !isHostedDataset(l) || datasets[l.assetId!]?.status !== 'error')
        .map((l) => {
          const visible = l.visible && !hidden[l.id];
          if (!isHostedDataset(l)) return { ...l, visible, assetId: undefined };
          const rows = filterRows(datasets[l.assetId!]?.features ?? [], filters, l.assetId!).filter((f) => f.geometry);
          return { ...l, visible, data: { type: 'FeatureCollection', features: rows as GeoJSON.Feature[] } };
        }),
    [layers, datasets, filters, hidden],
  );
}
