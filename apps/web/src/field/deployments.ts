// Field deployments on this device: a map with its configuration, and the
// datasets it needs, ready to work offline.
import { fetchAsset, searchAssets, setFavorite } from '../services/api'
import { basemapFor, DEFAULT_BASEMAP } from '../services/basemaps'
import { fieldLayerMode } from '../lib/fieldLayers'
import type { PortalAsset } from '../types/portal'
import { tx } from '../i18n'
import { removeBasemap } from './basemap'
import {
  db,
  type DatasetMeta,
  type DatasetState,
  type DeploymentMeta,
  type SavedMapConfig
} from './db'
import {
  ensureSession,
  exclusive,
  fetchDataset,
  hasUnsent,
  isGone,
  onDatasetsSynced,
  removeDownload,
  usedDatasets
} from './sync'

/**
 * The basemap of a deployed map. "Automatic (theme)" is always the light one here: it reads better
 * outdoors, and a downloaded area has to stay the same basemap when the theme changes.
 */
export const basemapOf = (id?: string) => basemapFor(id || DEFAULT_BASEMAP.id, false)

/** The style document of a basemap given by URL. Without it nothing is drawn offline. */
async function basemapStyle(
  config: SavedMapConfig,
  had?: DeploymentMeta['basemapStyle'],
  fresh = false
): Promise<DeploymentMeta['basemapStyle']> {
  const basemap = basemapOf(config.basemapId)
  const url: unknown = basemap.styleSpec
  if (typeof url !== 'string') return undefined
  const same = had?.id === basemap.id ? had : undefined
  if (same && !fresh) return same
  try {
    const res = await fetch(url)
    return res.ok ? { id: basemap.id, style: await res.json() } : same
  } catch {
    return same // the basemap host is down: without a copy, Field uses a plain background
  }
}

/** Hosted datasets the map draws, each once. */
const datasetIds = (config: SavedMapConfig): string[] => [
  ...new Set(config.layers.filter((l) => fieldLayerMode(l) === 'dataset').map((l) => l.assetId!))
]

/** Read the deployment and its map, keeping what the device knows about the datasets. */
async function readDeployment(id: string, fresh = false): Promise<DeploymentMeta> {
  const had = await db.get<DeploymentMeta>('deployments', id)
  const asset = await fetchAsset(id)
  if (asset.type !== 'field')
    throw new Error(tx('Aset ini bukan peta Field.', 'This asset is not a field deployment.'))
  const mapId = String(asset.config?.mapId ?? '')
  const map = await fetchAsset(mapId)
  const raw = (map.config ?? {}) as Partial<SavedMapConfig>
  const config: SavedMapConfig = {
    basemapId: raw.basemapId,
    center: raw.center,
    zoom: raw.zoom,
    pitch: raw.pitch,
    bearing: raw.bearing,
    layers: Array.isArray(raw.layers) ? raw.layers.filter((l) => l?.id) : []
  }
  const datasets: Record<string, DatasetState> = {}
  for (const d of datasetIds(config)) {
    // Another deployment may have brought the dataset already; it is still refreshed below.
    datasets[d] = had?.datasets[d] ?? 'pending'
  }
  return {
    id,
    title: asset.title,
    description: asset.description,
    mapId,
    mapTitle: map.title,
    config,
    basemapStyle: await basemapStyle(config, had?.basemapStyle, fresh),
    datasets,
    status: had?.status === 'ready' ? 'ready' : 'partial',
    favorite: asset.favorited,
    downloadedAt: had?.downloadedAt ?? new Date().toISOString()
  }
}

/** A dataset wanted again must not be deleted by an earlier removal. */
async function keep(assetId: string) {
  const meta = await db.get<DatasetMeta>('datasets', assetId)
  if (meta?.released) await db.put('datasets', { ...meta, released: undefined })
}

/** Delete datasets nothing uses any more; those with unsent edits go once they are sent. */
async function release(ids: string[]): Promise<string[]> {
  const kept: string[] = []
  const used = await usedDatasets()
  for (const id of ids) {
    if (used.has(id)) continue
    const meta = await db.get<DatasetMeta>('datasets', id)
    if (!meta) continue
    if (await hasUnsent(id)) {
      await db.put('datasets', { ...meta, released: true })
      kept.push(meta.title)
    } else {
      await removeDownload(id)
      // A related table with unsent records was left behind by removeDownload.
      for (const r of meta.relations ?? []) {
        const child = await db.get<DatasetMeta>('datasets', r.childId)
        if (child && !used.has(child.id) && (await hasUnsent(child.id))) {
          await db.put('datasets', { ...child, released: true })
          kept.push(child.title)
        }
      }
    }
  }
  return kept
}

/**
 * Download a deployment, or finish an interrupted download. `fresh` loads the map,
 * its basemap style and every row again; unsent edits stay.
 */
