// A dataset layer of a saved Map Studio map used as an app data source.
// Source id `map:<mapId>/<layerId>`; rows are the layer's dataset with the
// layer's calculated fields and filter applied, so widgets count what the map shows.
import { fetchAsset, fetchFeatures } from '../services/api'
import type { PortalAsset } from '../types/portal'
import type { LayerItem, MapProjectConfig } from '../types/map'
import { normalizeLayers } from '../lib/mapProject'
import { layerFeatures } from '../lib/layerView'
import { tx } from '../i18n'
import type { Feature } from './data'

export interface LinkedMap {
  status: 'idle' | 'loading' | 'ready' | 'error'
  config?: MapProjectConfig
  layers: LayerItem[]
  error?: string
}

const PREFIX = 'map:'

export const layerSourceId = (mapId: string, layerId: string) => `${PREFIX}${mapId}/${layerId}`

export function parseLayerSource(id: string): { mapId: string; layerId: string } | null {
  if (!id?.startsWith(PREFIX)) return null
  const rest = id.slice(PREFIX.length)
  const slash = rest.indexOf('/')
  if (slash <= 0 || slash === rest.length - 1) return null
  return { mapId: rest.slice(0, slash), layerId: rest.slice(slash + 1) }
}

/** A layer whose features live in a GeoHub dataset (Map Studio saves these without `data`). OGC service layers also carry an `assetId`, but of the service. */
export function isHostedDataset(l: LayerItem): boolean {
  return !!l.assetId && !l.data && !l.ogc && l.itemType !== 'raster'
}

// In-flight loads only: widgets mounting together share one fetch, and every
// later mount refetches, so edits in Map Studio show up and nothing outlives a sign-out.
const inflight = new Map<string, Promise<LinkedMap>>()

export function loadMap(mapId: string): Promise<LinkedMap> {
  let p = inflight.get(mapId)
  if (!p) {
    p = fetchAsset(mapId)
      .then(
        (a) => {
          const config = a.config as unknown as MapProjectConfig
          return {
            status: 'ready' as const,
            config,
            layers: normalizeLayers(Array.isArray(config?.layers) ? config.layers : [])
          }
        },
        (e: Error) => ({ status: 'error' as const, layers: [], error: e.message })
      )
      .finally(() => inflight.delete(mapId))
    inflight.set(mapId, p)
  }
  return p
}

/** Rows of a layer source. Throws a readable error when the map or layer is gone or the layer has no dataset. */
export async function fetchLayerSource(
  id: string
): Promise<{ features: Feature[]; asset?: PortalAsset; layer: LayerItem }> {
  const ref = parseLayerSource(id)
  if (!ref) throw new Error(tx('Sumber layer tidak valid', 'Invalid layer source'))
  const map = await loadMap(ref.mapId)
  if (map.status === 'error')
    throw new Error(
      tx('Peta tersimpan tidak dapat dibuka', 'The saved map cannot be opened') +
        (map.error ? `: ${map.error}` : '')
    )
  const layer = map.layers.find((l) => l.id === ref.layerId)
  if (!layer)
    throw new Error(tx('Layer tidak ada lagi di peta', 'The layer is no longer in the map'))
  if (!isHostedDataset(layer))
    throw new Error(tx('Layer ini bukan dataset', 'This layer is not a dataset'))
  const [asset, fc] = await Promise.all([
    fetchAsset(layer.assetId!).catch(() => undefined),
    fetchFeatures(layer.assetId!)
  ])
  const view = layerFeatures({ ...layer, data: fc as GeoJSON.FeatureCollection })
  const features = view.shown.map((vf) => ({ ...vf.feature, properties: vf.props }) as Feature)
  return { features, asset, layer }
}
