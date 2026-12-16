import React, { useCallback, useRef, useState } from 'react';
import { tx } from '../../i18n';
import {
  LayerItem,
  LayerStyle,
  GeoDataset,
  DatasetFieldSchema
} from '../../types/map';

function inferDataType(v: unknown): DatasetFieldSchema['dataType'] {
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'decimal';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return 'date';
  return 'text';
}

function inferSchemaFromFeatures(features: GeoJSON.Feature[]): DatasetFieldSchema[] {
  const keys = new Set<string>();
  features.forEach((f) => {
    if (f.properties) Object.keys(f.properties).forEach((k) => keys.add(k));
  });
  // Use first non-null sample per key for type inference
  return Array.from(keys).map((name) => {
    let sample: unknown = undefined;
    for (const f of features) {
      const v = f.properties?.[name];
      if (v !== null && v !== undefined && v !== '') { sample = v; break; }
    }
    return { name, alias: name, dataType: inferDataType(sample), nullable: true };
  });
}

function dominantCleanType(features: GeoJSON.Feature[]): LayerItem['geometryType'] {
  const counts: Record<string, number> = {};
  features.forEach((f) => {
    const t = (f.geometry as any)?.type;
    if (!t || t === 'GeometryCollection') return;
    const clean = String(t).replace('Multi', '');
    counts[clean] = (counts[clean] || 0) + 1;
  });
  let best: LayerItem['geometryType'] = 'Point';
  let bestN = -1;
  (['Point', 'LineString', 'Polygon'] as const).forEach((c) => {
    const n = counts[c] || 0;
    if (n > bestN) { bestN = n; best = c; }
  });
  if (bestN <= 0) {
    const first = (features[0]?.geometry as any)?.type;
    if (first) return String(first).replace('Multi', '') as LayerItem['geometryType'];
  }
  return best;
}

function cloneFeatureCollection(fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(fc);
    } catch (err) {
      console.warn('structuredClone failed, falling back to JSON clone:', err);
    }
  }
  return JSON.parse(JSON.stringify(fc));
}

function normalizeImportedFeatures(fc: GeoJSON.FeatureCollection): GeoJSON.Feature[] {
  return (fc.features || [])
    .filter((f) => f && (f as any).type === 'Feature')
    .map((f, i) => {
      const feat = f as GeoJSON.Feature;
      // Ensure properties object
      if (!feat.properties || typeof feat.properties !== 'object') {
        (feat as any).properties = {};
      }
      // Ensure stable id for React keys + editor sync
      if ((feat as any).id === undefined || (feat as any).id === null) {
        (feat as any).id = `imp-${Date.now()}-${i}`;
      }
      return feat;
    })
    .filter((f) => {
      // Keep features even with null geometry (attribute-only rows), but drop
      // completely malformed entries without geometry key
      return (f as any).geometry !== undefined;
    });
}

function mergeSchema(base: DatasetFieldSchema[] | undefined, features: GeoJSON.Feature[]): DatasetFieldSchema[] | undefined {
  if (!base || base.length === 0) return base;
  const known = new Set(base.map((s) => s.name));
  const inferred = inferSchemaFromFeatures(features);
  const extra = inferred.filter((s) => !known.has(s.name));
  if (extra.length === 0) return base;
  return [...base, ...extra];
}

