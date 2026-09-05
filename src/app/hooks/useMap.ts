import { useEffect, useRef, useState, useCallback } from 'react';
import maplibregl, { Map as MapLibreMap } from 'maplibre-gl';
import MapboxDraw from '@mapbox/mapbox-gl-draw';
import { BasemapOption } from '../../types/map';
import { repointDrawClasses, getDrawStyles } from '../../lib/drawClasses';
import { getGeoJsonBounds } from '../../services/gisUtils';

export interface MapCoords {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export const DEFAULT_CENTER: [number, number] = [116.75, -1.05];
export const DEFAULT_ZOOM = 5.2;

export interface InspectedFeature {
  layerName: string;
  geometryType: string;
  properties: Record<string, any>;
  coordinates?: [number, number];
}

interface ClickContext {
  measurementMode: 'none' | 'distance' | 'area';
  drawMode: 'none' | 'point' | 'line' | 'polygon';
  layerNamesBySuffixId: Record<string, string>;
  onAddMeasurePoint: (pt: [number, number]) => void;
  onInspect: (feat: InspectedFeature | null) => void;
  placePointHandler: ((coords: [number, number]) => void) | null;
}

export function useMap(basemap: BasemapOption) {
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const drawRef = useRef<MapboxDraw | null>(null);

  const [isWebGLSupported, setIsWebGLSupported] = useState<boolean>(true);
  const [mapCoords, setMapCoords] = useState<MapCoords>({
    lng: DEFAULT_CENTER[0],
    lat: DEFAULT_CENTER[1],
    zoom: DEFAULT_ZOOM,
    pitch: 0,
    bearing: 0
  });
  const [is3d, setIs3d] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Latest values for the (stale) map event closures.
  const clickContextRef = useRef<ClickContext>({
    measurementMode: 'none',
    drawMode: 'none',
    layerNamesBySuffixId: {},
    onAddMeasurePoint: () => {},
    onInspect: () => {},
    placePointHandler: null
  });
  const drawReadyRef = useRef(false);
  const drawModeRef = useRef<'none' | 'point' | 'line' | 'polygon'>('none');
  const handleDrawnFeatureRef = useRef<(f: GeoJSON.Feature) => void>(() => {});

  useEffect(() => {
    try {
      setWebGLSupport();
    } catch {
      setIsWebGLSupported(false);
    }
    function setWebGLSupport() {
      if (!maplibregl.supported()) setIsWebGLSupported(false);
    }
  }, []);

  useEffect(() => {
    if (!mapContainer.current) return;
    let mapInstance: MapLibreMap | null = null;
    let resizeObserver: ResizeObserver | null = null;

    try {
      mapInstance = new maplibregl.Map({
        container: mapContainer.current,
        style: basemap.styleSpec,
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        pitch: 0,
        bearing: 0,
        preserveDrawingBuffer: true
      });

      mapRef.current = mapInstance;

      const draw = new MapboxDraw({
        displayControlsDefault: false,
        controls: {},
        defaultMode: 'simple_select',
        styles: getDrawStyles() as any
      });
      mapInstance.addControl(draw as any, 'top-left');
      drawRef.current = draw;
      drawReadyRef.current = true;
      if (drawModeRef.current !== 'none') {
        setDrawMode('none');
      }

      mapInstance.on('draw.create', (e) => {
        const feats = ((e as { features?: GeoJSON.Feature[] }).features) || [];
        feats.forEach((f) => handleDrawnFeatureRef.current(f));
      });
      mapInstance.on('draw.delete', () => {});
      mapInstance.on('draw.update', () => {});

      if (typeof ResizeObserver !== 'undefined' && mapContainer.current) {
        resizeObserver = new ResizeObserver(() => {
          if (mapInstance) mapInstance.resize();
        });
        resizeObserver.observe(mapContainer.current);
      }

      mapInstance.on('error', (e) => {
        const raw = (e as any)?.error;
        const detail =
          raw?.message ||
          (raw && Object.prototype.toString.call(raw) === '[object Error]' ? String(raw) : (typeof e === 'object' ? JSON.stringify(e) : String(e)));
        console.warn('MapLibre notice:', detail);
      });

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

      mapInstance.on('click', (e) => {
        if (!mapInstance) return;
        const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        const ctx = clickContextRef.current;

        if (ctx.measurementMode !== 'none') {
          ctx.onAddMeasurePoint(coords);
          return;
        }
        if (drawModeRef.current !== 'none') {
          return;
        }
        if (ctx.placePointHandler) {
          ctx.placePointHandler(coords);
          return;
        }

        try {
          const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
            [e.point.x - 5, e.point.y - 5],
            [e.point.x + 5, e.point.y + 5]
          ];
          const style = mapInstance.getStyle();
          const layerIds = (style?.layers || [])
            .map((l) => l.id)
            .filter((id) => id.includes('-fill') || id.includes('-circle') || id.includes('-line'));

          if (layerIds.length > 0) {
            const features = mapInstance.queryRenderedFeatures(bbox, { layers: layerIds });
            if (features.length > 0) {
              const topFeat = features[0];
              const layerId = topFeat.layer.id.replace(/-(fill|stroke|circle|line|label)$/, '');
              ctx.onInspect({
                layerName: ctx.layerNamesBySuffixId[layerId] || layerId,
                geometryType: topFeat.geometry.type,
                properties: topFeat.properties || {},
                coordinates: coords
              });
              return;
            }
          }
          ctx.onInspect(null);
        } catch (err) {
          console.warn('Feature query notice:', err);
        }
      });
    } catch (err) {
      console.error('Failed initializing MapLibre GL:', err);
    }

    return () => {
      drawReadyRef.current = false;
      drawRef.current = null;
      if (resizeObserver) resizeObserver.disconnect();
      if (mapInstance) {
        try {
          mapInstance.remove();
        } catch {}
      }
    };
  }, [basemap]);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  // Expose latest context to the map click closure.
  const setClickContext = useCallback((ctx: ClickContext) => {
    clickContextRef.current = ctx;
  }, []);

