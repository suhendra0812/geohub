import type { PortalAsset } from '../types/portal'

/** Where opening an asset leads: the app that shows it, or its details page. */
export function assetRoute(a: Pick<PortalAsset, 'id' | 'type'>): string {
  if (a.type === 'map') return `/apps/map-studio?asset=${a.id}`
  if (a.type === 'app') return `/apps/view/${a.id}`
  if (a.type === 'field') return `/field/${a.id}`
  return `/catalogue/item/${a.id}`
}
