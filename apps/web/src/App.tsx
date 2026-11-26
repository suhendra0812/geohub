import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import 'maplibre-gl-geo-editor/style.css';
import '@geoman-io/maplibre-geoman-free/dist/maplibre-geoman.css';
import type { AttributeSchema, AttributeFieldDefinition } from 'maplibre-gl-geo-editor';

import { BASEMAPS, DEFAULT_BASEMAP } from './services/basemaps';
import { useTheme } from './theme';
import { updateAsset, replaceFeatures } from './services/api';
import { syncLayersToMap, removeLayerFromMap, styleReady } from './lib/mapSync';
import { buildMeasurementGeoJson } from './lib/geometry';
import { computeScaleBar } from './lib/scaleBar';
import { LayerItem, BasemapOption } from './types/map';

import { useMap } from './app/hooks/useMap';
import { useLayers } from './app/hooks/useLayers';
import { useMeasurement } from './app/hooks/useMeasurement';
import { useMapProject } from './app/hooks/useMapProject';
import { SaveMapModal } from './app/components/SaveMapModal';
import { useLanguage, tx } from './i18n';

import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import { MapTools } from './components/MapTools';
import { MapCanvasToolbar } from './components/MapCanvasToolbar';
import { AttributeTable } from './components/AttributeTable';
import { FeaturePopup, type PopupHit } from './components/FeaturePopup';
import { LayerPanel, LayerSettingsStrip, type LayerTab } from './components/layer-panel/LayerPanel';
import { layerPopup } from './lib/layerView';
import { MapNavSidebar } from './components/MapNavSidebar';

const backendUrl = (path: string): string => {
  const base = import.meta.env.VITE_BACKEND_URL as string | undefined;
  if (!base) return path;
  return `${base.replace(/\/$/, '')}${path}`;
};

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function mapFieldType(dataType?: string): AttributeFieldDefinition['type'] {
  if (dataType === 'integer' || dataType === 'decimal') return 'number';
  if (dataType === 'boolean') return 'boolean';
  if (dataType === 'date') return 'date';
  return 'string';
}

// Convert a layer's field schema into the geo-editor attribute panel schema.
function layerToAttributeSchema(layer: LayerItem): AttributeSchema | undefined {
  const schema = layer?.schema;
  if (!schema || schema.length === 0) return undefined;
  const common = schema.map((f) => ({
    name: f.name,
    label: f.alias || f.name,
    type: mapFieldType(f.dataType),
    required: f.nullable === false
  }));
  return { common };
}

// Strip the geo-editor/geoman internal `__` properties before committing to a layer.
function sanitizeEditorFeatures(fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const features = (fc.features || []).map((f) => {
    const props: Record<string, any> = {};
    if (f.properties) {
      for (const [k, v] of Object.entries(f.properties)) {
        if (!k.startsWith('__')) props[k] = v;
      }
    }
    return { ...f, properties: props };
  });
  return { type: 'FeatureCollection', features };
}

