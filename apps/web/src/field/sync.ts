// Offline-first sync engine for the field app.
//
// * Edits are written to IndexedDB immediately and appended to a queue.
// * `syncAll()` pushes queued ops per dataset (server applies each op
//   independently), then pulls changes since the stored cursor. A dataset the
//   server refuses does not stop the others; its edits stay queued.
// * Conflicts (someone else edited the same feature) keep the server copy and
//   are listed for the user; nothing is silently overwritten.
// * Photos/audio are uploaded after their feature exists on the server,
//   straight to object storage via presigned URLs.

import { ApiError, request, send } from '../services/api/http'
import { putWithProgress } from '../services/api/assets'
import {
  db,
  featureKey,
  type CachedFeature,
  type ConflictRecord,
  type DatasetMeta,
  type DatasetState,
  type DeploymentMeta,
  type FieldRelation,
  type PendingBlob,
  type QueuedOp,
  type FieldField
} from './db'
import { tx } from '../i18n'

interface PullResponse {
  title: string
  can_write: boolean
  fields: string[] | null
  cursor: number
  has_more: boolean
  changes: { id: string; version: number; deleted: boolean; feature: GeoJSON.Feature | null }[]
}

interface OpResult {
  id: string
  status: 'ok' | 'conflict' | 'denied' | 'error'
  version?: number
  message?: string
  server?: GeoJSON.Feature & { version?: number; deleted?: boolean }
}

export type SyncListener = (s: SyncState) => void
export interface SyncState {
  running: boolean
  pending: number
  lastSync: string | null
  error: string | null
}

const state: SyncState = {
  running: false,
  pending: 0,
  lastSync: localStorage.getItem('geohub_field_last_sync'),
  error: null
}
const listeners = new Set<SyncListener>()
const emit = () => listeners.forEach((l) => l({ ...state }))

export function subscribe(l: SyncListener): () => void {
  listeners.add(l)
  l({ ...state })
  return () => listeners.delete(l)
}

export async function refreshPending() {
  state.pending = (await db.count('queue')) + (await db.count('blobs'))
  emit()
}

// Rows change under an open map: it reloads the datasets whose revision moved.
const revisions = new Map<string, number>()
export const revisionOf = (assetId: string) => revisions.get(assetId) ?? 0
const touch = (assetId: string) => revisions.set(assetId, revisionOf(assetId) + 1)

/**
 * Downloads, removals and syncs run one after another: two of them on the same
 * dataset would overwrite each other's cursor or bring back deleted rows.
 */
let chain: Promise<unknown> = Promise.resolve()
export function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job)
  chain = run.catch(() => {})
  return run
}

const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : 0)
/** The server answers, but not for this person or item (any more). */
export const isGone = (e: unknown) => [403, 404].includes(statusOf(e))

/** Above this a dataset is not kept on the device (Map Studio reads no more either). */
export const MAX_OFFLINE_FEATURES = 50_000
export class TooLargeError extends Error {}

export const newId = () =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })

// ------------------------------------------------------------------ download / pull

async function applyChanges(assetId: string, changes: PullResponse['changes']) {
  const queued = new Set((await db.byIndex<QueuedOp>('queue', 'assetId', assetId)).map((q) => q.id))
  const puts: CachedFeature[] = []
  const dels: string[] = []
  for (const c of changes) {
    if (queued.has(c.id)) continue // local edit pending: push decides (conflict check)
    if (c.deleted || !c.feature) dels.push(featureKey(assetId, c.id))
    else
      puts.push({
        key: featureKey(assetId, c.id),
        assetId,
        id: c.id,
        version: c.version,
        feature: c.feature,
        dirty: false
      })
  }
  if (puts.length) await db.putMany('features', puts)
  if (dels.length) await db.delMany('features', dels)
  if (puts.length || dels.length) touch(assetId)
}

async function pull(assetId: string): Promise<DatasetMeta> {
  const meta = await db.get<DatasetMeta>('datasets', assetId)
  let cursor = meta?.cursor ?? 0
  let last: PullResponse
  do {
    last = await request<PullResponse>(`/api/assets/${assetId}/sync?since=${cursor}&limit=5000`)
    await applyChanges(assetId, last.changes)
    cursor = last.cursor
    if ((await db.countBy('features', 'assetId', assetId)) > MAX_OFFLINE_FEATURES)
      throw new TooLargeError()
    // Kept per page, so an interrupted download resumes here.
    if (meta && last.has_more) await db.put('datasets', { ...meta, cursor })
  } while (last.has_more)
  const updated: DatasetMeta = {
    ...(meta as DatasetMeta),
    id: assetId,
    title: last.title,
    canWrite: last.can_write,
    fields: last.fields,
    cursor,
    downloadedAt: new Date().toISOString()
  }
  await db.put('datasets', updated)
  return updated
}

