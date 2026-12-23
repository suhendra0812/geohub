import type { PortalAsset } from '../types/portal'

/**
 * What a map preview of the asset can draw itself: its features or its raster. Null for every other
 * asset (a map, app, service, file, table, …), which then gets no preview at all.
 */
export function previewKind(a: Pick<PortalAsset, 'type' | 'config'>): 'features' | 'raster' | null {
  const c = (a.config ?? {}) as { geometry_type?: string; raster?: { status?: string } }
  if (a.type === 'raster') return c.raster?.status === 'ready' ? 'raster' : null
  if (a.type === 'dataset' || a.type === 'form')
    return c.geometry_type === 'none' ? null : 'features'
  return null
}
