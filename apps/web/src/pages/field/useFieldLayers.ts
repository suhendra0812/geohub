// The layers of a deployed map, drawn from the data on this device.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  db,
  type CachedFeature,
  type DatasetMeta,
  type DatasetState,
  type DeploymentMeta
} from '../../field/db'
import { revisionOf } from '../../field/sync'
import { fieldLayerMode } from '../../lib/fieldLayers'
import { normalizeLayers } from '../../lib/mapProject'
import type { LayerItem } from '../../types/map'

interface LocalDataset {
  revision: number
  meta: DatasetMeta
  /** Same order as `data.features`. */
  rows: CachedFeature[]
  data: GeoJSON.FeatureCollection
}

/** `ok`: works offline. The other states say why a layer is not (fully) there. */
export type LayerState = 'ok' | 'online-only' | Exclude<DatasetState, 'ready'>

const NO_DATA: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

/** The dataset as the attribute form shows it: aliases and field order from the map. */
export function formDataset(meta: DatasetMeta, layer: LayerItem, canWrite: boolean): DatasetMeta {
  const settings = layer.fields ?? []
  const place = (name: string) => {
    const i = settings.findIndex((s) => s.name === name)
    return i < 0 ? settings.length : i
  }
  const schema = (meta.schema ?? [])
    .map((f) => ({ ...f, alias: settings.find((s) => s.name === f.name)?.alias || f.alias }))
    .sort((a, b) => place(a.name) - place(b.name))
  return { ...meta, title: layer.name, schema, canWrite }
}

export function useFieldLayers(d: DeploymentMeta) {
  const [local, setLocal] = useState<Record<string, LocalDataset>>({})
  const localRef = useRef(local)

  const reload = useCallback(async () => {
    const next: Record<string, LocalDataset> = {}
    for (const id of Object.keys(d.datasets)) {
      const meta = await db.get<DatasetMeta>('datasets', id)
      if (!meta) continue
      const revision = revisionOf(id)
      const had = localRef.current[id]
      if (had?.revision === revision) {
        next[id] = { ...had, meta }
        continue
      }
      const rows = (await db.byIndex<CachedFeature>('features', 'assetId', id)).filter(
        (r) => r.feature.geometry
      )
      next[id] = {
        revision,
        meta,
        rows,
        data: { type: 'FeatureCollection', features: rows.map((r) => r.feature) }
      }
    }
    localRef.current = next
    setLocal(next)
  }, [d])
  useEffect(() => void reload(), [reload])

  // One collection object per layer: the prepared view is cached per object, and
  // two layers of one dataset would keep evicting each other's.
  const own = useRef(new Map<string, { of: object; data: GeoJSON.FeatureCollection }>())
  const layers = useMemo(
    () =>
      normalizeLayers(d.config.layers).map((l): LayerItem => {
        if (fieldLayerMode(l) !== 'dataset') return l
        const ds = local[l.assetId!]
        const visible = ds?.meta.fields
        const of = ds?.data ?? NO_DATA
        if (own.current.get(l.id)?.of !== of) own.current.set(l.id, { of, data: { ...of } })
        return {
          ...l,
          // Also when the map draws it from tiles: those need a connection.
          sourceType: 'geojson',
          tileUrl: undefined,
          sourceLayer: undefined,
          data: own.current.get(l.id)!.data,
          schema: ds?.meta.schema.filter((f) => !visible || visible.includes(f.name))
        }
      }),
    [d.config.layers, local]
  )

  const datasetOf = (layerId: string): LocalDataset | undefined => {
    const l = layers.find((x) => x.id === layerId)
    return l && fieldLayerMode(l) === 'dataset' ? local[l.assetId!] : undefined
  }
  const state = (layer: LayerItem): LayerState => {
    const mode = fieldLayerMode(layer)
    if (mode === 'online') return 'online-only'
    if (mode === 'inline') return 'ok'
    const s = d.datasets[layer.assetId!] ?? 'pending'
    return s === 'ready' ? 'ok' : s
  }
  /** The map only narrows: the server's answer and the dataset itself come first. */
  const canEdit = (layer: LayerItem): boolean => {
    const ds = datasetOf(layer.id)
    return (
      !!layer.fieldEditable &&
      !!ds?.meta.canWrite &&
      !ds.meta.imported &&
      state(layer) === 'ok' &&
      d.status !== 'unavailable'
    )
  }
  const unsent = useMemo(
    () => Object.values(local).flatMap((x) => x.rows.filter((r) => r.dirty).map((r) => r.feature)),
    [local]
  )

  /** The rows on this device were read. */
  const loaded = !Object.keys(d.datasets).length || Object.keys(local).length > 0

  return { layers, loaded, datasetOf, state, canEdit, unsent, reload }
}
