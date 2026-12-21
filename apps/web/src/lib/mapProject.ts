import type { LayerItem } from '../types/map'

/** Saved map layers with the defaults Map Studio applies on load. */
export function normalizeLayers(raw: unknown[]): LayerItem[] {
  return (raw as any[]) // eslint-disable-line @typescript-eslint/no-explicit-any
    .filter((l) => l && l.id)
    .map((l) => ({
      ...l,
      geometryType:
        l.geometryType || l.data?.features?.[0]?.geometry?.type?.replace('Multi', '') || 'Polygon',
      itemType: l.itemType || 'vector',
      sourceType: l.sourceType || 'geojson',
      opacity: typeof l.opacity === 'number' ? l.opacity : 0.9,
      visible: l.visible !== false,
      style: l.style || {}
    }))
}