export function useLayers(options: {
  layers: LayerItem[];
  setLayers: React.Dispatch<React.SetStateAction<LayerItem[]>>;
  persistLayerData: (layer: LayerItem) => Promise<boolean>;
  fitBounds: (data?: GeoJSON.FeatureCollection, padding?: number, maxZoom?: number) => void;
  removeLayerFromMap: (layerId: string) => void;
  onPersistNotice: (ok: boolean, silent?: boolean) => void;
}) {
  const { layers, setLayers, persistLayerData, fitBounds, removeLayerFromMap, onPersistNotice } = options;

  const [editingLayer, setEditingLayer] = useState<LayerItem | null>(null);
  const [selectedTableLayerId, setSelectedTableLayerId] = useState<string | null>(null);

  const layersRef = useRef<LayerItem[]>([]);
  const selectedTableLayerIdRef = useRef<string | null>(null);
  const persistLayerDataRef = useRef(persistLayerData);
  const crudNoticeTimerRef = useRef<number | null>(null);

  layersRef.current = layers;
  persistLayerDataRef.current = persistLayerData;
  selectedTableLayerIdRef.current = selectedTableLayerId;

  const handleToggleLayerVisibility = useCallback((layerId: string) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l))
    );
  }, [setLayers]);

  const handleChangeLayerOpacity = useCallback((layerId: string, opacity: number) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, opacity } : l))
    );
  }, [setLayers]);

  const handleRemoveLayer = useCallback(
    (layerId: string) => {
      removeLayerFromMap(layerId);
      setLayers((prev) => prev.filter((l) => l.id !== layerId));
      setSelectedTableLayerId((cur) =>
        cur === layerId ? layersRef.current[0]?.id || null : cur
      );
    },
    [removeLayerFromMap, setLayers]
  );

  const handleMoveLayer = useCallback((layerId: string, direction: 'up' | 'down') => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === layerId);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const arr = [...prev];
      const temp = arr[idx];
      arr[idx] = arr[targetIdx];
      arr[targetIdx] = temp;
      return arr;
    });
  }, [setLayers]);

  const handleZoomToLayer = useCallback(
    (layerId: string) => {
      const layer = layersRef.current.find((l) => l.id === layerId);
      if (!layer) return;
      if (layer.bounds) return fitBounds(boundsBox(layer.bounds), 80, 18);
      if (layer.itemType === 'raster') return;
      fitBounds(layer.data, 80, 14);
    },
    [fitBounds]
  );

  const handleUpdateStyle = useCallback((layerId: string, newStyle: LayerStyle) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, style: newStyle } : l))
    );
  }, [setLayers]);

  const handleAddDataset = useCallback(
    async (dataset: GeoDataset) => {
      if (layersRef.current.some((l) => l.id === dataset.id)) {
        handleZoomToLayer(dataset.id);
        return;
      }
      const raw =
        typeof dataset.fetchData === 'function' ? await dataset.fetchData() : dataset.fetchData;
      // Deep-clone so edits to the layer never mutate shared catalog constants
      const data = raw ? cloneFeatureCollection(raw) : undefined;
      const newLayer: LayerItem = {
        id: dataset.id,
        name: dataset.title,
        description: dataset.description,
        itemType: dataset.itemType,
        sourceType: dataset.sourceType ?? 'geojson',
        geometryType: dataset.geometryType,
        visible: true,
        opacity: 0.9,
        style: { ...dataset.defaultStyle },
        data,
        tileUrl: dataset.tileUrl,
        sourceLayer: dataset.sourceLayer,
        isLive: dataset.itemType === 'live',
        assetId: dataset.assetId,
        schema: dataset.schema ? [...dataset.schema] : undefined,
        config: dataset.config ? { ...(dataset.config as object) } as Record<string, unknown> : undefined,
        serviceType: dataset.serviceType,
        ogc: dataset.ogc ? { ...dataset.ogc } : undefined,
        url: dataset.url,
        bounds: dataset.bounds,
        isUserDataset: dataset.category === 'dataset saya' || !!dataset.assetId
      };
      setLayers((prev) => [newLayer, ...prev]);
      setSelectedTableLayerId(newLayer.id);
      if (dataset.bounds) {
        fitBounds(boundsBox(dataset.bounds), 80, 18);
      } else if (data && Array.isArray(data.features) && data.features.length > 0) {
        fitBounds(data, 80, 12);
      }
    },
    [handleZoomToLayer, fitBounds, setLayers]
  );

  const handleImportGeoJson = useCallback(
    (input: GeoJSON.FeatureCollection, name: string) => {
      const features = normalizeImportedFeatures(input);
      if (features.length === 0) return;
      const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
      const cleanType = dominantCleanType(features);
      const schema = inferSchemaFromFeatures(features);
      const labelField = schema.find((s) => /name|title|label|nama|judul/i.test(s.name))?.name
        || schema[0]?.name;
      const newLayer: LayerItem = {
        id: 'imported-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        name: name?.trim() || tx('Impor GeoJSON', 'GeoJSON import'),
        itemType: 'vector',
        sourceType: 'geojson',
        geometryType: cleanType,
        visible: true,
        opacity: 0.9,
        style: {
          fillColor: '#38bdf8',
          fillOpacity: 0.45,
          strokeColor: '#0284c7',
          strokeWidth: 2,
          circleColor: '#38bdf8',
          circleRadius: 7,
          circleStrokeColor: '#ffffff',
          circleStrokeWidth: 1.5,
          labelField,
          showLabels: false
        },
        data,
        schema,
        config: {},
        // Imported files are user data: editable in table + geo-editor.
        // No assetId yet, so persistence is in-memory until saved as map/asset.
        isUserDataset: true
      };
      setLayers((prev) => [newLayer, ...prev]);
      setSelectedTableLayerId(newLayer.id);
      fitBounds(data, 80, 14);
    },
    [fitBounds, setLayers]
  );

  // Add an OGC service layer (WFS/WMS/WMTS) produced by the OGC import tool.
  const handleAddOgcLayer = useCallback(
    (layer: LayerItem) => {
      if (!layer || !layer.id) return;
      if (layersRef.current.some((l) => l.id === layer.id)) {
        handleZoomToLayer(layer.id);
        return;
      }
      setLayers((prev) => [layer, ...prev]);
      setSelectedTableLayerId(layer.id);
      if (layer.data && Array.isArray(layer.data.features) && layer.data.features.length > 0) {
        fitBounds(layer.data, 90, 14);
      }
    },
    [handleZoomToLayer, fitBounds, setLayers]
  );

  const handleZoomToFeature = useCallback(
    (feature: GeoJSON.Feature) => {
      const singleFc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [feature] };
      fitBounds(singleFc, 120, 15);
    },
    [fitBounds]
  );

  const replaceLayerData = useCallback(
    (layerId: string, data: GeoJSON.FeatureCollection, opts?: { silent?: boolean; persist?: boolean }) => {
      const layer = layersRef.current.find((l) => l.id === layerId);
      if (!layer) return;
      const safeData = data && Array.isArray(data.features)
        ? data
        : { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;
      // Keep schema in sync when edits introduce new property keys
      const mergedSchema = mergeSchema(layer.schema, safeData.features);
      const updated: LayerItem = { ...layer, data: safeData, ...(mergedSchema ? { schema: mergedSchema } : {}) };
      setLayers((prev) => prev.map((l) => (l.id === layerId ? updated : l)));
      // Already saved elsewhere (per-feature edits on hosted datasets).
      if (opts?.persist === false) return;
      persistLayerDataRef.current(updated).then((ok) => {
        if (!opts?.silent) onPersistNotice(ok);
      });
      if (crudNoticeTimerRef.current) window.clearTimeout(crudNoticeTimerRef.current);
      if (!opts?.silent) {
        crudNoticeTimerRef.current = window.setTimeout(() => onPersistNotice(true, true), 3000);
      }
    },
    [setLayers, onPersistNotice]
  );

  const handleAddFeature = useCallback(
    (layerId: string, feature: GeoJSON.Feature) => {
      const layer = layersRef.current.find((l) => l.id === layerId);
      if (!layer) return;
      const current = layer.data || { type: 'FeatureCollection', features: [] };
      const next: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [...current.features, feature]
      };
      replaceLayerData(layerId, next);
    },
    [replaceLayerData]
  );

  const handleUpdateFeature = useCallback(
    (layerId: string, index: number, feature: GeoJSON.Feature) => {
      const layer = layersRef.current.find((l) => l.id === layerId);
      if (!layer || !layer.data) return;
      const features = [...layer.data.features];
      if (index < 0 || index >= features.length) return;
      features[index] = feature;
      const next: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
      replaceLayerData(layerId, next);
    },
    [replaceLayerData]
  );

  const handleDeleteFeature = useCallback(
    (layerId: string, index: number) => {
      const layer = layersRef.current.find((l) => l.id === layerId);
      if (!layer || !layer.data) return;
      const features = layer.data.features.filter((_, i) => i !== index);
      const next: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
      replaceLayerData(layerId, next);
    },
    [replaceLayerData]
  );

  return {
    layersRef,
    editingLayer,
    setEditingLayer,
    selectedTableLayerId,
    selectedTableLayerIdRef,
    setSelectedTableLayerId,
    replaceLayerData,
    handleToggleLayerVisibility,
    handleChangeLayerOpacity,
    handleRemoveLayer,
    handleMoveLayer,
    handleZoomToLayer,
    handleUpdateStyle,
    handleAddDataset,
    handleImportGeoJson,
    handleAddOgcLayer,
    handleZoomToFeature,
    handleAddFeature,
    handleUpdateFeature,
    handleDeleteFeature
  };
}
/** A rectangle for `[west, south, east, north]`, to fit the map to. */
function boundsBox([w, s, e, n]: [number, number, number, number]): GeoJSON.FeatureCollection {
  const box: GeoJSON.Feature = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } };
  return { type: 'FeatureCollection', features: [box] };
}
