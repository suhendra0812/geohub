export interface ScaleBar {
  width: number;
  label: string;
}

/**
 * Computes a "nice" scale bar width and label from the map center latitude
 * and zoom level.
 */
export function computeScaleBar(lat: number, zoom: number, targetPx = 90): ScaleBar {
  const latRad = (lat * Math.PI) / 180;
  const metersPerPixelZoom = (156543.03392 * Math.cos(latRad)) / Math.pow(2, zoom);
  const rawMeters = metersPerPixelZoom * targetPx;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMeters)));
  const normalized = rawMeters / magnitude;
  let nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  const scaleMeters = nice * magnitude;
  const widthPx = Math.round(scaleMeters / metersPerPixelZoom);
  const label =
    scaleMeters >= 1000
      ? `${(scaleMeters / 1000).toFixed(scaleMeters < 10000 ? 1 : 0)} km`
      : `${Math.round(scaleMeters)} m`;
  return { width: widthPx, label };
}
