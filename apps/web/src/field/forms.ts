// Forms that were filled in but not saved yet, so they survive the app being closed: a phone
// often ends it while the camera is open. In a database of its own, so the one with the data
// keeps its version and an older GeoHub can still open it.
import type { Handle } from '../lib/geometryEdit'
import type { CachedFeature } from './db'

export type Draft = {
  id: string | null
  geometry: GeoJSON.Geometry | null
  props: Record<string, unknown>
  /** The row being edited, as it was when the form opened. */
  seen?: CachedFeature
}

export interface SavedForm {
  key: string
  deploymentId: string
  /** The layer of the feature; for a related record, of its parent. */
  layerId: string
  /** A record of a related table, reached through its parent. */
  relation?: { id: string; parentId: string }
  /** What is being filled in: the dataset or the relation. */
  title: string
  /** What the form started from. */
  draft: Draft
  values: Record<string, unknown>
  photos: File[]
  /** The shape, when it was changed. */
  step?: { geometry: GeoJSON.Geometry; accuracy?: number | null; picked: Handle | null }
  /** An attempt to save that failed halfway already stored the feature under this id. */
  storedId: string | null
  at: string
}

let opened: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('geohub-field-forms', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('forms', { keyPath: 'key' })
    req.onsuccess = () => {
      // Let a newer GeoHub in another tab upgrade; the next call opens again.
      req.result.onversionchange = () => {
        req.result.close()
        opened = null
      }
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
  opened.catch(() => (opened = null))
  return opened
}

async function write(job: (forms: IDBObjectStore) => void): Promise<void> {
  const t = (await open()).transaction('forms', 'readwrite')
  job(t.objectStore('forms'))
  await new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onabort = () => reject(t.error)
  })
}

export const keepForm = (form: SavedForm) => write((forms) => forms.put(form))
export const dropForm = (key: string) => write((forms) => forms.delete(key))

/** Newest first. */
export async function savedForms(deploymentId?: string): Promise<SavedForm[]> {
  const req = (await open()).transaction('forms').objectStore('forms').getAll()
  const all = await new Promise<SavedForm[]>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as SavedForm[])
    req.onerror = () => reject(req.error)
  })
  return all
    .filter((f) => !deploymentId || f.deploymentId === deploymentId)
    .sort((a, b) => b.at.localeCompare(a.at))
}

export async function dropFormsOf(deploymentId: string): Promise<void> {
  for (const f of await savedForms(deploymentId)) await dropForm(f.key)
}