/**
 * Bring a dataset up to date: its definition (schema), the rows changed since
 * the last time (all of them at first), then the related tables.
 */
export async function download(assetId: string): Promise<DatasetMeta> {
  const asset = await request<Record<string, any>>(`/api/assets/${assetId}`)
  const cfg = (asset.config ?? {}) as Record<string, any>
  const existing = await db.get<DatasetMeta>('datasets', assetId)
  if (Number(asset.feature_count ?? 0) > MAX_OFFLINE_FEATURES) throw new TooLargeError()
  await db.put('datasets', {
    id: assetId,
    title: asset.title,
    geometryType: String(cfg.geometry_type ?? 'Point'),
    schema: (Array.isArray(cfg.schema) ? cfg.schema : []) as FieldField[],
    // Kept until the pull answers, so losing the connection here changes nothing.
    fields: existing?.fields ?? null,
    canWrite: existing?.canWrite ?? false,
    cursor: existing?.cursor ?? 0,
    downloadedAt: new Date().toISOString(),
    extent: asset.extent ?? null,
    relations: existing?.relations,
    isTable: cfg.geometry_type === 'none',
    imported: !!cfg.import
  } satisfies DatasetMeta)
  const meta = await pull(assetId)
  return meta.isTable ? meta : ensureChildren(meta)
}

/** Download (or refresh the list of) the child tables a parent dataset is related to. */
async function ensureChildren(meta: DatasetMeta): Promise<DatasetMeta> {
  let rels: { id: string; name: string; role: string; child_key: string; other: { id: string } }[]
  try {
    rels = await request(`/api/assets/${meta.id}/relations`)
  } catch {
    return meta // offline or no access: keep what we have
  }
  const relations: FieldRelation[] = rels
    .filter((r) => r.role === 'parent')
    .map((r) => ({ id: r.id, name: r.name, childId: r.other.id, childKey: r.child_key }))
  for (const r of relations) {
    if (await db.get<DatasetMeta>('datasets', r.childId)) continue
    try {
      await download(r.childId)
    } catch (e) {
      // A child table the user cannot read (or that is too large) is simply not shown.
      if (!isGone(e) && !(e instanceof TooLargeError)) throw e
      if (e instanceof TooLargeError) await removeDownload(r.childId)
    }
  }
  const updated = { ...meta, relations }
  await db.put('datasets', updated)
  return updated
}

/** Edits or attachments of a dataset that have not reached the server. */
export async function hasUnsent(assetId: string): Promise<boolean> {
  if (await db.countBy('queue', 'assetId', assetId)) return true
  return (await db.all<PendingBlob>('blobs')).some((b) => b.assetId === assetId)
}

/** Delete a dataset from the device. Callers check `hasUnsent` first. */
export async function removeDownload(assetId: string) {
  const meta = await db.get<DatasetMeta>('datasets', assetId)
  const feats = await db.byIndex<CachedFeature>('features', 'assetId', assetId)
  await db.delMany(
    'features',
    feats.map((f) => f.key)
  )
  await db.del('datasets', assetId)
  touch(assetId)
  // Child tables go too, unless another downloaded parent uses them or they hold unsynced edits.
  const others = await db.all<DatasetMeta>('datasets')
  for (const r of meta?.relations ?? []) {
    const used = others.some((o) => o.relations?.some((x) => x.childId === r.childId))
    if (!used && !(await hasUnsent(r.childId))) await removeDownload(r.childId)
  }
}

// ------------------------------------------------------------------ local edits

export async function saveFeature(
  assetId: string,
  id: string | null,
  geometry: GeoJSON.Geometry | null,
  properties: Record<string, unknown>
): Promise<string> {
  const fid = id ?? newId()
  const existing = await db.get<CachedFeature>('features', featureKey(assetId, fid))
  const feature: GeoJSON.Feature = {
    type: 'Feature',
    id: fid,
    geometry: geometry ?? existing?.feature.geometry ?? null,
    properties: { ...(existing?.feature.properties ?? {}), ...properties }
  } as GeoJSON.Feature
  await db.put('features', {
    key: featureKey(assetId, fid),
    assetId,
    id: fid,
    version: existing?.version ?? null,
    feature,
    dirty: true
  } satisfies CachedFeature)
  touch(assetId)
  await enqueue({
    assetId,
    op: 'upsert',
    id: fid,
    base_version: existing?.version ?? null,
    geometry: feature.geometry,
    properties,
    at: new Date().toISOString()
  })
  return fid
}