export function downloadDeployment(
  id: string,
  onProgress?: (done: number, total: number) => void,
  fresh = false
): Promise<DeploymentMeta> {
  return exclusive(async () => {
    await ensureSession()
    const had = await db.get<DeploymentMeta>('deployments', id)
    let d = await readDeployment(id, fresh)
    await db.put('deployments', d)
    const ids = Object.keys(d.datasets)
    for (const [i, assetId] of ids.entries()) {
      onProgress?.(i, ids.length)
      await keep(assetId)
      const state = await fetchDataset(assetId, fresh)
      d = { ...d, datasets: { ...d.datasets, [assetId]: state } }
      await db.put('deployments', d)
    }
    d = { ...d, status: 'ready', downloadedAt: new Date().toISOString() }
    await db.put('deployments', d)
    await release(Object.keys(had?.datasets ?? {}).filter((x) => !(x in d.datasets)))
    return d
  })
}

/** Bring map changes to the device, and mark a deployment that was withdrawn or deleted. */
async function refreshDeployment(id: string): Promise<void> {
  const had = await db.get<DeploymentMeta>('deployments', id)
  if (!had) return
  let d: DeploymentMeta
  try {
    d = await readDeployment(id)
  } catch (e) {
    if (!isGone(e)) throw e
    // Stays on the device, read-only: the officer may still need to see it.
    await db.put('deployments', { ...had, status: 'unavailable' })
    return
  }
  // An interrupted download is finished by the officer, not in the background.
  if (d.status === 'partial' && had.status === 'partial') return db.put('deployments', d)
  d.status = 'ready'
  await db.put('deployments', d)
  for (const [assetId, state] of Object.entries(d.datasets)) {
    // New on the map, or refused last time. Too large stays so until downloaded again by hand.
    if (state !== 'pending' && state !== 'no-access') continue
    await keep(assetId)
    d = { ...d, datasets: { ...d.datasets, [assetId]: await fetchDataset(assetId) } }
    await db.put('deployments', d)
  }
  await release(Object.keys(had.datasets).filter((x) => !(x in d.datasets)))
}

onDatasetsSynced(async (only) => {
  await sendFavorites()
  for (const d of await db.all<DeploymentMeta>('deployments'))
    if (!only || d.id === only) await refreshDeployment(d.id)
})

// ---- favourites: the same ones as in the catalogue. A choice made offline waits here.

const FAVORITES = 'geohub_field_favorites'
const readChoices = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(FAVORITES) ?? '{}')
  } catch {
    return {}
  }
}

/** The choice on this device that was not sent yet, else what the server said. */
export const isFavorite = (id: string, known?: boolean) => readChoices()[id] ?? !!known

async function sendFavorites(): Promise<void> {
  for (const [id, on] of Object.entries(readChoices())) {
    try {
      await setFavorite(id, on)
    } catch (e) {
      if (!isGone(e)) throw e // withdrawn or deleted: nothing left to mark on the server
    }
    const d = await db.get<DeploymentMeta>('deployments', id)
    if (d) await db.put('deployments', { ...d, favorite: on })
    const choices = readChoices()
    if (choices[id] !== on) continue // changed again meanwhile: sent next time
    delete choices[id]
    localStorage.setItem(FAVORITES, JSON.stringify(choices))
  }
}

/** Takes effect at once; the promise settles when the server knows, or cannot be told now. */
export async function chooseFavorite(id: string, on: boolean): Promise<void> {
  localStorage.setItem(FAVORITES, JSON.stringify({ ...readChoices(), [id]: on }))
  if (!navigator.onLine) return
  await exclusive(async () => {
    await ensureSession()
    await sendFavorites()
  }).catch(() => {}) // sent with the next sync
}

/** Take a deployment off the device. Returns the datasets kept because of unsent edits. */
export function removeDeployment(id: string): Promise<string[]> {
  return exclusive(async () => {
    const d = await db.get<DeploymentMeta>('deployments', id)
    if (!d) return []
    await db.del('deployments', id)
    await removeBasemap(id).catch(() => {}) // the map itself is gone either way
    return release(Object.keys(d.datasets))
  })
}

/** Datasets of the version that worked per dataset, which no deployment uses. */
export async function legacyDatasets(): Promise<DatasetMeta[]> {
  const used = await usedDatasets()
  return (await db.all<DatasetMeta>('datasets')).filter(
    (m) => !m.isTable && !m.released && !used.has(m.id)
  )
}

export function removeLegacy(id: string): Promise<void> {
  return exclusive(async () => {
    await release([id])
  })
}

/** Every deployment the officer can see. */
export async function availableDeployments(): Promise<PortalAsset[]> {
  const found: PortalAsset[] = []
  for (;;) {
    const { items, total } = await searchAssets({
      type: 'field',
      limit: 200,
      offset: found.length,
      sort: 'title'
    })
    found.push(...items)
    if (!items.length || found.length >= total) return found
  }
}