  const setDrawMode = useCallback((mode: 'none' | 'point' | 'line' | 'polygon') => {
    drawModeRef.current = mode;
  }, []);

  const setHandleDrawnFeature = useCallback((fn: (f: GeoJSON.Feature) => void) => {
    handleDrawnFeatureRef.current = fn;
  }, []);

  // --- map actions ----------------------------------------------------------
  const flyToView = useCallback((opts: {
    center: [number, number];
    zoom: number;
    pitch?: number;
    bearing?: number;
    duration?: number;
    essential?: boolean;
  }) => {
    mapRef.current?.flyTo({
      center: opts.center,
      zoom: opts.zoom,
      pitch: opts.pitch ?? 0,
      bearing: opts.bearing ?? 0,
      duration: opts.duration ?? 1500,
      essential: opts.essential ?? true
    });
  }, []);

  const fitBoundsToData = useCallback((data?: GeoJSON.FeatureCollection, padding = 80, maxZoom = 14) => {
    const map = mapRef.current;
    if (!map || !data) return;
    const bounds = getGeoJsonBounds(data);
    if (bounds) {
      map.fitBounds(bounds, { padding, maxZoom, duration: 1500 });
    }
  }, []);

  const selectBookmark = useCallback((center: [number, number], zoom: number, pitch: number, bearing: number) => {
    mapRef.current?.flyTo({ center, zoom, pitch, bearing, duration: 2000, essential: true });
  }, []);

  const toggle3d = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setIs3d((prev) => {
      const next = !prev;
      map.easeTo({ pitch: next ? 55 : 0, duration: 1000 });
      return next;
    });
  }, []);

  const resetBearing = useCallback(() => {
    mapRef.current?.resetNorth({ duration: 800 });
  }, []);

  const resetExtent = useCallback(() => {
    mapRef.current?.flyTo({
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      pitch: 0,
      bearing: 0,
      duration: 1500
    });
    setIs3d(false);
  }, []);

  const zoomIn = useCallback(() => mapRef.current?.zoomIn({ duration: 400 }), []);
  const zoomOut = useCallback(() => mapRef.current?.zoomOut({ duration: 400 }), []);

  const toggleFullscreen = useCallback(() => {
    const el = document.querySelector('.map-view-wrapper') as HTMLElement | null;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      el.requestFullscreen();
    }
    setIsFullscreen(!!document.fullscreenElement);
  }, []);

  const locate = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!navigator.geolocation) {
      map.flyTo({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, duration: 1000 });
      return;
    }

    const showUserLocation = (coords: [number, number]) => {
      const target = mapRef.current;
      if (!target) return;
      const apply = () => {
        try {
          const sourceId = 'user-location-source';
          const geojson: GeoJSON.FeatureCollection = {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: {} }
            ]
          };
          if (!target.getSource(sourceId)) {
            target.addSource(sourceId, { type: 'geojson', data: geojson });
            target.addLayer({
              id: 'user-location-halo',
              type: 'circle',
              source: sourceId,
              paint: {
                'circle-radius': 16,
                'circle-color': '#3b82f6',
                'circle-opacity': 0.25,
                'circle-stroke-width': 0
              }
            } as any);
            target.addLayer({
              id: 'user-location-dot',
              type: 'circle',
              source: sourceId,
              paint: {
                'circle-radius': 6,
                'circle-color': '#3b82f6',
                'circle-stroke-width': 2.5,
                'circle-stroke-color': '#ffffff'
              }
            } as any);
          } else {
            (target.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson);
          }
        } catch (err) {
          console.warn('Failed to render user location:', err);
        }
      };
      if (target.isStyleLoaded()) apply();
      else target.once('style.load', apply);
    };

    const hideUserLocation = () => {
      const target = mapRef.current;
      if (!target) return;
      try {
        if (target.getLayer('user-location-dot')) target.removeLayer('user-location-dot');
        if (target.getLayer('user-location-halo')) target.removeLayer('user-location-halo');
        if (target.getSource('user-location-source')) target.removeSource('user-location-source');
      } catch {}
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        showUserLocation(coords);
        mapRef.current?.flyTo({ center: coords, zoom: 14, duration: 1500, essential: true });
      },
      () => {
        hideUserLocation();
        mapRef.current?.flyTo({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, duration: 1000 });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, []);

  const exportScreenshot = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      const canvas = map.getCanvas();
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
  }, []);

  const flip3dToPitch = useCallback(() => {
    mapRef.current?.easeTo({ pitch: is3d ? 0 : 55, duration: 1000 });
  }, [is3d]);

  return {
    mapContainer,
    mapRef,
    drawRef,
    isWebGLSupported,
    mapCoords,
    setMapCoords,
    is3d,
    setIs3d,
    isFullscreen,
    setClickContext,
    setDrawMode,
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
  };
}

// Re-point mapbox-gl-draw classes on module load (module-scope value used by App).
repointDrawClasses();
