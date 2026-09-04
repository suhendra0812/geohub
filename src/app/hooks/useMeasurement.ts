import { useCallback, useState } from 'react';
import { MeasurementMode } from '../../types/geoportal';
import { calculatePathDistance, calculatePolygonArea } from '../../services/gisUtils';

export function useMeasurement() {
  const [measurementMode, setMeasurementMode] = useState<MeasurementMode>('none');
  const [measurePoints, setMeasurePoints] = useState<[number, number][]>([]);

  const addMeasurePoint = useCallback((pt: [number, number]) => {
    setMeasurePoints((prev) => [...prev, pt]);
  }, []);

  const setMode = useCallback((mode: MeasurementMode) => {
    setMeasurementMode(mode);
    setMeasurePoints([]);
  }, []);

  const clearMeasurement = useCallback(() => setMeasurePoints([]), []);

  const value = {
    distance:
      measurementMode === 'distance' ? calculatePathDistance(measurePoints) : undefined,
    area: measurementMode === 'area' ? calculatePolygonArea(measurePoints) : undefined,
    pointCount: measurePoints.length
  };

  return {
    measurementMode,
    measurePoints,
    setMeasurementMode: setMode,
    addMeasurePoint,
    clearMeasurement,
    measurementValue: value
  };
}
