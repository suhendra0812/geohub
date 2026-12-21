// A Map Studio map linked into an app: loaded at runtime (never copied), so the
// app always shows the map as it was last saved. Dataset layers draw from their
// layer source (`map:<mapId>/<layerId>`) so app filters and selection apply to them.
import { useEffect, useMemo, useState } from 'react'
import type { LayerItem } from '../types/map'
import { filterRows, useAppData } from './data'
import { isHostedDataset, layerSourceId, loadMap, type LinkedMap } from './layerSource'

export { isHostedDataset, type LinkedMap }

const IDLE: LinkedMap = { status: 'idle', layers: [] }

export function useLinkedMap(mapId?: string): LinkedMap {
  const [state, setState] = useState<LinkedMap>(IDLE)
  useEffect(() => {
    if (!mapId) return setState(IDLE)
    let live = true
    setState({ status: 'loading', layers: [] })
    void loadMap(mapId).then((s) => live && setState(s))
    return () => {
      live = false
    }
  }, [mapId])
  return state
}

/**
 * The linked map's layers as they should be drawn now: dataset layers filtered
 * by the app, hidden ones off. Only hosted dataset layers keep `assetId`
 * downstream, set to their layer source id: it marks a layer as an app source
 * (selection, highlight, details, zoom).
 */
export function useLinkedLayers(mapId?: string): LayerItem[] {
  const { layers } = useLinkedMap(mapId)
  const { datasets, ensure, filters, hidden } = useAppData()
  const src = useMemo(
    () => new Map(layers.filter(isHostedDataset).map((l) => [l.id, layerSourceId(mapId!, l.id)])),
    [layers, mapId]
  )
  useEffect(() => src.forEach((id) => ensure(id)), [src, ensure])
  return useMemo(
    () =>
      layers
        .filter((l) => !src.has(l.id) || datasets[src.get(l.id)!]?.status !== 'error')
        .map((l) => {
          const visible = l.visible && !hidden[l.id]
          const id = src.get(l.id)
          if (!id) return { ...l, visible, assetId: undefined }
          const rows = filterRows(datasets[id]?.features ?? [], filters, id).filter(
            (f) => f.geometry
          )
          return {
            ...l,
            visible,
            assetId: id,
            data: { type: 'FeatureCollection', features: rows as GeoJSON.Feature[] }
          }
        }),
    [layers, src, datasets, filters, hidden]
  )
}