export async function deleteFeature(assetId: string, id: string) {
  const existing = await db.get<CachedFeature>('features', featureKey(assetId, id))
  await db.del('features', featureKey(assetId, id))
  touch(assetId)
  await enqueue({
    assetId,
    op: 'delete',
    id,
    base_version: existing?.version ?? null,
    at: new Date().toISOString()
  })
}

export async function attach(assetId: string, featureId: string, file: Blob, filename: string) {
  await db.put('blobs', {
    id: newId(),
    assetId,
    featureId,
    filename,
    type: file.type || 'application/octet-stream',
    blob: file,
    at: new Date().toISOString()
  } satisfies PendingBlob)
  await refreshPending()
}

async function enqueue(op: QueuedOp) {
  // Collapse consecutive edits of the same feature so the server sees one op.
  const queued = (await db.byIndex<QueuedOp>('queue', 'assetId', op.assetId)).filter(
    (q) => q.id === op.id
  )
  for (const q of queued) {
    if (q.seq !== undefined) await db.del('queue', q.seq)
  }
  // A "waiting" or "held" card describes the replaced op; the next push re-evaluates the new one.
  await db.del('conflicts', `wait:${op.id}`)
  await db.del('conflicts', `held:${op.id}`)
  const first = queued[0]
  if (first && op.op === 'upsert' && first.op === 'upsert') {
    op = {
      ...op,
      base_version: first.base_version,
      properties: { ...first.properties, ...op.properties }
    }
  } else if (first) {
    op = { ...op, base_version: first.base_version }
  }
  // Created and deleted while offline → nothing to send.
  if (!(op.op === 'delete' && op.base_version === null)) await db.put('queue', op)
  await refreshPending()
}

// ------------------------------------------------------------------ push

/** Spatial datasets first, then tables, so a parent created offline reaches the server before its children. */
export function pushOrder(metas: DatasetMeta[], queuedIds: Set<string>): string[] {
  const ids = [...new Set([...metas.map((d) => d.id), ...queuedIds])]
  const table = (id: string) => metas.find((m) => m.id === id)?.isTable === true
  return [...ids.filter((id) => !table(id)), ...ids.filter(table)]
}

/**
 * The parent feature a child op waits for: its key points to a parent feature
 * that still has a queued op or an unresolved sync problem. Returns the parent
 * dataset title, or null when the op can be sent.
 */
export async function waitingParent(op: QueuedOp, metas: DatasetMeta[]): Promise<string | null> {
  if (op.op !== 'upsert') return null
  for (const parent of metas) {
    for (const r of parent.relations ?? []) {
      if (r.childId !== op.assetId) continue
      const key = op.properties[r.childKey]
      if (typeof key !== 'string' || !key) continue
      const queued = (await db.byIndex<QueuedOp>('queue', 'assetId', parent.id)).some(
        (q) => q.id === key
      )
      // A conflict means the parent exists on the server; denied/error means it may not.
      const problem = await db.get<ConflictRecord>('conflicts', featureKey(parent.id, key))
      if (queued || problem?.status === 'denied' || problem?.status === 'error') return parent.title
    }
  }
  return null
}

/** Is what this card describes still on the device, waiting to be sent? */
export const isQueued = (c: ConflictRecord) => /^(wait|held|blob):/.test(c.key)

/** Drop an edit or attachment that is still waiting to be sent (explicit user action only). */
export async function discardQueued(c: ConflictRecord) {
  if (c.key.startsWith('blob:')) {
    await db.del('blobs', c.key.slice('blob:'.length))
    await db.del('conflicts', c.key)
    return refreshPending()
  }
  let known = false // does the server have this feature?
  for (const q of await db.byIndex<QueuedOp>('queue', 'assetId', c.assetId))
    if (q.id === c.id && q.seq !== undefined) {
      known ||= q.base_version !== null
      await db.del('queue', q.seq)
    }
  for (const b of await db.byIndex<PendingBlob>('blobs', 'featureId', c.id))
    if (!known) await db.del('blobs', b.id)
  const meta = await db.get<DatasetMeta>('datasets', c.assetId)
  // The server copy comes back by reading the dataset again from the start.
  if (known && meta) await db.put('datasets', { ...meta, cursor: 0 })
  touch(c.assetId)
  await db.del('features', featureKey(c.assetId, c.id))
  await db.del('conflicts', c.key)
  await refreshPending()
}

