import { useCallback, useRef, useState, useEffect } from 'react';
import MapboxDraw from '@mapbox/mapbox-gl-draw';
import { DrawMode, LayerItem } from '../../types/geoportal';

function promptFeatureProperties(
  schema?: Array<{ name: string; alias?: string; dataType?: string; nullable?: boolean }>
): Record<string, unknown> {
  const props: Record<string, unknown> = { created_at: new Date().toISOString() };
  if (!schema || schema.length === 0) return props;
  for (const field of schema) {
    const label = field.alias || field.name;
    const raw = prompt(`Isi nilai untuk "${label}" (${field.dataType || 'text'}):`);
    if (raw === null) continue;
    const trimmed = raw.trim();
    if (trimmed === '') continue;
    const type = field.dataType || 'text';
    let value: unknown = trimmed;
    if (type === 'integer') value = parseInt(trimmed, 10);
    else if (type === 'decimal') value = parseFloat(trimmed);
    else if (type === 'boolean') value = trimmed.toLowerCase() === 'true' || trimmed === '1' || trimmed === 'ya';
    props[field.name] =
      Number.isNaN(value as number) && (type === 'integer' || type === 'decimal') ? trimmed : value;
  }
  return props;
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

  const drawModeRef = useRef<DrawMode>('none');
  const targetIdRef = useRef<string | null>(null);
  const drawReadyRef = useRef(true);

  useEffect(() => {
    drawModeRef.current = drawMode;
    targetIdRef.current = drawTargetLayerId ?? selectedTableLayerIdRef.current;
  }, [drawMode, drawTargetLayerId, selectedTableLayerIdRef]);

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
    setDrawMode(mode);
    drawModeRef.current = mode;
  }, []);

  const finishDrawing = useCallback(() => {
    const draw = drawRef.current;
    if (!draw || !drawReadyRef.current) return;
    draw.changeMode('simple_select');
  }, [drawRef]);

  const clearDrawing = useCallback(() => {
    const draw = drawRef.current;
    if (draw && drawReadyRef.current) {
      draw.changeMode('simple_select');
      draw.deleteAll();
    }
    drawModeRef.current = 'none';
    setDrawMode('none');
    setDrawPoints([]);
    setDrawTargetLayerId(null);
  }, [drawRef]);

  const handleDrawnFeature = useCallback(
    (feature: GeoJSON.Feature) => {
      if (!feature || !feature.geometry) return;
      const targetId = targetIdRef.current;
      const targetLayer = layersRef.current.find((l) => l.id === targetId);
      const intoDataset =
        targetLayer && (targetLayer.isUserDataset || targetLayer.assetId) && targetLayer.schema;

      const geomType = feature.geometry.type.replace('Multi', '') || 'Point';
      if (intoDataset) {
        const props = promptFeatureProperties(targetLayer.schema);
        const feat: GeoJSON.Feature = { ...feature, properties: props };
        onAddFeature(targetId as string, feat);
      } else {
        const label = String(feature.properties?.name || 'Feature_' + Date.now());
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
          data: { type: 'FeatureCollection', features: [feature] }
        };
        onAddLayer(newLayer);
      }

      const draw = drawRef.current;
      if (draw) {
        draw.deleteAll();
      }
    },
    [targetIdRef, layersRef, onAddFeature, onAddLayer, drawRef]
  );

  return {
    drawMode,
    setDrawMode: setDrawModeBoth,
    drawPoints,
    setDrawPoints,
    drawTargetLayerId,
    setDrawTargetLayerId,
    armDrawMode,
    finishDrawing,
    clearDrawing,
    handleDrawnFeature
  };
}
