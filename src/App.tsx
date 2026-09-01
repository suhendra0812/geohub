import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import maplibregl, { Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import {
  LayerItem,
  LayerStyle,
  GeoDataset,
  BasemapOption,
  MeasurementMode,
  DrawMode,
  SpatialBookmark,
  MapProjectConfig
} from './types/geoportal';
import { BASEMAPS, DEFAULT_BASEMAP } from './services/basemaps';
import { createAsset, updateAsset, fetchAsset } from './services/api';
import {
  calculatePathDistance,
  calculatePolygonArea,
  getGeoJsonBounds
} from './services/gisUtils';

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

const AUTOSAVE_KEY = 'mapStudio_autosave_v1';

export default function MapStudioApp() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  // WebGL Support State
  const [isWebGLSupported, setIsWebGLSupported] = useState<boolean>(true);

  // Basemap & Viewport state
  const [currentBasemap, setCurrentBasemap] = useState<BasemapOption>(DEFAULT_BASEMAP);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mapCoords, setMapCoords] = useState<{ lng: number; lat: number; zoom: number; pitch: number; bearing: number }>({
    lng: 116.75,
    lat: -1.05,
    zoom: 5.2,
    pitch: 0,
    bearing: 0
  });

  // Layer State
  const [layers, setLayers] = useState<LayerItem[]>([]);
  const [editingLayer, setEditingLayer] = useState<LayerItem | null>(null);

  // Feature Inspection & Attribute Table
  const [inspectedFeature, setInspectedFeature] = useState<{
    layerName: string;
    geometryType: string;
    properties: Record<string, any>;
    coordinates?: [number, number];
  } | null>(null);
  const [isAttributeTableOpen, setIsAttributeTableOpen] = useState(false);
  const [selectedTableLayerId, setSelectedTableLayerId] = useState<string | null>(null);

  // Measurement state
  const [measurementMode, setMeasurementMode] = useState<MeasurementMode>('none');
  const [measurePoints, setMeasurePoints] = useState<[number, number][]>([]);

  // Drawing state
  const [drawMode, setDrawMode] = useState<DrawMode>('none');
  const [drawPoints, setDrawPoints] = useState<[number, number][]>([]);

  // 3D Mode
  const [is3d, setIs3d] = useState(false);

  // Backend Health
  const [backendHealthy, setBackendHealthy] = useState(false);

  // Save Map as Asset modal
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveDesc, setSaveDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Project / asset persistence state
  const [currentAssetId, setCurrentAssetId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string>('');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [assetLoading, setAssetLoading] = useState(false);
  const saveModeRef = useRef<'save' | 'saveAs'>('save');
  const baselineSnapshotRef = useRef<string>('');

  // Check WebGL support on mount
  useEffect(() => {
    try {
      if (!maplibregl.supported()) {
        setIsWebGLSupported(false);
      }
    } catch {
      setIsWebGLSupported(false);
    }
  }, []);

  // Check backend health on mount
  useEffect(() => {
    const checkHealth = async () => {
      try {
        const res = await fetch('/health');
        if (res.ok) {
          setBackendHealthy(true);
        } else {
          const fallback = await fetch(backendUrl('/health'));
          if (fallback.ok) setBackendHealthy(true);
        }
      } catch {
        try {
          const fallback = await fetch(backendUrl('/health'));
          if (fallback.ok) setBackendHealthy(true);
        } catch {
          setBackendHealthy(false);
        }
      }
    };
    checkHealth();
    const interval = setInterval(checkHealth, 15000);
    return () => clearInterval(interval);
  }, []);

  // Load a saved map config into app state
  const applyConfig = useCallback((config: any, title?: string, markClean = true) => {
    if (!config) return;
    if (config.basemapId) {
      const bm = BASEMAPS.find((b) => b.id === config.basemapId);
      if (bm) setCurrentBasemap(bm);
    }
    if (Array.isArray(config.center)) setMapCoords((p) => ({ ...p, lng: config.center[0], lat: config.center[1] }));
    if (typeof config.zoom === 'number') setMapCoords((p) => ({ ...p, zoom: config.zoom }));
    if (typeof config.pitch === 'number') setMapCoords((p) => ({ ...p, pitch: config.pitch }));
    if (typeof config.bearing === 'number') setMapCoords((p) => ({ ...p, bearing: config.bearing }));
    if (Array.isArray(config.layers)) {
      setLayers(
        config.layers
          .filter((l: any) => l && l.id)
          .map((l: any) => ({
            ...l,
            geometryType: l.geometryType || (l.data?.features?.[0]?.geometry?.type?.replace('Multi', '')) || 'Polygon',
            itemType: l.itemType || 'vector',
            sourceType: l.sourceType || 'geojson',
            opacity: typeof l.opacity === 'number' ? l.opacity : 0.9,
            visible: l.visible !== false,
            style: l.style || {},
          }))
      );
    }
    setProjectName(title || config.title || '');
    if (markClean) {
      baselineSnapshotRef.current = JSON.stringify({
        basemapId: config.basemapId,
        center: Array.isArray(config.center) ? config.center : null,
        zoom: config.zoom ?? null,
        pitch: config.pitch ?? null,
        bearing: config.bearing ?? null,
        layers: Array.isArray(config.layers) ? config.layers : [],
      });
      setHasUnsavedChanges(false);
    }
  }, []);

  // Load asset from ?asset=<id> or auto-restore localStorage on mount
  useEffect(() => {
    const assetId = searchParams.get('asset');
    if (assetId) {
      setAssetLoading(true);
      fetchAsset(assetId)
        .then((asset) => {
          const cfg = asset.config as any;
          setCurrentAssetId(asset.id);
          applyConfig(cfg, asset.title);
          setHasUnsavedChanges(false);
        })
        .catch(() => {})
        .finally(() => setAssetLoading(false));
    } else {
      // Auto-restore silently from localStorage
      try {
        const raw = localStorage.getItem(AUTOSAVE_KEY);
        if (raw) {
          const saved = JSON.parse(raw);
          if (saved && saved.config) {
            applyConfig(saved.config, saved.projectName, false);
            setCurrentAssetId(saved.assetId || null);
            setHasUnsavedChanges(true);
          }
        }
      } catch {}
    }
  }, [searchParams, applyConfig]);

  // Auto-save current map state to localStorage (debounced) whenever map state changes
  useEffect(() => {
    if (assetLoading) return;
    const { lng, lat, zoom, pitch, bearing } = mapCoords;
    const snapshot = {
      projectName,
      assetId: currentAssetId,
      config: {
        basemapId: currentBasemap.id,
        center: [lng, lat],
        zoom,
        pitch,
        bearing,
        layers,
      },
    };
    const t = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(snapshot));
      } catch {}
    }, 400);
    return () => clearTimeout(t);
  }, [layers, mapCoords, currentBasemap, projectName, currentAssetId, assetLoading]);

  // Warn on tab close/refresh when there are unsaved changes
  const currentSnapshotString = useCallback((): string => {
    return JSON.stringify({
      basemapId: currentBasemap.id,
      center: [mapCoords.lng, mapCoords.lat],
      zoom: mapCoords.zoom,
      pitch: mapCoords.pitch,
      bearing: mapCoords.bearing,
      layers,
    });
  }, [currentBasemap.id, mapCoords, layers]);

  // Recompute dirty state whenever the map document changes
  useEffect(() => {
    if (assetLoading) return;
    setHasUnsavedChanges(currentSnapshotString() !== baselineSnapshotRef.current);
  }, [currentSnapshotString, assetLoading]);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  // Block in-app navigation when there are unsaved changes
  const handleBeforeNavigate = () => {
    if (!hasUnsavedChanges) return true;
    const ok = window.confirm(
      'Ada perubahan yang belum disimpan. Tinggalkan Map Studio?'
    );
    return ok;
  };

  // Initialize MapLibre GL
  useEffect(() => {
    if (!mapContainer.current) return;
    let mapInstance: MapLibreMap | null = null;
    let resizeObserver: ResizeObserver | null = null;

    try {
      mapInstance = new maplibregl.Map({
        container: mapContainer.current,
        style: currentBasemap.styleSpec,
        center: [116.75, -1.05], // Center on Indonesia & Nusantara
        zoom: 5.2,
        pitch: 0,
        bearing: 0,
        preserveDrawingBuffer: true
      });

      mapRef.current = mapInstance;

      // Keep the map sized to its container when the sidebar collapses/expands
      if (typeof ResizeObserver !== 'undefined' && mapContainer.current) {
        resizeObserver = new ResizeObserver(() => {
          if (mapInstance) mapInstance.resize();
        });
        resizeObserver.observe(mapContainer.current);
      }

      // Safe error listener
      mapInstance.on('error', (e) => {
        console.warn('MapLibre notice:', e);
      });

      // Track Coordinates
      const updateCoords = () => {
        if (!mapInstance) return;
        const center = mapInstance.getCenter();
        setMapCoords({
          lng: center.lng,
          lat: center.lat,
          zoom: parseFloat(mapInstance.getZoom().toFixed(2)),
          pitch: Math.round(mapInstance.getPitch()),
          bearing: Math.round(mapInstance.getBearing())
        });
      };

      mapInstance.on('move', updateCoords);
      mapInstance.on('zoom', updateCoords);
      mapInstance.on('pitch', updateCoords);
      mapInstance.on('rotate', updateCoords);

      // Click Handler
      mapInstance.on('click', (e) => {
        const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];

        // Handle Measurement
        if (measurementMode !== 'none') {
          setMeasurePoints((prev) => [...prev, coords]);
          return;
        }

        // Handle Drawing
        if (drawMode !== 'none') {
          if (drawMode === 'point') {
            const featName = prompt('Enter name for digitized point:', 'Point_' + Date.now());
            if (featName) {
              const newPointFeature: GeoJSON.Feature = {
                type: 'Feature',
                properties: { name: featName, created_at: new Date().toISOString() },
                geometry: { type: 'Point', coordinates: coords }
              };
              const newLayer: LayerItem = {
                id: 'user-layer-' + Date.now(),
                name: featName,
                itemType: 'vector',
                geometryType: 'Point',
                visible: true,
                opacity: 1,
                style: {
                  fillColor: '#f59e0b',
                  fillOpacity: 0.9,
                  strokeColor: '#d97706',
                  strokeWidth: 2,
                  circleColor: '#f59e0b',
                  circleRadius: 8,
                  circleStrokeColor: '#ffffff',
                  circleStrokeWidth: 2,
                  labelField: 'name',
                  showLabels: false
                },
                data: { type: 'FeatureCollection', features: [newPointFeature] }
              };
              setLayers((prev) => [newLayer, ...prev]);
            }
            setDrawMode('none');
            setDrawPoints([]);
          } else {
            setDrawPoints((prev) => [...prev, coords]);
          }
          return;
        }

        // Feature Inspection
        try {
          const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
            [e.point.x - 5, e.point.y - 5],
            [e.point.x + 5, e.point.y + 5]
          ];

          const style = mapInstance.getStyle();
          const layersInStyle = style?.layers || [];
          const layerIds = layersInStyle
            .map((l) => l.id)
            .filter((id) => id.includes('-fill') || id.includes('-circle') || id.includes('-line'));

          if (layerIds.length > 0) {
            const features = mapInstance.queryRenderedFeatures(bbox, { layers: layerIds });
            if (features.length > 0) {
              const topFeat = features[0];
              const layerId = topFeat.layer.id.replace(/-(fill|stroke|circle|line|label)$/, '');
              const matchedLayer = layers.find((l) => l.id === layerId);

              setInspectedFeature({
                layerName: matchedLayer ? matchedLayer.name : layerId,
                geometryType: topFeat.geometry.type,
                properties: topFeat.properties || {},
                coordinates: coords
              });
              return;
            }
          }
          setInspectedFeature(null);
        } catch (err) {
          console.warn('Feature query notice:', err);
        }
      });

      // Double click to finish line/polygon drawing
      mapInstance.on('dblclick', (e) => {
        if (drawMode === 'line' || drawMode === 'polygon') {
          e.preventDefault();
          finishDrawing();
        }
      });
    } catch (err) {
      console.error('Failed initializing MapLibre GL:', err);
    }

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      if (mapInstance) {
        try {
          mapInstance.remove();
        } catch {}
      }
    };
  }, [currentBasemap]);

  // Finish multi-point drawing
  const finishDrawing = () => {
    if (drawPoints.length < 2 && drawMode === 'line') {
      alert('Line requires at least 2 points.');
      return;
    }
    if (drawPoints.length < 3 && drawMode === 'polygon') {
      alert('Polygon requires at least 3 points.');
      return;
    }

    const name = prompt(
      'Enter name for new ' + drawMode + ':',
      (drawMode === 'line' ? 'Digitized_Line' : 'Digitized_Polygon') + '_' + Date.now()
    );
    if (!name) {
      setDrawPoints([]);
      setDrawMode('none');
      return;
    }

    let geometry: GeoJSON.Geometry;
    if (drawMode === 'line') {
      geometry = { type: 'LineString', coordinates: drawPoints };
    } else {
      const closed = [...drawPoints, drawPoints[0]];
      geometry = { type: 'Polygon', coordinates: [closed] };
    }

    const feature: GeoJSON.Feature = {
      type: 'Feature',
      properties: {
        name,
        type: drawMode,
        created_at: new Date().toISOString(),
        vertex_count: drawPoints.length
      },
      geometry
    };

    const newLayer: LayerItem = {
      id: 'user-draw-' + Date.now(),
      name,
      itemType: 'vector',
      geometryType: drawMode === 'line' ? 'LineString' : 'Polygon',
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
        labelField: 'name',
        showLabels: false
      },
      data: { type: 'FeatureCollection', features: [feature] }
    };

    setLayers((prev) => [newLayer, ...prev]);
    setDrawPoints([]);
    setDrawMode('none');
  };

  // Sync Layers with MapLibre Map
  const syncLayersToMap = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    layers.forEach((layer) => {
      try {
        const sourceId = 'source-' + layer.id;
        const fillLayerId = layer.id + '-fill';
        const strokeLayerId = layer.id + '-stroke';
        const circleLayerId = layer.id + '-circle';
        const lineLayerId = layer.id + '-line';
        const labelLayerId = layer.id + '-label';

        // 1. Source management
        if (layer.sourceType === 'vector' && layer.tileUrl) {
          if (!map.getSource(sourceId)) {
            map.addSource(sourceId, {
              type: 'vector',
              tiles: [(layer.tileUrl as string).startsWith('/') ? window.location.origin + (layer.tileUrl as string) : (layer.tileUrl as string)],
              tileSize: 512
            });
          }
        } else if (!map.getSource(sourceId)) {
          map.addSource(sourceId, {
            type: 'geojson',
            data: layer.data
          });
        } else {
          (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(layer.data);
        }

        const visibility = layer.visible ? 'visible' : 'none';
        const srcLayer = layer.sourceType === 'vector' ? layer.sourceLayer : undefined;

        // 2. Render Polygons
        if (layer.geometryType === 'Polygon' || layer.geometryType === 'MultiPolygon') {
          if (!map.getLayer(fillLayerId)) {
            map.addLayer({
              id: fillLayerId,
              type: 'fill',
              source: sourceId,
              'source-layer': srcLayer,
              paint: {
                'fill-color': layer.style.fillColor || '#0ea5e9',
                'fill-opacity': layer.opacity * (layer.style.fillOpacity ?? 0.4)
              },
              layout: { visibility }
            });
          } else {
            map.setLayoutProperty(fillLayerId, 'visibility', visibility);
            map.setPaintProperty(fillLayerId, 'fill-color', layer.style.fillColor || '#0ea5e9');
            map.setPaintProperty(fillLayerId, 'fill-opacity', layer.opacity * (layer.style.fillOpacity ?? 0.4));
          }

          if (!map.getLayer(strokeLayerId)) {
            map.addLayer({
              id: strokeLayerId,
              type: 'line',
              source: sourceId,
              'source-layer': srcLayer,
              paint: {
                'line-color': layer.style.strokeColor || '#0284c7',
                'line-width': layer.style.strokeWidth || 2,
                'line-opacity': layer.opacity
              },
              layout: { visibility }
            });
          } else {
            map.setLayoutProperty(strokeLayerId, 'visibility', visibility);
            map.setPaintProperty(strokeLayerId, 'line-color', layer.style.strokeColor || '#0284c7');
            map.setPaintProperty(strokeLayerId, 'line-width', layer.style.strokeWidth || 2);
            map.setPaintProperty(strokeLayerId, 'line-opacity', layer.opacity);
          }
        }

        // 3. Render Lines
        if (layer.geometryType === 'LineString' || layer.geometryType === 'MultiLineString') {
          if (!map.getLayer(lineLayerId)) {
            map.addLayer({
              id: lineLayerId,
              type: 'line',
              source: sourceId,
              'source-layer': srcLayer,
              paint: {
                'line-color': layer.style.strokeColor || '#6366f1',
                'line-width': layer.style.strokeWidth || 3,
                'line-opacity': layer.opacity
              },
              layout: {
                visibility,
                'line-join': 'round',
                'line-cap': 'round'
              }
            });
          } else {
            map.setLayoutProperty(lineLayerId, 'visibility', visibility);
            map.setPaintProperty(lineLayerId, 'line-color', layer.style.strokeColor || '#6366f1');
            map.setPaintProperty(lineLayerId, 'line-width', layer.style.strokeWidth || 3);
            map.setPaintProperty(lineLayerId, 'line-opacity', layer.opacity);
          }
        }

        // 4. Render Points
        if (layer.geometryType === 'Point' || layer.geometryType === 'MultiPoint') {
          if (!map.getLayer(circleLayerId)) {
            map.addLayer({
              id: circleLayerId,
              type: 'circle',
              source: sourceId,
              'source-layer': srcLayer,
              paint: {
                'circle-radius': layer.style.circleRadius || 8,
                'circle-color': layer.style.circleColor || '#ec4899',
                'circle-opacity': layer.opacity * (layer.style.fillOpacity ?? 0.9),
                'circle-stroke-width': layer.style.circleStrokeWidth || 1.5,
                'circle-stroke-color': layer.style.circleStrokeColor || '#ffffff'
              },
              layout: { visibility }
            });
          } else {
            map.setLayoutProperty(circleLayerId, 'visibility', visibility);
            map.setPaintProperty(circleLayerId, 'circle-radius', layer.style.circleRadius || 8);
            map.setPaintProperty(circleLayerId, 'circle-color', layer.style.circleColor || '#ec4899');
            map.setPaintProperty(circleLayerId, 'circle-opacity', layer.opacity * (layer.style.fillOpacity ?? 0.9));
            map.setPaintProperty(circleLayerId, 'circle-stroke-width', layer.style.circleStrokeWidth || 1.5);
            map.setPaintProperty(circleLayerId, 'circle-stroke-color', layer.style.circleStrokeColor || '#ffffff');
          }
        }

        // 5. Labels (Text)
        if (layer.style.showLabels && layer.style.labelField) {
          if (!map.getLayer(labelLayerId)) {
            map.addLayer({
              id: labelLayerId,
              type: 'symbol',
              source: sourceId,
              'source-layer': srcLayer,
              layout: {
                visibility,
                'text-field': ['get', layer.style.labelField],
                'text-size': 12,
                'text-offset': [0, 1.2],
                'text-anchor': 'top'
              },
              paint: {
                'text-color': '#0f172a',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5
              }
            });
          } else {
            map.setLayoutProperty(labelLayerId, 'visibility', visibility);
            map.setLayoutProperty(labelLayerId, 'text-field', ['get', layer.style.labelField]);
          }
        }
      } catch (err) {
        console.warn('Layer render notice for ' + layer.id, err);
      }
    });

    // Remove deleted layers
    try {
      const currentLayerIds = new Set(layers.map((l) => l.id));
      const styleLayers = map.getStyle()?.layers || [];
      styleLayers.forEach((l) => {
        const match = l.id.match(/^(.+)-(fill|stroke|circle|line|label)$/);
        if (match && !currentLayerIds.has(match[1])) {
          if (map.getLayer(l.id)) map.removeLayer(l.id);
        }
      });
    } catch {}
  }, [layers]);

  // Synchronize layers when state changes or style loads
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.isStyleLoaded()) {
      syncLayersToMap();
    } else {
      map.once('style.load', syncLayersToMap);
    }
  }, [layers, syncLayersToMap]);

  // Sync Measurement Graphics
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    try {
      const measureSourceId = 'measurement-source';
      const measureLineLayerId = 'measurement-line-layer';
      const measurePointLayerId = 'measurement-point-layer';

      const measureGeoJson: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [
          ...(measurePoints.length >= 2
            ? [
                {
                  type: 'Feature' as const,
                  properties: {},
                  geometry: {
                    type: measurementMode === 'area' ? ('Polygon' as const) : ('LineString' as const),
                    coordinates:
                      measurementMode === 'area'
                        ? [[...measurePoints, measurePoints[0]]]
                        : measurePoints
                  }
                }
              ]
            : []),
          ...measurePoints.map((pt, i) => ({
            type: 'Feature' as const,
            properties: { index: i + 1 },
            geometry: { type: 'Point' as const, coordinates: pt }
          }))
        ]
      };

      if (!map.getSource(measureSourceId)) {
        map.addSource(measureSourceId, { type: 'geojson', data: measureGeoJson });

        map.addLayer({
          id: measureLineLayerId,
          type: measurementMode === 'area' ? 'fill' : 'line',
          source: measureSourceId,
          paint:
            measurementMode === 'area'
              ? { 'fill-color': '#f43f5e', 'fill-opacity': 0.3 }
              : { 'line-color': '#f43f5e', 'line-width': 3, 'line-dasharray': [2, 2] }
        });

        map.addLayer({
          id: measurePointLayerId,
          type: 'circle',
          source: measureSourceId,
          filter: ['==', '$type', 'Point'],
          paint: {
            'circle-radius': 6,
            'circle-color': '#f43f5e',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff'
          }
        });
      } else {
        (map.getSource(measureSourceId) as maplibregl.GeoJSONSource).setData(measureGeoJson);
      }
    } catch {}
  }, [measurePoints, measurementMode]);

  // Sync Drawing Graphics
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    try {
      const drawSourceId = 'drawing-source';
      const drawLineLayerId = 'drawing-line-layer';
      const drawPointLayerId = 'drawing-point-layer';

      const drawGeoJson: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [
          ...(drawPoints.length >= 2
            ? [
                {
                  type: 'Feature' as const,
                  properties: {},
                  geometry: {
                    type: drawMode === 'polygon' ? ('Polygon' as const) : ('LineString' as const),
                    coordinates:
                      drawMode === 'polygon' ? [[...drawPoints, drawPoints[0]]] : drawPoints
                  }
                }
              ]
            : []),
          ...drawPoints.map((pt, i) => ({
            type: 'Feature' as const,
            properties: { index: i + 1 },
            geometry: { type: 'Point' as const, coordinates: pt }
          }))
        ]
      };

      if (!map.getSource(drawSourceId)) {
        map.addSource(drawSourceId, { type: 'geojson', data: drawGeoJson });

        map.addLayer({
          id: drawLineLayerId,
          type: drawMode === 'polygon' ? 'fill' : 'line',
          source: drawSourceId,
          paint:
            drawMode === 'polygon'
              ? { 'fill-color': '#8b5cf6', 'fill-opacity': 0.35 }
              : { 'line-color': '#8b5cf6', 'line-width': 3 }
        });

        map.addLayer({
          id: drawPointLayerId,
          type: 'circle',
          source: drawSourceId,
          filter: ['==', '$type', 'Point'],
          paint: {
            'circle-radius': 5,
            'circle-color': '#8b5cf6',
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#ffffff'
          }
        });
      } else {
        (map.getSource(drawSourceId) as maplibregl.GeoJSONSource).setData(drawGeoJson);
      }
    } catch {}
  }, [drawPoints, drawMode]);

  // Layer handlers
  const handleToggleLayerVisibility = (layerId: string) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l))
    );
  };

  const handleChangeLayerOpacity = (layerId: string, opacity: number) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, opacity } : l))
    );
  };

  const handleRemoveLayer = (layerId: string) => {
    const map = mapRef.current;
    if (map) {
      ['fill', 'stroke', 'circle', 'line', 'label'].forEach((suffix) => {
        const id = layerId + '-' + suffix;
        if (map.getLayer(id)) map.removeLayer(id);
      });
      const sourceId = 'source-' + layerId;
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    }
    setLayers((prev) => prev.filter((l) => l.id !== layerId));
    if (selectedTableLayerId === layerId) {
      setSelectedTableLayerId(layers[0]?.id || null);
    }
  };

  const handleMoveLayer = (layerId: string, direction: 'up' | 'down') => {
    const idx = layers.findIndex((l) => l.id === layerId);
    if (idx === -1) return;
    const newLayers = [...layers];
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= layers.length) return;
    const temp = newLayers[idx];
    newLayers[idx] = newLayers[targetIdx];
    newLayers[targetIdx] = temp;
    setLayers(newLayers);
  };

  const handleZoomToLayer = (layerId: string) => {
    const layer = layers.find((l) => l.id === layerId);
    if (!layer || !mapRef.current) return;
    const bounds = layer.data ? getGeoJsonBounds(layer.data) : null;
    if (bounds) {
      mapRef.current.fitBounds(bounds, { padding: 80, maxZoom: 14, duration: 1500 });
    }
  };

  const handleUpdateStyle = (layerId: string, newStyle: LayerStyle) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, style: newStyle } : l))
    );
  };

  const handleAddDataset = async (dataset: GeoDataset) => {
    if (layers.some((l) => l.id === dataset.id)) {
      handleZoomToLayer(dataset.id);
      return;
    }
    const data = typeof dataset.fetchData === 'function' ? await dataset.fetchData() : dataset.fetchData;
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
      isLive: dataset.itemType === 'live'
    };
    setLayers((prev) => [newLayer, ...prev]);
    setSelectedTableLayerId(newLayer.id);

    const bounds = getGeoJsonBounds(data);
    if (bounds && mapRef.current) {
      mapRef.current.fitBounds(bounds, { padding: 80, maxZoom: 12, duration: 1500 });
    }
  };

  const handleImportGeoJson = (data: GeoJSON.FeatureCollection, name: string) => {
    const firstGeom = data.features[0]?.geometry?.type || 'Polygon';
    const cleanType = firstGeom.replace('Multi', '') as any;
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

    const bounds = getGeoJsonBounds(data);
    if (bounds && mapRef.current) {
      mapRef.current.fitBounds(bounds, { padding: 80, maxZoom: 14, duration: 1500 });
    }
  };

  // Bookmark navigation
  const handleSelectBookmark = (bm: SpatialBookmark) => {
    if (!mapRef.current) return;
    mapRef.current.flyTo({
      center: bm.center,
      zoom: bm.zoom,
      pitch: bm.pitch,
      bearing: bm.bearing,
      duration: 2000,
      essential: true
    });
  };

  // 3D Pitch Toggle
  const handleToggle3d = () => {
    if (!mapRef.current) return;
    const targetPitch = is3d ? 0 : 55;
    mapRef.current.easeTo({ pitch: targetPitch, duration: 1000 });
    setIs3d(!is3d);
  };

  // Reset Bearing / North
  const handleResetBearing = () => {
    if (!mapRef.current) return;
    mapRef.current.resetNorth({ duration: 800 });
  };

  // Reset Extent
  const handleResetExtent = () => {
    if (!mapRef.current) return;
    mapRef.current.flyTo({ center: [116.75, -1.05], zoom: 5.2, pitch: 0, bearing: 0, duration: 1500 });
    setIs3d(false);
  };

  // Custom controls (replace built-in Maplibre Navigation/Fullscreen/Geolocate/Scale)

  // Zoom In
  const handleZoomIn = () => {
    if (!mapRef.current) return;
    mapRef.current.zoomIn({ duration: 400 });
  };

  // Zoom Out
  const handleZoomOut = () => {
    if (!mapRef.current) return;
    mapRef.current.zoomOut({ duration: 400 });
  };

  // Fullscreen Toggle
  const handleToggleFullscreen = () => {
    const el = document.querySelector('.map-view-wrapper') as HTMLElement | null;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      el.requestFullscreen();
    }
    setIsFullscreen(!document.fullscreenElement);
  };

  // Track fullscreen state changes (Esc key, etc.)
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  // Find My Location (GPS)
  const handleLocate = () => {
    if (!mapRef.current) return;
    if (!navigator.geolocation) {
      mapRef.current.flyTo({ center: [116.75, -1.05], zoom: 5.2, duration: 1000 });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        mapRef.current?.flyTo({
          center: [pos.coords.longitude, pos.coords.latitude],
          zoom: 14,
          duration: 1500,
          essential: true
        });
      },
      () => {
        mapRef.current?.flyTo({ center: [116.75, -1.05], zoom: 5.2, duration: 1000 });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  // Save Map as Asset
  const buildMapConfig = (title: string, description: string): MapProjectConfig => ({
    title,
    description,
    version: '1.0.0',
    createdAt: new Date().toISOString(),
    basemapId: currentBasemap.id,
    center: [mapCoords.lng, mapCoords.lat],
    zoom: mapCoords.zoom,
    pitch: mapCoords.pitch,
    bearing: mapCoords.bearing,
    layers: layers.map((l) => ({
      id: l.id,
      name: l.name,
      description: l.description,
      itemType: l.itemType,
      sourceType: l.sourceType,
      geometryType: l.geometryType,
      visible: l.visible,
      opacity: l.opacity,
      style: l.style,
      data: l.data,
      tileUrl: l.tileUrl,
      sourceLayer: l.sourceLayer,
      url: l.url,
      isLive: l.isLive,
      lastUpdated: l.lastUpdated
    }))
  });

    const handleSaveMap = () => {
    saveModeRef.current = 'save';
    setSaveTitle(currentAssetId ? projectName : '');
    setSaveDesc('');
    setSaveMsg(null);
    setShowSaveModal(true);
  };

  const handleSaveAsMap = () => {
    saveModeRef.current = 'saveAs';
    setSaveTitle(projectName ? `${projectName} (salinan)` : '');
    setSaveDesc('');
    setSaveMsg(null);
    setShowSaveModal(true);
  };

  const submitSaveMap = async () => {
    const title = saveTitle.trim();
    if (!title) {
      setSaveMsg({ ok: false, text: 'Judul tidak boleh kosong' });
      return;
    }
    setSaving(true);
    setSaveMsg(null);
    try {
      const config = buildMapConfig(title, saveDesc.trim()) as unknown as Record<string, unknown>;
      let asset;
      if (currentAssetId && saveModeRef.current === 'save') {
        asset = await updateAsset(currentAssetId, {
          title,
          description: saveDesc.trim(),
          tags: ['map-studio', 'peta'],
          config
        });
      } else {
        asset = await createAsset({
          title,
          description: saveDesc.trim(),
          tags: ['map-studio', 'peta'],
          config
        });
      }
      setCurrentAssetId(asset.id);
      setProjectName(asset.title);
      baselineSnapshotRef.current = currentSnapshotString();
      setHasUnsavedChanges(false);
      try {
        localStorage.removeItem(AUTOSAVE_KEY);
      } catch {}
      setSaveMsg({ ok: true, text: currentAssetId && saveModeRef.current === 'save' ? 'Perubahan tersimpan' : 'Peta berhasil disimpan ke Workspace' });
      setTimeout(() => setShowSaveModal(false), 1200);
    } catch (err: any) {
      setSaveMsg({ ok: false, text: err?.message || 'Gagal menyimpan peta' });
    } finally {
      setSaving(false);
    }
  };

  // Screenshot PNG Export
  const handleExportScreenshot = () => {
    if (!mapRef.current) return;
    try {
      const canvas = mapRef.current.getCanvas();
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = 'geohub_snapshot_' + Date.now() + '.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      alert('Unable to capture screenshot. Browser security might restrict cross-origin tiles.');
    }
  };

  // Zoom to single feature
  const handleZoomToFeature = (feature: GeoJSON.Feature) => {
    if (!mapRef.current || !feature.geometry) return;
    const singleFc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [feature] };
    const bounds = getGeoJsonBounds(singleFc);
    if (bounds) {
      mapRef.current.fitBounds(bounds, { padding: 120, maxZoom: 15, duration: 1500 });
    }
  };

  const measurementValue = {
    distance: measurementMode === 'distance' ? calculatePathDistance(measurePoints) : undefined,
    area: measurementMode === 'area' ? calculatePolygonArea(measurePoints) : undefined,
    pointCount: measurePoints.length
  };

  if (!isWebGLSupported) {
    return (
      <div className="webgl-error-container" style={{
        height: '100vh',
        width: '100vw',
        background: '#0b1120',
        color: '#f8fafc',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px'
      }}>
        <div style={{
          maxWidth: '560px',
          background: '#1e293b',
          border: '1px solid #f59e0b',
          borderRadius: '12px',
          padding: '24px',
          boxShadow: '0 20px 40px rgba(0,0,0,0.6)'
        }}>
          <h2 style={{ color: '#fcd34d', marginBottom: '12px', fontSize: '18px' }}>
            ⚠️ WebGL Hardware Acceleration Required
          </h2>
          <p style={{ color: '#94a3b8', fontSize: '13px', lineHeight: 1.5, marginBottom: '16px' }}>
            MapLibre GL requires WebGL support in your browser. Please ensure hardware acceleration is enabled in your browser settings (e.g. Chrome: <code>chrome://settings/system</code> &gt; &quot;Use graphics acceleration when available&quot;).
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

  const scale = (() => {
    const latRad = (mapCoords.lat * Math.PI) / 180;
    const metersPerPixel = (156543.03392 * Math.cos(latRad)) / Math.pow(2, mapCoords.zoom);
    const targetPx = 90;
    const rawMeters = metersPerPixel * targetPx;
    const magnitude = Math.pow(10, Math.floor(Math.log10(rawMeters)));
    const normalized = rawMeters / magnitude;
    let nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
    const scaleMeters = nice * magnitude;
    const widthPx = Math.round(scaleMeters / metersPerPixel);
    const scaleBarLabel = scaleMeters >= 1000 ? `${(scaleMeters / 1000).toFixed(scaleMeters < 10000 ? 1 : 0)} km` : `${Math.round(scaleMeters)} m`;
    return { scaleBarWidth: widthPx, scaleBarLabel };
  })();
  const scaleBarWidth = scale.scaleBarWidth;
  const scaleBarLabel = scale.scaleBarLabel;

  return (
    <div className="map-studio-app">
      {/* Full-height navigation sidebar wrapping the whole map studio */}
      <MapNavSidebar onBeforeNavigate={handleBeforeNavigate} />

      <div className="map-studio-content">
        {/* Top Navbar */}
        <Navbar
          backendHealthy={backendHealthy}
          projectName={projectName}
        />

        {/* Main Workspace Area */}
        <div className="map-studio-main">
          {/* Left Sidebar */}
          <Sidebar
          layers={layers}
          onToggleLayerVisibility={handleToggleLayerVisibility}
          onChangeLayerOpacity={handleChangeLayerOpacity}
          onRemoveLayer={handleRemoveLayer}
          onMoveLayer={handleMoveLayer}
          onZoomToLayer={handleZoomToLayer}
          onOpenStyler={setEditingLayer}
          onAddDataset={handleAddDataset}
          onImportGeoJson={handleImportGeoJson}
          drawMode={drawMode}
          onSetDrawMode={setDrawMode}
          onClearDrawing={() => {
            setDrawPoints([]);
            setDrawMode('none');
          }}
          activeDrawPointsCount={drawPoints.length}
        />

        {/* Map Container View */}
        <div className="map-view-wrapper">
          <div ref={mapContainer} className="map-canvas" />

          {/* Floating Map Tools */}
          <MapTools
            measurementMode={measurementMode}
            onSetMeasurementMode={(mode) => {
              setMeasurementMode(mode);
              setMeasurePoints([]);
            }}
            onClearMeasurement={() => setMeasurePoints([])}
            is3d={is3d}
            onToggle3d={handleToggle3d}
            onResetBearing={handleResetBearing}
            onResetExtent={handleResetExtent}
            measurementValue={measurementValue}
          />

          {/* Map Canvas Icon Toolbar (below GPS) */}
          <MapCanvasToolbar
            currentBasemap={currentBasemap}
            onSelectBasemap={setCurrentBasemap}
            onSelectBookmark={handleSelectBookmark}
            onSaveMap={handleSaveMap}
            onSaveAsMap={handleSaveAsMap}
            onExportScreenshot={handleExportScreenshot}
            onToggleAttributeTable={() => setIsAttributeTableOpen(!isAttributeTableOpen)}
            isAttributeTableOpen={isAttributeTableOpen}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onToggleFullscreen={handleToggleFullscreen}
            onLocate={handleLocate}
            isFullscreen={isFullscreen}
          />

          {/* Feature Attribute Inspector Popup */}
          <FeatureInspector
            featureInfo={inspectedFeature}
            onClose={() => setInspectedFeature(null)}
          />

          {/* Custom Scale Bar (replaces built-in Maplibre scale) */}
          <div className="map-scale-bar" title="Approximate scale">
            <div className="map-scale-line" style={{ width: `${scaleBarWidth}px` }}></div>
            <span className="map-scale-label">{scaleBarLabel}</span>
          </div>
        </div>
      </div>

      {/* Expandable Bottom Attribute Data Grid */}
      {isAttributeTableOpen && (
        <AttributeTable
          layers={layers}
          selectedLayerId={selectedTableLayerId}
          onSelectLayer={setSelectedTableLayerId}
          onZoomToFeature={handleZoomToFeature}
          onClose={() => setIsAttributeTableOpen(false)}
        />
      )}

      {/* Layer Styler Modal */}
      {editingLayer && (
        <LayerStyler
          layer={editingLayer}
          onUpdateStyle={handleUpdateStyle}
          onClose={() => setEditingLayer(null)}
        />
      )}

      {/* Save Map as Asset Modal */}
      {showSaveModal && (
        <div className="save-map-overlay" onClick={() => !saving && setShowSaveModal(false)}>
          <div className="save-map-modal" onClick={(e) => e.stopPropagation()}>
            <div className="save-map-header">
              <h3>Simpan Peta sebagai Aset</h3>
              <button className="save-map-close" onClick={() => !saving && setShowSaveModal(false)} disabled={saving}>&times;</button>
            </div>
            <div className="save-map-body">
              <label className="save-map-field">
                <span>Judul Peta</span>
                <input
                  type="text"
                  value={saveTitle}
                  onChange={(e) => setSaveTitle(e.target.value)}
                  placeholder="Contoh: Peta Sebaran IKN"
                  autoFocus
                  disabled={saving}
                />
              </label>
              <label className="save-map-field">
                <span>Deskripsi (opsional)</span>
                <textarea
                  value={saveDesc}
                  onChange={(e) => setSaveDesc(e.target.value)}
                  placeholder="Deskripsi singkat peta"
                  rows={3}
                  disabled={saving}
                />
              </label>
              <div className="save-map-summary">
                {layers.length} layer ditambahkan · {currentBasemap.name}
              </div>
              {saveMsg && (
                <div className={`save-map-msg ${saveMsg.ok ? 'ok' : 'err'}`}>{saveMsg.text}</div>
              )}
            </div>
            <div className="save-map-footer">
              <button className="save-map-btn cancel" onClick={() => !saving && setShowSaveModal(false)} disabled={saving}>Batal</button>
              <button className="save-map-btn confirm" onClick={submitSaveMap} disabled={saving || !saveTitle.trim()}>
                {saving ? 'Menyimpan…' : 'Simpan Peta'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
      {/* /map-studio-content */}
    </div>
  );
}
