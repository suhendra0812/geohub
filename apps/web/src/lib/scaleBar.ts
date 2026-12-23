export interface ScaleBar {
  width: number
  label: string
}

/** Ground size of a CSS pixel. MapLibre counts zoom in 512 px tiles, not 256 px. */
const metersPerPixel = (lat: number, zoom: number) =>
  (78271.51696 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom)

/**
 * Computes a "nice" scale bar width and label from the map center latitude
 * and zoom level.
 */
export function computeScaleBar(lat: number, zoom: number, targetPx = 90): ScaleBar {
  const perPixel = metersPerPixel(lat, zoom)
  const rawMeters = perPixel * targetPx
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMeters)))
  const normalized = rawMeters / magnitude
  // Round down, so the bar is never longer than targetPx.
  const nice = normalized >= 5 ? 5 : normalized >= 2 ? 2 : 1
  const scaleMeters = nice * magnitude
  const widthPx = Math.round(scaleMeters / perPixel)
  const label =
    scaleMeters >= 1000
      ? `${(scaleMeters / 1000).toFixed(scaleMeters < 10000 ? 1 : 0)} km`
      : `${Math.round(scaleMeters)} m`
  return { width: widthPx, label }
}

/** The map scale as 1:n (n rounded to two digits), for a CSS pixel of 0.28 mm like OGC services. */
export function scaleDenominator(lat: number, zoom: number): number {
  return Number((metersPerPixel(lat, zoom) / 0.00028).toPrecision(2))
}