export default function MapStudioApp() {
  const { t } = useLanguage();
  const { theme } = useTheme();
  // Default basemap follows the UI theme; a saved map's basemap (applied later) wins.
  const [currentBasemap, setCurrentBasemap] = useState<BasemapOption>(
    () => BASEMAPS.find((b) => b.id === (theme === 'dark' ? 'ofm-dark' : 'ofm-liberty')) ?? DEFAULT_BASEMAP
  );

  const {
    mapContainer,
    mapRef,
    editorRef,
    activeEditorTool,
    setEditorTool,
    isWebGLSupported,
    mapCoords,
    setMapCoords,
    is3d,
    isFullscreen,
    setClickContext,
    registerEditorSyncHandlers,
    loadFeaturesIntoEditor,
    clearEditorFeatures,
    flyToView,
    fitBoundsToData,
    selectBookmark,
    toggle3d,
    resetBearing,
    resetExtent,
    zoomIn,
    zoomOut,
    toggleFullscreen,
    locate,
    exportScreenshot
  } = useMap(currentBasemap);

  const [layers, setLayers] = useState<LayerItem[]>([]);
  const layersRef = useRef<LayerItem[]>([]);
  layersRef.current = layers;

  // ---- pop-up state (fed into map click context) ----
  const [popupHits, setPopupHits] = useState<PopupHit[] | null>(null);
  const [highlight, setHighlight] = useState<{ layerId: string; fid: number } | null>(null);
  const [crudNotice, setCrudNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // ---- layer selection, properties panel and attribute table (per layer) ----
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<LayerTab>('style');
  const [panelOpen, setPanelOpen] = useState(false);
  const [tableLayerId, setTableLayerId] = useState<string | null>(null);
  const [tableHeight, setTableHeight] = useState(() =>
    typeof window !== 'undefined' ? Math.round(Math.min(360, Math.max(220, window.innerHeight * 0.34))) : 300
  );

  const {
    measurementMode,
    measurePoints,
    setMeasurementMode,
    addMeasurePoint,
    clearMeasurement,
    measurementValue
  } = useMeasurement();

  // ---- layer projection persistence (backend) ----
  const persistLayerData = useCallback(async (layer: LayerItem): Promise<boolean> => {
    if (!layer.assetId || !layer.isUserDataset) return true;
    try {
      const data = (layer.data as GeoJSON.FeatureCollection) || { type: 'FeatureCollection', features: [] };
      if (layer.config?.kind === 'ogc') {
        // OGC (WFS) edits are kept as a snapshot on the service asset.
        await updateAsset(layer.assetId, { config: { ...(layer.config || {}), data } });
      } else {
        // Hosted datasets: features table (versioned, policy-checked, sync-aware).
        await replaceFeatures(layer.assetId, data);
      }
      return true;
    } catch (err) {
      console.error('Failed to persist layer data:', err);
      return false;
    }
  }, []);

  const onPersistNotice = useCallback((ok: boolean, silent = false) => {
    if (silent) {
      setCrudNotice(null);
      return;
    }
    setCrudNotice(
      ok
        ? { kind: 'ok', text: tx('Data tersimpan di backend.', 'Data saved to the backend.') }
        : { kind: 'err', text: tx('Gagal menyimpan ke backend.', 'Failed to save to the backend.') }
    );
  }, []);

  // ---- map actions shims ----
  const fitBounds = useCallback(
    (data?: GeoJSON.FeatureCollection, padding = 80, maxZoom = 14) =>
      fitBoundsToData(data, padding, maxZoom),
    [fitBoundsToData]
  );

  const removeLayerFromMapCb = useCallback(
    (layerId: string) => removeLayerFromMap(mapRef.current, layerId),
    [mapRef]
  );

  // ---- geo-editor drawing target (declared early: table-edit wrappers below need it) ----
  const [editingTargetLayerId, setEditingTargetLayerId] = useState<string | null>(null);
  const editingTargetRef = useRef<string | null>(null);
  editingTargetRef.current = editingTargetLayerId;

  const {
    replaceLayerData,
    handleToggleLayerVisibility,
    handleChangeLayerOpacity,
    handleRemoveLayer,
    handleMoveLayer,
    handleZoomToLayer,
    handleAddDataset,
    handleImportGeoJson,
    handleAddOgcLayer,
    handleZoomToFeature,
    handleUpdateFeature: baseUpdateFeature,
    handleDeleteFeature: baseDeleteFeature
  } = useLayers({
    layers,
    setLayers,
    persistLayerData,
    fitBounds,
    removeLayerFromMap: removeLayerFromMapCb,
    onPersistNotice
  });

  // Table edits on the active geo-editor target must also refresh the editor
  // contents, otherwise the next editor sync would overwrite the table change.
  const handleUpdateFeature = useCallback(
    (layerId: string, index: number, feature: GeoJSON.Feature) => {
      baseUpdateFeature(layerId, index, feature);
      if (editingTargetRef.current === layerId) {
        const layer = layersRef.current.find((l) => l.id === layerId);
        if (!layer?.data) return;
        const next: GeoJSON.FeatureCollection = {
          type: 'FeatureCollection',
          features: layer.data.features.map((f, i) => (i === index ? feature : f)),
        };
        void loadFeaturesIntoEditor(next);
      }
    },
    [baseUpdateFeature, loadFeaturesIntoEditor]
  );

  const handleDeleteFeature = useCallback(
    (layerId: string, index: number) => {
      baseDeleteFeature(layerId, index);
      if (editingTargetRef.current === layerId) {
        const layer = layersRef.current.find((l) => l.id === layerId);
        if (!layer?.data) return;
        const next: GeoJSON.FeatureCollection = {
          type: 'FeatureCollection',
          features: layer.data.features.filter((_, i) => i !== index),
        };
        void loadFeaturesIntoEditor(next);
      }
    },
    [baseDeleteFeature, loadFeaturesIntoEditor]
  );

  const {
    projectName,
    hasUnsavedChanges,
    assetLoading,
    showSaveModal,
    saveTitle,
    setSaveTitle,
    saveDesc,
    setSaveDesc,
    saving,
    saveMsg,
    setShowSaveModal,
    handleBeforeNavigate,
    handleSaveMap,
    handleSaveAsMap,
    submitSaveMap
  } = useMapProject({
    currentBasemap,
    mapCoords,
    layers,
    setCurrentBasemap,
    setMapCoords,
    setLayers
  });

  // Push the geo-editor feature collection back into the target layer (no toast).
  const syncEditorToLayer = useCallback(
    (layerId: string) => {
      const editor = editorRef.current;
      if (!editor) return;
      const fc = editor.getAllFeatureCollection();
      if (!fc) return;
      replaceLayerData(layerId, sanitizeEditorFeatures(fc), { silent: true });
    },
    [editorRef, replaceLayerData]
  );

  // A feature was finished in the geo-editor.
  const handleEditorFeatureCreated = useCallback(
    (feature: GeoJSON.Feature) => {
      const targetId = editingTargetRef.current;
      if (targetId) {
        syncEditorToLayer(targetId);
        return;
      }
      if (!feature?.geometry) return;
      const geometryType = (feature.geometry.type || 'Point').replace('Multi', '') as LayerItem['geometryType'];
      if ((feature as any).id === undefined || (feature as any).id === null) {
        (feature as any).id = `draw-${Date.now()}`;
      }
      if (!feature.properties || typeof feature.properties !== 'object') {
        (feature as any).properties = {};
      }
      const propKeys = Object.keys(feature.properties || {});
      const name = String((feature.properties as any)?.name || 'Fitur_' + Date.now());
      const newLayer: LayerItem = {
        id: 'user-draw-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        name,
        itemType: 'vector',
        sourceType: 'geojson',
        geometryType,
        visible: true,
        opacity: 0.85,
        style: {
          fillColor: '#8b5cf6',
          fillOpacity: 0.45,
          strokeColor: '#7c3aed',
          strokeWidth: 2.5,
          circleColor: '#8b5cf6',
          circleRadius: 7,
          circleStrokeColor: '#ffffff',
          circleStrokeWidth: 1.5,
          labelField: propKeys[0] || 'name',
          showLabels: false
        },
        data: { type: 'FeatureCollection', features: [feature] },
        schema: propKeys.map((k) => ({ name: k, alias: k, dataType: 'text' as const, nullable: true })),
        config: {},
        isUserDataset: true
      };
      setLayers((prev) => [newLayer, ...prev]);
      setEditingTargetLayerId(newLayer.id);
      setSelectedLayerId(newLayer.id);
    },
    [syncEditorToLayer]
  );

  // Live edits from the layer properties panel (filter, style, pop-up, labels, fields, expressions).
  const handleUpdateLayer = useCallback((layerId: string, patch: Partial<LayerItem>) => {
    setLayers((prev) => prev.map((l) => (l.id === layerId ? { ...l, ...patch } : l)));
  }, []);

  const openLayerSettings = useCallback((layerId: string, tab: LayerTab) => {
    setSelectedLayerId(layerId);
    setPanelTab(tab);
    setPanelOpen(true);
  }, []);

  const openTable = useCallback((layerId: string) => {
    setSelectedLayerId(layerId);
    setTableLayerId((cur) => (cur === layerId ? null : layerId));
  }, []);

  // Keep selection / table / pop-up pointing at existing layers.
  useEffect(() => {
    const ids = new Set(layers.map((l) => l.id));
    if (selectedLayerId && !ids.has(selectedLayerId)) setSelectedLayerId(layers[0]?.id ?? null);
    if (!selectedLayerId && layers.length) setSelectedLayerId(layers[0].id);
    if (tableLayerId && !ids.has(tableLayerId)) setTableLayerId(null);
    if (popupHits && popupHits.some((h) => !ids.has(h.layerId))) setPopupHits(null);
  }, [layers, selectedLayerId, tableLayerId, popupHits]);

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null;
  const tableLayer = layers.find((l) => l.id === tableLayerId) ?? null;

  // Wire the geo-editor callbacks into the app once.
  useEffect(() => {
    registerEditorSyncHandlers({
      onFeatureCreated: handleEditorFeatureCreated,
      onDataChanged: () => {
        const targetId = editingTargetRef.current;
        if (targetId) syncEditorToLayer(targetId);
      }
    });
  }, [registerEditorSyncHandlers, handleEditorFeatureCreated, syncEditorToLayer]);

  const startEditingLayer = useCallback(
    (layer: LayerItem) => {
      // Raster / live layers have no editable vector data
      if (layer.itemType !== 'vector' || layer.isLive || !layer.data) return;
      setEditingTargetLayerId(layer.id);
      editorRef.current?.setAttributeSchema(layerToAttributeSchema(layer) || { common: [] });
      void loadFeaturesIntoEditor(layer.data || EMPTY_FC);
      // Bring the target into view so users see what they are editing…
      if (layer.data && layer.data.features.length > 0) {
        fitBoundsToData(layer.data, 80, 14);
      }
      // …and arm vertex editing right away so clicking/dragging features on
      // the map edits them immediately (no extra toolbox tap required).
      // Skip when already editing (switching targets must not toggle it off).
      if (activeEditorTool !== 'edit') void setEditorTool('edit');
    },
    [loadFeaturesIntoEditor, fitBoundsToData, setEditorTool, activeEditorTool]
  );

  const stopEditingLayer = useCallback(() => {
    setEditingTargetLayerId(null);
    void setEditorTool(null);
    clearEditorFeatures();
  }, [setEditorTool, clearEditorFeatures]);

  const toggleEditingLayer = useCallback(
    (layer: LayerItem) => {
      if (editingTargetRef.current === layer.id) {
        stopEditingLayer();
      } else {
        startEditingLayer(layer);
      }
    },
    [startEditingLayer, stopEditingLayer]
  );

  // If the editing target layer is removed, stop editing.
  useEffect(() => {
    if (editingTargetLayerId && !layers.some((l) => l.id === editingTargetLayerId)) {
      stopEditingLayer();
    }
  }, [layers, editingTargetLayerId, stopEditingLayer]);

  // Feed the map click handler with the latest interactive context.
  useEffect(() => {
    const layerNamesBySuffixId: Record<string, string> = {};
    layers.forEach((l) => {
      layerNamesBySuffixId[l.id] = l.name;
    });
    setClickContext({
      measurementMode,
      layerNamesBySuffixId,
      popupLayerIds: layers.filter((l) => l.visible && l.data && layerPopup(l).enabled).map((l) => l.id),
      onAddMeasurePoint: addMeasurePoint,
      onInspect: (info) => setPopupHits(info ? info.hits : null)
    });
  }, [layers, measurementMode, addMeasurePoint, setClickContext]);

  const onPopupActive = useCallback((hit: PopupHit | null) => {
    setHighlight(hit ? { layerId: hit.layerId, fid: hit.fid } : null);
  }, []);

  // Sync layer sources/styles to the map. The layer currently being edited is
  // rendered by the geo-editor instead of mapSync, so skip it here.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const syncLayers = editingTargetLayerId
      ? layers.filter((l) => l.id !== editingTargetLayerId)
      : layers;
    const syncFn = () => syncLayersToMap(map, syncLayers, highlight);
    if (styleReady(map)) {
      syncFn();
    } else {
      map.once('style.load', syncFn);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers, mapRef.current, editingTargetLayerId, highlight]);

  // Sync measurement overlay.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady(map)) return;
    try {
      const sourceId = 'measurement-source';
      const geoJson = buildMeasurementGeoJson(measurePoints, measurementMode);
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, { type: 'geojson', data: geoJson });
        map.addLayer({
          id: 'measurement-line-layer',
          type: measurementMode === 'area' ? 'fill' : 'line',
          source: sourceId,
          paint:
            measurementMode === 'area'
              ? { 'fill-color': '#f43f5e', 'fill-opacity': 0.3 }
              : { 'line-color': '#f43f5e', 'line-width': 3, 'line-dasharray': [2, 2] }
        } as any);
        map.addLayer({
          id: 'measurement-point-layer',
          type: 'circle',
          source: sourceId,
          filter: ['==', '$type', 'Point'],
          paint: {
            'circle-radius': 6,
            'circle-color': '#f43f5e',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff'
          }
        });
      } else {
        (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geoJson);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measurePoints, measurementMode]);

  if (!isWebGLSupported) {
    return <WebGLErrorScreen />;
  }

  const scale = computeScaleBar(mapCoords.lat, mapCoords.zoom);

  return (
    <div className="map-studio-app">
      <MapNavSidebar onBeforeNavigate={handleBeforeNavigate} />

      <div className="map-studio-content">
        <Navbar
          projectName={projectName}
          hasUnsavedChanges={hasUnsavedChanges}
          onSaveMap={handleSaveMap}
          onSaveAsMap={handleSaveAsMap}
        />

        <div className="map-studio-main">
          <Sidebar
            layers={layers}
            onToggleLayerVisibility={handleToggleLayerVisibility}
            onChangeLayerOpacity={handleChangeLayerOpacity}
            onRemoveLayer={handleRemoveLayer}
            onMoveLayer={handleMoveLayer}
            onZoomToLayer={handleZoomToLayer}
            selectedLayerId={selectedLayerId}
            onSelectLayer={setSelectedLayerId}
            onOpenSettings={openLayerSettings}
            onOpenTable={openTable}
            tableLayerId={tableLayerId}
            onAddDataset={handleAddDataset}
            onAddOgcLayer={handleAddOgcLayer}
            onImportGeoJson={handleImportGeoJson}
            editingTargetLayerId={editingTargetLayerId}
            onToggleEditingTarget={toggleEditingLayer}
          />

          <div className="map-center-col">
          <div className="map-view-wrapper">
            <div ref={mapContainer} className="map-canvas" />

            <MapTools
              measurementMode={measurementMode}
              onSetMeasurementMode={setMeasurementMode}
              onClearMeasurement={clearMeasurement}
              is3d={is3d}
              onToggle3d={toggle3d}
              onResetBearing={resetBearing}
              onResetExtent={resetExtent}
              measurementValue={measurementValue}
              editorTool={activeEditorTool}
              onSetEditorTool={(tool) => void setEditorTool(tool)}
              editingTargetName={
                editingTargetLayerId
                  ? layers.find((l) => l.id === editingTargetLayerId)?.name || null
                  : null
              }
              onCloseEditor={stopEditingLayer}
            />

            <MapCanvasToolbar
              currentBasemap={currentBasemap}
              onSelectBasemap={setCurrentBasemap}
              onSelectBookmark={(bm) => selectBookmark(bm.center, bm.zoom, bm.pitch, bm.bearing)}
              onExportScreenshot={exportScreenshot}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onToggleFullscreen={toggleFullscreen}
              onLocate={locate}
              isFullscreen={isFullscreen}
            />

            {popupHits && popupHits.length > 0 && (
              <FeaturePopup
                hits={popupHits}
                layers={layers}
                onClose={() => setPopupHits(null)}
                onActive={onPopupActive}
                onZoom={handleZoomToFeature}
                onOpenTable={openTable}
              />
            )}

            <div className="map-scale-bar" title={tx('Perkiraan skala', tx('Perkiraan skala', 'Approximate scale'))}>
              <div className="map-scale-line" style={{ width: `${scale.width}px` }}></div>
              <span className="map-scale-label">{scale.label}</span>
            </div>
          </div>

          {tableLayer && (
            <AttributeTable
              layer={tableLayer}
              height={tableHeight}
              onResize={setTableHeight}
              selectedFid={highlight && highlight.layerId === tableLayer.id ? highlight.fid : null}
              onSelectFeature={(fid) => setPopupHits([{ layerId: tableLayer.id, fid }])}
              onZoomToFeature={handleZoomToFeature}
              onUpdateFeature={handleUpdateFeature}
              onDeleteFeature={handleDeleteFeature}
              onOpenFilter={() => openLayerSettings(tableLayer.id, 'filter')}
              onClose={() => setTableLayerId(null)}
            />
          )}
          </div>

          {panelOpen && selectedLayer && (
            <LayerPanel
              layer={selectedLayer}
              tab={panelTab}
              onTab={setPanelTab}
              onChange={(patch) => handleUpdateLayer(selectedLayer.id, patch)}
              onClose={() => setPanelOpen(false)}
              onOpenTable={() => openTable(selectedLayer.id)}
            />
          )}
          <LayerSettingsStrip
            layer={selectedLayer}
            tab={panelTab}
            open={panelOpen && !!selectedLayer}
            onPick={(tab) => {
              if (panelOpen && tab === panelTab) setPanelOpen(false);
              else if (selectedLayer) openLayerSettings(selectedLayer.id, tab);
            }}
          />
        </div>

        {crudNotice && (
          <div className={`crud-notice crud-${crudNotice.kind}`}>
            {crudNotice.text}
            <button className="crud-notice-close" onClick={() => setCrudNotice(null)}>
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        )}

        {showSaveModal && (
          <SaveMapModal
            saving={saving}
            title={saveTitle}
            setTitle={setSaveTitle}
            desc={saveDesc}
            setDesc={setSaveDesc}
            layerCount={layers.length}
            basemapName={currentBasemap.name}
            msg={saveMsg}
            onClose={() => !saving && setShowSaveModal(false)}
            onSubmit={submitSaveMap}
          />
        )}
      </div>
    </div>
  );
}

