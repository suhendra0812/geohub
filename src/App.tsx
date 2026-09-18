import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';

import { DEFAULT_BASEMAP } from './services/basemaps';
import { updateAsset } from './services/api';
import { syncLayersToMap, removeLayerFromMap } from './lib/mapSync';
import { buildMeasurementGeoJson, buildDrawingGeoJson } from './lib/geometry';
import { computeScaleBar } from './lib/scaleBar';
import { LayerItem, BasemapOption } from './types/map';

import { useMap } from './app/hooks/useMap';
import { useLayers } from './app/hooks/useLayers';
import { useDrawing } from './app/hooks/useDrawing';
import { useMeasurement } from './app/hooks/useMeasurement';
import { useMapProject } from './app/hooks/useMapProject';
import { useBackendHealth } from './app/hooks/useBackendHealth';
import { SaveMapModal } from './app/components/SaveMapModal';
import FeatureEditorModal from './app/components/FeatureEditorModal';
import { useLanguage } from './i18n';

import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import { LayerStyler } from './components/LayerStyler';
import { MapTools } from './components/MapTools';
import { MapCanvasToolbar } from './components/MapCanvasToolbar';
import { AttributeTable } from './components/AttributeTable';
import { FeatureInspector } from './components/FeatureInspector';
import { MapNavSidebar } from './components/MapNavSidebar';

const backendUrl = (path: string): string => {
  const base = import.meta.env.VITE_BACKEND_URL as string | undefined;
  if (!base) return path;
  return `${base.replace(/\/$/, '')}${path}`;
};

