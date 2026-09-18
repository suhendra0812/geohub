import React, { useCallback, useRef, useState } from 'react';
import {
  LayerItem,
  LayerStyle,
  GeoDataset
} from '../../types/map';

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
      const data =
        typeof dataset.fetchData === 'function' ? await dataset.fetchData() : dataset.fetchData;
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
        schema: dataset.schema,
        config: dataset.config,
        serviceType: dataset.serviceType,
        ogc: dataset.ogc ? { ...dataset.ogc } : undefined,
        isUserDataset: dataset.category === 'dataset saya' || !!dataset.assetId
      };
      setLayers((prev) => [newLayer, ...prev]);
      setSelectedTableLayerId(newLayer.id);
      if (data && Array.isArray(data.features) && data.features.length > 0) {
        fitBounds(data, 80, 12);
      }
    },
    [handleZoomToLayer, fitBounds, setLayers]
  );

  const handleImportGeoJson = useCallback(
    (data: GeoJSON.FeatureCollection, name: string) => {
      const firstGeom = data.features[0]?.geometry?.type || 'Polygon';
      const cleanType = firstGeom.replace('Multi', '') as LayerItem['geometryType'];
      const newLayer: LayerItem = {
        id: 'imported-' + Date.now(),
        name,
        itemType: 'vector',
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
          labelField: Object.keys(data.features[0]?.properties || {})[0] || undefined,
          showLabels: false
        },
        data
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
    (layerId: string, data: GeoJSON.FeatureCollection, opts?: { silent?: boolean }) => {
      const layer = layersRef.current.find((l) => l.id === layerId);
      if (!layer) return;
      const updated: LayerItem = { ...layer, data };
      setLayers((prev) => prev.map((l) => (l.id === layerId ? updated : l)));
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