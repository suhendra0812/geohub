// Minimal promise wrapper over IndexedDB for the offline field app.
// Stores: deployments (a map and its configuration), datasets (meta + sync
// cursor), features (cached rows), queue (pending edits), blobs (photos/audio
// waiting for upload), conflicts. Datasets are stored once by id, so
// deployments that use the same dataset share one copy and one queue.

import type { StyleSpecification } from 'maplibre-gl'
import type { LayerItem } from '../types/map'
import { tx } from '../i18n'

const DB_NAME = 'geohub-field'
const DB_VERSION = 2

export interface FieldField {
  name: string
  alias?: string
  dataType?: string
  nullable?: boolean
  description?: string
  /** Pre-filled for new features. */
  defaultValue?: string | number | boolean | null
  /** Pick-list or numeric range from the dataset schema. */
  domain?:
    | { type: 'coded'; values: { code: string | number | boolean; label: string }[] }
    | { type: 'range'; min?: number | null; max?: number | null }
  /** Set on a relation key field (holds the parent feature id); filled automatically. */
  relation?: string
}

/** A relation from a downloaded parent dataset to one of its child tables. */
export interface FieldRelation {
  id: string
  name: string
  childId: string
  childKey: string
  /** The table is above the offline limit; not tried again while its parent is on the device. */
  tooLarge?: boolean
}

export interface DatasetMeta {
  id: string
  title: string
  geometryType: string
  schema: FieldField[]
  fields: string[] | null
  canWrite: boolean
  cursor: number
  downloadedAt: string
  extent?: [number, number, number, number] | null
  /** Child tables of this dataset (parent side only). */
  relations?: FieldRelation[]
  /** A table (no geometry): reached through its parent's form, not listed. */
  isTable?: boolean
  /** Imported from a data source: read-only on the server. */
  imported?: boolean
  /** No longer wanted on this device; deleted once its edits have been sent. */
  released?: boolean
}

/**
 * `pending`: not (fully) downloaded yet. `too-large`: above the offline limit.
 * `no-access`: the officer may not read it.
 */
export type DatasetState = 'ready' | 'pending' | 'no-access' | 'too-large'

/** The parts of a saved map that Field uses. */
export interface SavedMapConfig {
  basemapId?: string
  center?: [number, number]
  zoom?: number
  pitch?: number
  bearing?: number
  layers: LayerItem[]
}

/** A field deployment on this device, with a copy of its map. */
export interface DeploymentMeta {
  id: string
  title: string
  description: string
  mapId: string
  mapTitle: string
  config: SavedMapConfig
  /** Basemap style document, when the basemap is a URL: without it no map is drawn offline. */
  basemapStyle?: { id: string; style: StyleSpecification }
  /** Hosted datasets of the map, by asset id. */
  datasets: Record<string, DatasetState>
  /** `partial`: an unfinished download. `unavailable`: withdrawn or deleted on the server. */
  status: 'partial' | 'ready' | 'unavailable'
  /** As the server knows it; see `isFavorite` for a choice made offline. */
  favorite?: boolean
  downloadedAt: string
}

export interface CachedFeature {
  key: string // `${assetId}:${id}`
  assetId: string
  id: string
  version: number | null // null = created offline, never synced
  feature: GeoJSON.Feature
  dirty: boolean
}

export type QueuedOp =
  | {
      seq?: number
      assetId: string
      op: 'upsert'
      id: string
      base_version: number | null
      geometry: GeoJSON.Geometry | null
      properties: Record<string, unknown>
      at: string
    }
  | {
      seq?: number
      assetId: string
      op: 'delete'
      id: string
      base_version: number | null
      /** The attributes it had, to name it in the list of unsent changes. Not sent. */
      was?: Record<string, unknown> | null
      at: string
    }

export interface PendingBlob {
  id: string
  assetId: string
  featureId: string
  filename: string
  type: string
  blob: Blob
  at: string
}

export interface ConflictRecord {
  key: string
  assetId: string
  id: string
  /**
   * `waiting`: a child record held back until its parent feature syncs.
   * A `denied` record with a `held:` key is still queued and is sent again.
   */
  status: 'conflict' | 'denied' | 'error' | 'waiting'
  message?: string
  local?: Record<string, unknown>
  /** The edit also changed the shape. */
  reshaped?: boolean
  server?: unknown
  at: string
}