async function push(assetId: string) {
  const metas = await db.all<DatasetMeta>('datasets')
  const ops: QueuedOp[] = []
  for (const op of await db.byIndex<QueuedOp>('queue', 'assetId', assetId)) {
    const parent = await waitingParent(op, metas)
    if (parent === null) {
      ops.push(op)
      continue
    }
    // Stays queued; shown in Issues until the parent syncs or the user discards it.
    await db.put('conflicts', {
      key: `wait:${op.id}`,
      assetId,
      id: op.id,
      status: 'waiting',
      message: `${tx('Menunggu', 'Waiting for')} ${parent}`,
      local: op.op === 'upsert' ? op.properties : undefined,
      at: new Date().toISOString()
    } satisfies ConflictRecord)
  }
  for (let i = 0; i < ops.length; i += 500) {
    const batch = ops.slice(i, i + 500)
    const body = {
      ops: batch.map((o) =>
        o.op === 'upsert'
          ? {
              op: 'upsert',
              id: o.id,
              base_version: o.base_version ?? undefined,
              geometry: o.geometry,
              properties: o.properties
            }
          : { op: 'delete', id: o.id, base_version: o.base_version ?? undefined }
      )
    }
    let results: OpResult[]
    try {
      results = (await send<{ results: OpResult[] }>('POST', `/api/assets/${assetId}/sync`, body))
        .results
    } catch (e) {
      if (![403, 404, 409].includes(statusOf(e))) throw e
      // The whole dataset is refused (share withdrawn, item deleted, now read-only).
      // The edits stay queued and are tried again on every sync until the officer discards them.
      for (const o of ops.slice(i))
        await db.put('conflicts', {
          key: `held:${o.id}`,
          assetId,
          id: o.id,
          status: 'denied',
          message: tx(
            'Server menolak dataset ini ({m}). Perubahan tetap disimpan dan dicoba lagi saat sinkron.',
            'The server refused this dataset ({m}). The change is kept and tried again on sync.',
            { m: (e as Error).message }
          ),
          local: o.op === 'upsert' ? o.properties : undefined,
          at: new Date().toISOString()
        } satisfies ConflictRecord)
      return
    }
    touch(assetId)
    for (let j = 0; j < results.length; j++) {
      const r = results[j]
      const op = batch[j]
      if (op.seq !== undefined) await db.del('queue', op.seq)
      await db.del('conflicts', `wait:${op.id}`)
      await db.del('conflicts', `held:${op.id}`)
      const key = featureKey(assetId, r.id)
      if (r.status === 'ok') {
        const cached = await db.get<CachedFeature>('features', key)
        // Edited again while this op was on its way: the newer op builds on the version just written.
        const newer = (await db.byIndex<QueuedOp>('queue', 'assetId', assetId)).find(
          (q) => q.id === r.id
        )
        if (newer && r.version !== undefined)
          await db.put('queue', { ...newer, base_version: r.version })
        if (cached)
          await db.put('features', {
            ...cached,
            version: r.version ?? cached.version,
            dirty: !!newer
          })
        await db.del('conflicts', key)
      } else {
        await db.put('conflicts', {
          key,
          assetId,
          id: r.id,
          status: r.status,
          message: r.message,
          local: op.op === 'upsert' ? op.properties : undefined,
          server: r.server,
          at: new Date().toISOString()
        } satisfies ConflictRecord)
        // Restore the authoritative server copy locally.
        if (r.server && !r.server.deleted) {
          await db.put('features', {
            key,
            assetId,
            id: r.id,
            version: r.server.version ?? null,
            feature: r.server,
            dirty: false
          } satisfies CachedFeature)
        } else if (r.status !== 'conflict') {
          await db.del('features', key)
        }
      }
    }
  }
}

/** Datasets some deployment uses, with their related tables. */
export async function usedDatasets(except?: string): Promise<Set<string>> {
  const used = new Set<string>()
  for (const d of await db.all<DeploymentMeta>('deployments'))
    if (d.id !== except) Object.keys(d.datasets).forEach((id) => used.add(id))
  for (const m of await db.all<DatasetMeta>('datasets'))
    if (used.has(m.id)) m.relations?.forEach((r) => used.add(r.childId))
  return used
}