export default function MapStudioApp() {
  const { t } = useLanguage();
  const [currentBasemap, setCurrentBasemap] = useState<BasemapOption>(DEFAULT_BASEMAP);

  const {
    mapContainer,
    mapRef,
    drawRef,
    isWebGLSupported,
    mapCoords,
    setMapCoords,
    is3d,
    isFullscreen,
    setClickContext,
    setDrawMode: setDrawModeOnMap,
    setHandleDrawnFeature,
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

  // ---- measurement / inspection state (fed into map click context) ----
  const [inspectedFeature, setInspectedFeature] = useState<{
    layerName: string;
    geometryType: string;
    properties: Record<string, any>;
    coordinates?: [number, number];
  } | null>(null);
  const [isAttributeTableOpen, setIsAttributeTableOpen] = useState(false);
  const [crudNotice, setCrudNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [placePointHandler, setPlacePointHandler] = useState<((coords: [number, number]) => void) | null>(null);
  const [attributePanelWidth, setAttributePanelWidth] = useState(560);

  const {
    measurementMode,
    measurePoints,
    setMeasurementMode,
    addMeasurePoint,
    clearMeasurement,
    measurementValue
  } = useMeasurement();

  const { healthy: backendHealthy, backendVersion, dbSchemaVersion } = useBackendHealth(backendUrl);

  // ---- layer projection persistence (backend) ----
  const persistLayerData = useCallback(async (layer: LayerItem): Promise<boolean> => {
    if (!layer.assetId || !layer.isUserDataset) return true;
    try {
      const config = { ...(layer.config || {}) };
      config.data = layer.data || { type: 'FeatureCollection', features: [] };
      await updateAsset(layer.assetId, {
        title: layer.name,
        description: layer.description || '',
        tags: Array.isArray(layer.config?.tags) ? (layer.config?.tags as string[]) : [],
        config
      });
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
        ? { kind: 'ok', text: 'Data tersimpan di backend.' }
        : { kind: 'err', text: 'Gagal menyimpan ke backend.' }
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

  const {
    editingLayer,
    setEditingLayer,
    selectedTableLayerId,
    selectedTableLayerIdRef,
    setSelectedTableLayerId,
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
  } = useLayers({
    layers,
    setLayers,
    persistLayerData,
    fitBounds,
    removeLayerFromMap: removeLayerFromMapCb,
    onPersistNotice
  });

  const {
    drawMode,
    setDrawMode,
    drawPoints,
    setDrawPoints,
    drawTargetLayerId,
    setDrawTargetLayerId,
    pendingDraw,
    armDrawMode,
    finishDrawing,
    clearDrawing,
    handleDrawnFeature,
    commitPendingDraw,
    discardPendingDraw
  } = useDrawing({
    drawRef,
    layersRef,
    selectedTableLayerIdRef,
    setDrawModeOnMap,
    onAddFeature: handleAddFeature,
    onAddLayer: (layer) => {
      setLayers((prev) => [layer, ...prev]);
      setSelectedTableLayerId(layer.id);
    }
  });

  const {
    currentAssetId,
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
    applyConfig,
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

  // Wire the drawn-feature callback into the map's draw.create event.
  useEffect(() => {
    setHandleDrawnFeature(handleDrawnFeature);
  }, [handleDrawnFeature, setHandleDrawnFeature]);

  // Feed the map click handler with the latest interactive context.
  useEffect(() => {
    const layerNamesBySuffixId: Record<string, string> = {};
    layers.forEach((l) => {
      layerNamesBySuffixId[l.id] = l.name;
    });
    setClickContext({
      measurementMode,
      drawMode,
      layerNamesBySuffixId,
      onAddMeasurePoint: addMeasurePoint,
      onInspect: setInspectedFeature,
      placePointHandler
    });
  }, [layers, measurementMode, drawMode, addMeasurePoint, setClickContext, placePointHandler]);

  // Sync layer sources/styles to the map.
  useEffect(() => {
    const syncFn = () => syncLayersToMap(mapRef.current!, layers);
    const map = mapRef.current;
    if (!map) return;
    if (map.isStyleLoaded()) {
      syncFn();
    } else {
      map.once('style.load', syncFn);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers, mapRef.current]);

  // Sync measurement overlay.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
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

  // Sync drawing overlay.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    try {
      const sourceId = 'drawing-source';
      const geoJson = buildDrawingGeoJson(drawPoints, drawMode);
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, { type: 'geojson', data: geoJson });
        map.addLayer({
          id: 'drawing-line-layer',
          type: drawMode === 'polygon' ? 'fill' : 'line',
          source: sourceId,
          paint:
            drawMode === 'polygon'
              ? { 'fill-color': '#8b5cf6', 'fill-opacity': 0.35 }
              : { 'line-color': '#8b5cf6', 'line-width': 3 }
        } as any);
        map.addLayer({
          id: 'drawing-point-layer',
          type: 'circle',
          source: sourceId,
          filter: ['==', '$type', 'Point'],
          paint: {
            'circle-radius': 5,
            'circle-color': '#8b5cf6',
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#ffffff'
          }
        });
      } else {
        (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geoJson);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawPoints, drawMode]);

  if (!isWebGLSupported) {
    return <WebGLErrorScreen />;
  }

  const scale = computeScaleBar(mapCoords.lat, mapCoords.zoom);

  return (
    <div className="map-studio-app">
      <MapNavSidebar onBeforeNavigate={handleBeforeNavigate} />

      <div className="map-studio-content">
        <Navbar
          backendHealthy={backendHealthy}
          backendVersion={backendVersion}
          dbSchemaVersion={dbSchemaVersion}
          projectName={projectName}
        />

        <div className="map-studio-main">
          <Sidebar
            layers={layers}
            onToggleLayerVisibility={handleToggleLayerVisibility}
            onChangeLayerOpacity={handleChangeLayerOpacity}
            onRemoveLayer={handleRemoveLayer}
            onMoveLayer={handleMoveLayer}
            onZoomToLayer={handleZoomToLayer}
            onOpenStyler={setEditingLayer}
            onAddDataset={handleAddDataset}
            onAddOgcLayer={handleAddOgcLayer}
            onImportGeoJson={handleImportGeoJson}
            drawMode={drawMode}
            onSetDrawMode={setDrawMode}
            drawTargetLayerId={drawTargetLayerId}
            onSetDrawTarget={setDrawTargetLayerId}
          />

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
            />

            <MapCanvasToolbar
              currentBasemap={currentBasemap}
              onSelectBasemap={setCurrentBasemap}
              onSelectBookmark={(bm) => selectBookmark(bm.center, bm.zoom, bm.pitch, bm.bearing)}
              onSaveMap={handleSaveMap}
              onSaveAsMap={handleSaveAsMap}
              onExportScreenshot={exportScreenshot}
              onToggleAttributeTable={() => setIsAttributeTableOpen(!isAttributeTableOpen)}
              isAttributeTableOpen={isAttributeTableOpen}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onToggleFullscreen={toggleFullscreen}
              onLocate={locate}
              isFullscreen={isFullscreen}
            />

            <FeatureInspector
              featureInfo={inspectedFeature}
              onClose={() => setInspectedFeature(null)}
            />

            <div className="map-scale-bar" title="Approximate scale">
              <div className="map-scale-line" style={{ width: `${scale.width}px` }}></div>
              <span className="map-scale-label">{scale.label}</span>
            </div>

            {drawMode !== 'none' && (
              <div className="draw-banner-overlay">
                <div className="drawing-active-banner">
                  <div className="draw-banner-content">
                    <span className="pulsing-record">●</span>
                    <span>{t('sidebar.drawModeTitle', { mode: drawMode.toUpperCase() })}</span>
                  </div>
                  <div className="draw-banner-stats">
                    {t('sidebar.drawPlaced', { n: drawPoints.length })}
                  </div>
                  <div className="draw-actions">
                    {(drawMode === 'line' || drawMode === 'polygon') && (
                      <button className="finish-draw-btn" onClick={finishDrawing}>
                        {t('sidebar.finish')}
                      </button>
                    )}
                    <button className="cancel-draw-btn" onClick={clearDrawing}>
                      {t('sidebar.cancel')}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {isAttributeTableOpen && (
          <AttributeTable
            layers={layers}
            selectedLayerId={selectedTableLayerId}
            onSelectLayer={setSelectedTableLayerId}
            onZoomToFeature={handleZoomToFeature}
            onAddFeature={handleAddFeature}
            onUpdateFeature={handleUpdateFeature}
            onDeleteFeature={handleDeleteFeature}
            onSetPlacePointHandler={(handler) => setPlacePointHandler(() => handler)}
            panelWidth={attributePanelWidth}
            onPanelResize={setAttributePanelWidth}
            onClose={() => {
              setPlacePointHandler(null);
              setIsAttributeTableOpen(false);
            }}
          />
        )}

        {editingLayer && (
          <LayerStyler
            layer={editingLayer}
            onUpdateStyle={handleUpdateStyle}
            onClose={() => setEditingLayer(null)}
          />
        )}

        {crudNotice && (
          <div className={`crud-notice crud-${crudNotice.kind}`}>
            {crudNotice.text}
            <button className="crud-notice-close" onClick={() => setCrudNotice(null)}>
              ✕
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

        {pendingDraw && (
          <FeatureEditorModal
            title={t('attr.editDrawnTitle')}
            schema={pendingDraw.schema}
            geometryType={pendingDraw.geometryType}
            showName={!pendingDraw.intoDataset}
            onSave={(props, name) => commitPendingDraw(props, name)}
            onCancel={discardPendingDraw}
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
          ⚠️ WebGL Hardware Acceleration Required
        </h2>
        <p style={{ color: '#94a3b8', fontSize: '13px', lineHeight: 1.5, marginBottom: '16px' }}>
          MapLibre GL requires WebGL support in your browser. Please ensure hardware acceleration
          is enabled in your browser settings (e.g. Chrome:{' '}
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
          Retry Initialization
        </button>
      </div>
    </div>
  );
}