let dbp: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      let refused = false
      req.onupgradeneeded = (e) => {
        const db = req.result
        if (e.oldVersion < 1) {
          db.createObjectStore('datasets', { keyPath: 'id' })
          const f = db.createObjectStore('features', { keyPath: 'key' })
          f.createIndex('assetId', 'assetId')
          const q = db.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true })
          q.createIndex('assetId', 'assetId')
          const b = db.createObjectStore('blobs', { keyPath: 'id' })
          b.createIndex('featureId', 'featureId')
          db.createObjectStore('conflicts', { keyPath: 'key' })
        }
        // Only adds a store: rows and unsent edits of version 1 stay as they are.
        if (e.oldVersion < 2) db.createObjectStore('deployments', { keyPath: 'id' })
      }
      req.onsuccess = () => {
        if (refused) return req.result.close()
        // Let a newer GeoHub in another tab upgrade; the next call opens again.
        req.result.onversionchange = () => {
          req.result.close()
          dbp = null
        }
        resolve(req.result)
      }
      req.onerror = () => reject(req.error)
      req.onblocked = () => {
        refused = true
        reject(
          new Error(
            tx(
              'GeoHub versi lama masih terbuka di tab lain. Tutup tab itu, lalu muat ulang halaman ini.',
              'An older GeoHub is still open in another tab. Close that tab, then reload this page.'
            )
          )
        )
      }
    })
    dbp.catch(() => (dbp = null))
  }
  return dbp
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** Settles with the transaction, not with a request: a full disk only shows at commit. */
export function finished(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onabort = () =>
      reject(
        t.error?.name === 'QuotaExceededError'
          ? new Error(
              tx(
                'Penyimpanan perangkat penuh. Kosongkan ruang, lalu coba lagi.',
                'The device storage is full. Free some space, then try again.'
              )
            )
          : (t.error ?? new Error('IndexedDB transaction aborted'))
      )
  })
}

/** Reads and writes inside one transaction; see `db.atomic`. */
export interface AtomicStores {
  get<T>(name: string, key: IDBValidKey): Promise<T | undefined>
  byIndex<T>(name: string, index: string, value: IDBValidKey): Promise<T[]>
  put(name: string, value: unknown): void
  del(name: string, key: IDBValidKey): void
}

async function store(name: string, mode: IDBTransactionMode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name)
}

export const db = {
  async get<T>(name: string, key: IDBValidKey): Promise<T | undefined> {
    return wrap((await store(name)).get(key)) as Promise<T | undefined>
  },
  async all<T>(name: string): Promise<T[]> {
    return wrap((await store(name)).getAll()) as Promise<T[]>
  },
  async byIndex<T>(name: string, index: string, value: IDBValidKey): Promise<T[]> {
    return wrap((await store(name)).index(index).getAll(value)) as Promise<T[]>
  },
  async put(name: string, value: unknown): Promise<void> {
    await db.putMany(name, [value])
  },
  async del(name: string, key: IDBValidKey): Promise<void> {
    await db.delMany(name, [key])
  },
  /** Bulk put in a single transaction (fast for thousands of features). */
  async putMany(name: string, values: unknown[]): Promise<void> {
    const t = (await open()).transaction(name, 'readwrite')
    const s = t.objectStore(name)
    values.forEach((v) => s.put(v))
    await finished(t)
  },
  async delMany(name: string, keys: IDBValidKey[]): Promise<void> {
    const t = (await open()).transaction(name, 'readwrite')
    const s = t.objectStore(name)
    keys.forEach((k) => s.delete(k))
    await finished(t)
  },
  /**
   * All or nothing, and nobody else writes in between. `job` may only await the
   * stores it is given: waiting for anything else ends the transaction.
   */
  async atomic<T>(names: string[], job: (s: AtomicStores) => Promise<T>): Promise<T> {
    const t = (await open()).transaction(names, 'readwrite')
    const done = finished(t)
    done.catch(() => {}) // reported below
    let result: T
    try {
      result = await job({
        get: (name, key) => wrap(t.objectStore(name).get(key)),
        byIndex: (name, index, value) => wrap(t.objectStore(name).index(index).getAll(value)),
        put: (name, value) => void t.objectStore(name).put(value),
        del: (name, key) => void t.objectStore(name).delete(key)
      })
    } catch (e) {
      try {
        t.abort()
      } catch {
        /* already over */
      }
      throw e
    }
    await done
    return result
  },
  async count(name: string): Promise<number> {
    return wrap((await store(name)).count())
  },
  async countBy(name: string, index: string, value: IDBValidKey): Promise<number> {
    return wrap((await store(name)).index(index).count(value))
  }
}

export const featureKey = (assetId: string, id: string) => `${assetId}:${id}`