async function uploadBlobs() {
  const blobs = await db.all<PendingBlob>('blobs')
  for (const b of blobs) {
    // Feature must be on the server first.
    const stillQueued = (await db.byIndex<QueuedOp>('queue', 'assetId', b.assetId)).some(
      (q) => q.id === b.featureId
    )
    if (stillQueued) continue
    try {
      const ticket = await send<{ id: string; upload_url: string }>(
        'POST',
        `/api/assets/${b.assetId}/features/${b.featureId}/attachments`,
        {
          filename: b.filename,
          content_type: b.type,
          size: b.blob.size
        }
      )
      await putWithProgress(ticket.upload_url, b.blob, b.type)
      await send('POST', `/api/attachments/${ticket.id}/complete`)
      await db.del('blobs', b.id)
      await db.del('conflicts', `blob:${b.id}`)
    } catch (e) {
      const status = (e as { status?: number }).status
      // Refused (forbidden/not found/too large): kept and tried again until the officer discards it.
      if (status && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        await db.put('conflicts', {
          key: `blob:${b.id}`,
          assetId: b.assetId,
          id: b.featureId,
          status: 'error',
          message: `${tx('Lampiran', 'Attachment')} ${b.filename}: ${(e as Error).message}`,
          at: new Date().toISOString()
        } satisfies ConflictRecord)
      }
    }
  }
}

/** Set what a dataset is worth in every deployment that uses it. */
export async function setDatasetState(assetId: string, value: DatasetState) {
  for (const d of await db.all<DeploymentMeta>('deployments'))
    if (d.datasets[assetId] && d.datasets[assetId] !== value)
      await db.put('deployments', { ...d, datasets: { ...d.datasets, [assetId]: value } })
}

/** Download or refresh a dataset and turn the outcome into a state. Other failures are thrown. */
export async function fetchDataset(assetId: string): Promise<DatasetState> {
  try {
    await download(assetId)
    return 'ready'
  } catch (e) {
    const outcome = isGone(e) ? 'no-access' : e instanceof TooLargeError ? 'too-large' : null
    if (!outcome) throw e
    if (!(await hasUnsent(assetId))) await removeDownload(assetId)
    return outcome
  }
}

async function syncDataset(id: string, queued: boolean, legacy: boolean) {
  if (queued) await push(id)
  const meta = await db.get<DatasetMeta>('datasets', id)
  if (!meta) return
  if (meta.released && !(await hasUnsent(id))) return removeDownload(id)
  // Data of the old version belongs to no deployment: its edits are sent, its rows stay as they are.
  if (legacy) return
  if (meta.isTable) {
    try {
      await download(id)
    } catch (e) {
      if (!isGone(e)) throw e
    }
    return
  }
  await setDatasetState(id, await fetchDataset(id))
}

/** Steps after the datasets (refreshing deployments), registered by `deployments.ts`. */
let afterDatasets: () => Promise<void> = async () => {}
export const onDatasetsSynced = (fn: () => Promise<void>) => (afterDatasets = fn)

export async function syncAll(): Promise<void> {
  if (state.running || !navigator.onLine) return
  state.running = true
  state.error = null
  emit()
  try {
    const problems: string[] = []
    await exclusive(async () => {
      const datasets = await db.all<DatasetMeta>('datasets')
      const queuedAssets = new Set((await db.all<QueuedOp>('queue')).map((q) => q.assetId))
      const used = await usedDatasets()
      for (const id of pushOrder(datasets, queuedAssets)) {
        try {
          await syncDataset(id, queuedAssets.has(id), !used.has(id))
        } catch (e) {
          // No connection, signed out or asked to slow down: the rest would fail as well.
          if ([0, 401, 429].includes(statusOf(e))) throw e
          problems.push(
            `${datasets.find((d) => d.id === id)?.title ?? id}: ${(e as Error).message}`
          )
        }
      }
      await uploadBlobs()
      await afterDatasets()
    })
    if (problems.length) state.error = problems.join('; ')
    state.lastSync = new Date().toISOString()
    localStorage.setItem('geohub_field_last_sync', state.lastSync)
  } catch (e) {
    state.error = (e as Error).message
  } finally {
    state.running = false
    await refreshPending()
  }
}

let started = false
/** Auto-sync when connectivity returns and every 2 minutes while online. */
export function startAutoSync() {
  if (started) return
  started = true
  window.addEventListener('online', () => void syncAll())
  setInterval(() => void syncAll(), 120_000)
  void refreshPending()
}