function WebGLErrorScreen() {
  return (
    <div
      className="webgl-error-container"
      style={{
        height: '100vh',
        width: '100vw',
        background: '#0b1120',
        color: '#f8fafc',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px'
      }}
    >
      <div
        style={{
          maxWidth: '560px',
          background: '#1e293b',
          border: '1px solid #f59e0b',
          borderRadius: '12px',
          padding: '24px',
          boxShadow: '0 20px 40px rgba(0,0,0,0.6)'
        }}
      >
        <h2 style={{ color: '#fcd34d', marginBottom: '12px', fontSize: '18px' }}>
          <AlertTriangle size={18} strokeWidth={1.75} /> {tx('Akselerasi perangkat keras WebGL diperlukan', tx('Akselerasi perangkat keras WebGL diperlukan', 'WebGL Hardware Acceleration Required'))}
        </h2>
        <p style={{ color: '#94a3b8', fontSize: '13px', lineHeight: 1.5, marginBottom: '16px' }}>
          {tx(
            'MapLibre GL membutuhkan dukungan WebGL di browser. Pastikan akselerasi perangkat keras aktif di pengaturan browser (mis. Chrome:',
            'MapLibre GL requires WebGL support in your browser. Please ensure hardware acceleration is enabled in your browser settings (e.g. Chrome:'
          )}{' '}
          <code>chrome://settings/system</code> &gt; "Use graphics acceleration when available").
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{
            background: '#0284c7',
            color: 'white',
            border: 'none',
            padding: '8px 16px',
            borderRadius: '6px',
            cursor: 'pointer',
            fontWeight: 600
          }}
        >
          {tx('Coba lagi', tx('Coba lagi', 'Retry Initialization'))}
        </button>
      </div>
    </div>
  );
}