import { useCallback, useRef, useState, useEffect } from 'react';
import MapboxDraw from '@mapbox/mapbox-gl-draw';
import { DrawMode, LayerItem, DatasetFieldSchema } from '../../types/map';

export interface PendingDraw {
  feature: GeoJSON.Feature;
  schema: DatasetFieldSchema[];
  targetLayer: LayerItem | null;
  intoDataset: boolean;
  geometryType: string;
}

export function useDrawing(options: {
  drawRef: React.MutableRefObject<MapboxDraw | null>;
  layersRef: React.MutableRefObject<LayerItem[]>;
  selectedTableLayerIdRef: React.MutableRefObject<string | null>;
  setDrawModeOnMap: (mode: DrawMode) => void;
  onAddFeature: (layerId: string, feature: GeoJSON.Feature) => void;
  onAddLayer: (layer: LayerItem) => void;
}) {
  const { drawRef, layersRef, selectedTableLayerIdRef, setDrawModeOnMap, onAddFeature, onAddLayer } = options;

  const [drawMode, setDrawMode] = useState<DrawMode>('none');
  const [drawPoints, setDrawPoints] = useState<[number, number][]>([]);
  const [drawTargetLayerId, setDrawTargetLayerId] = useState<string | null>(null);
  const [pendingDraw, setPendingDraw] = useState<PendingDraw | null>(null);

  const drawModeRef = useRef<DrawMode>('none');
  const targetIdRef = useRef<string | null>(null);
  const drawReadyRef = useRef(true);

  useEffect(() => {
    drawModeRef.current = drawMode;
    targetIdRef.current = drawTargetLayerId ?? selectedTableLayerIdRef.current;
  }, [drawMode, drawTargetLayerId, selectedTableLayerIdRef]);

  const resetDraw = useCallback(() => {
    const draw = drawRef.current;
    if (draw && drawReadyRef.current) {
      draw.changeMode('simple_select');
      draw.deleteAll();
    }
    drawModeRef.current = 'none';
    setDrawMode('none');
    setDrawPoints([]);
  }, [drawRef]);

  const armDrawMode = useCallback(
    (mode: DrawMode) => {
      const draw = drawRef.current;
      if (!draw || !drawReadyRef.current) return;
      setDrawModeOnMap(mode);
      if (mode !== 'none') {
        const dmode =
          mode === 'point' ? 'draw_point' : mode === 'line' ? 'draw_line_string' : 'draw_polygon';
        draw.changeMode(dmode as 'draw_point');
      } else {
        draw.changeMode('simple_select');
        draw.deleteAll();
      }
    },
    [drawRef, setDrawModeOnMap]
  );

  // Keep the toolkit in sync with the toolbar draw-mode toggle.
  useEffect(() => {
    if (!drawReadyRef.current) return;
    armDrawMode(drawMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawMode]);

  const setDrawModeBoth = useCallback((mode: DrawMode) => {
    setPendingDraw(null);
    setDrawMode(mode);
    drawModeRef.current = mode;
  }, []);

  const finishDrawing = useCallback(() => {
    const draw = drawRef.current;
    if (!draw || !drawReadyRef.current) return;
    draw.changeMode('simple_select');
  }, [drawRef]);

  const clearDrawing = useCallback(() => {
    resetDraw();
    setPendingDraw(null);
    setDrawTargetLayerId(null);
  }, [resetDraw]);

  // Triggered by the map's draw.create event once a geometry is finished.
  const handleDrawnFeature = useCallback(
    (feature: GeoJSON.Feature) => {
      if (!feature || !feature.geometry) return;
      const targetId = targetIdRef.current;
      const targetLayer = layersRef.current.find((l) => l.id === targetId) || null;
      const intoDataset =
        !!targetLayer && !!(targetLayer.isUserDataset || targetLayer.assetId) && !!targetLayer.schema;
      setPendingDraw({
        feature,
        schema: targetLayer?.schema || [],
        targetLayer,
        intoDataset,
        geometryType: feature.geometry.type || 'Point'
      });
    },
    [targetIdRef, layersRef]
  );

  const commitPendingDraw = useCallback(
    (props: Record<string, unknown>, name?: string) => {
      const pending = pendingDraw;
      if (!pending || !pending.feature || !pending.feature.geometry) return;
      const { feature, intoDataset, targetLayer } = pending;
      const geomType = feature.geometry.type.replace('Multi', '') || 'Point';

      if (intoDataset && targetLayer) {
        const feat: GeoJSON.Feature = { ...feature, properties: { ...(feature.properties || {}), ...props } };
        onAddFeature(targetLayer.id, feat);
      } else {
        const label =
          name?.trim() ||
          String(feature.properties?.name || 'Feature_' + Date.now());
        const newLayer: LayerItem = {
          id: 'user-draw-' + Date.now(),
          name: label,
          itemType: 'vector',
          geometryType: geomType as LayerItem['geometryType'],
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
          data: { type: 'FeatureCollection', features: [{ ...feature, properties: props }] }
        };
        onAddLayer(newLayer);
      }

      resetDraw();
      setPendingDraw(null);
    },
    [pendingDraw, resetDraw, onAddFeature, onAddLayer]
  );

  const discardPendingDraw = useCallback(() => {
    resetDraw();
    setPendingDraw(null);
  }, [resetDraw]);

  return {
    drawMode,
    setDrawMode: setDrawModeBoth,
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
  };
}
