// How GeoHub Field treats the layers of a map (Map Studio and the field deployment page).
import { fetchAsset } from '../services/api'
import { isServiceLayer } from './featureEdits'
import { tx } from '../i18n'
import type { LayerItem } from '../types/map'

/**
 * `dataset`: a hosted dataset, downloaded for offline use and possibly editable.
 * `inline`: features stored in the map itself, offline but read-only.
 * `online`: services, tiles and rasters, drawn only with a connection.
 */
export type FieldLayerMode = 'dataset' | 'inline' | 'online'

export function fieldLayerMode(l: LayerItem): FieldLayerMode {
  if (l.itemType === 'raster' || l.isLive) return 'online'
  if (l.assetId && !isServiceLayer(l)) return 'dataset'
  return l.data ? 'inline' : 'online'
}

/**
 * Why a layer cannot be edited in Field, or null when it can. Asks the API, because a saved map
 * does not keep the dataset's own settings.
 */
export async function fieldEditBlocked(l: LayerItem): Promise<string | null> {
  if (fieldLayerMode(l) !== 'dataset')
    return tx(
      'Hanya layer dari dataset GeoHub yang bisa diedit di Field.',
      'Only layers from a GeoHub dataset can be edited in Field.'
    )
  try {
    const asset = await fetchAsset(l.assetId!)
    return asset.config?.import
      ? tx(
          'Dataset ini diimpor dari sumber data, jadi hanya-baca.',
          'This dataset is imported from a data source, so it is read-only.'
        )
      : null
  } catch {
    return tx('Dataset ini tidak bisa diakses.', 'This dataset cannot be accessed.')
  }
}
