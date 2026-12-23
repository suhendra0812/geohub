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

import {
  ApiError,
  getToken,
  isSessionEnded,
  refreshSession,
  request,
  send
} from '../services/api/http'
import { putWithProgress } from '../services/api/assets'
import {
  db,
  featureKey,
  type AtomicStores,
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
  /** The deployment being synced on its own; null when it is everything. */
  only: string | null
  pending: number
  lastSync: string | null
  error: string | null
}

const state: SyncState = {
  running: false,
  only: null,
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
export const isGone = (e: unknown) =>
  // Signed out, the API answers 404 for every private item.
  !!getToken() &&
  // A proxy or firewall in between has no error code of ours: that says nothing about the item.
  [403, 404].includes(statusOf(e)) &&
  (e as ApiError).code !== 'error'

/** Field can be open without a session (started offline): get one before asking for private items. */
export async function ensureSession(): Promise<void> {
  if (getToken() || (await refreshSession())) return
  throw new Error(
    isSessionEnded()
      ? tx('Sesi berakhir. Masuk lagi untuk sinkron.', 'Your session ended. Sign in again to sync.')
      : tx('Server tidak terjangkau.', 'The server cannot be reached.')
  )
}

/** Above this a dataset is not kept on the device (Map Studio reads no more either). */
export const MAX_OFFLINE_FEATURES = 50_000
export class TooLargeError extends Error {
  constructor() {
    super(tx('terlalu besar untuk offline', 'too large for offline'))
  }
}

export const newId = () =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })

// ------------------------------------------------------------------ download / pull

async function applyChanges(assetId: string, changes: PullResponse['changes']) {
  if (!changes.length) return
  await db.atomic(['features', 'queue'], async (s) => {
    const queued = new Set(
      (await s.byIndex<QueuedOp>('queue', 'assetId', assetId)).map((q) => q.id)
    )
    for (const c of changes) {
      if (queued.has(c.id)) continue // local edit pending: push decides (conflict check)
      const key = featureKey(assetId, c.id)
      if (c.deleted || !c.feature) s.del('features', key)
      else
        s.put('features', {
          key,
          assetId,
          id: c.id,
          version: c.version,
          feature: c.feature,
          dirty: false
        } satisfies CachedFeature)
    }
  })
  touch(assetId)
}

/** Drop rows the server no longer gives us (say, a narrower row policy), except our own edits. */
async function prune(assetId: string, seen: Set<string>) {
  await db.atomic(['features', 'queue'], async (s) => {
    const queued = new Set(
      (await s.byIndex<QueuedOp>('queue', 'assetId', assetId)).map((q) => q.id)
    )
    for (const f of await s.byIndex<CachedFeature>('features', 'assetId', assetId))
      if (!seen.has(f.id) && !queued.has(f.id)) s.del('features', f.key)
  })
  touch(assetId)
}

/** `fresh` reads every row again. The old copy stays usable until that is done. */
async function pull(assetId: string, fresh = false): Promise<DatasetMeta> {
  const meta = await db.get<DatasetMeta>('datasets', assetId)
  let cursor = fresh ? 0 : (meta?.cursor ?? 0)
  const seen = new Set<string>()
  let last: PullResponse
  do {
    last = await request<PullResponse>(`/api/assets/${assetId}/sync?since=${cursor}&limit=5000`)
    await applyChanges(assetId, last.changes)
    cursor = last.cursor
    if (fresh) for (const c of last.changes) if (!c.deleted) seen.add(c.id)
    const rows = fresh ? seen.size : await db.countBy('features', 'assetId', assetId)
    if (rows > MAX_OFFLINE_FEATURES) throw new TooLargeError()
    // Kept per page, so an interrupted download resumes here.
    if (meta && !fresh && last.has_more) await db.put('datasets', { ...meta, cursor })
  } while (last.has_more)
  if (fresh) await prune(assetId, seen)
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
 * the last time (all of them at first, or when `fresh`), then the related tables.
 */
export async function download(assetId: string, fresh = false): Promise<DatasetMeta> {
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
  const meta = await pull(assetId, fresh)
  return meta.isTable ? meta : ensureChildren(meta, fresh)
}

/** Download (or refresh the list of) the child tables a parent dataset is related to. */
async function ensureChildren(meta: DatasetMeta, fresh: boolean): Promise<DatasetMeta> {
  let rels: { id: string; name: string; role: string; child_key: string; other: { id: string } }[]
  try {
    rels = await request(`/api/assets/${meta.id}/relations`)
  } catch {
    return meta // offline or no access: keep what we have
  }
  const before = meta.relations ?? []
  const relations: FieldRelation[] = rels
    .filter((r) => r.role === 'parent')
    .map((r) => ({
      id: r.id,
      name: r.name,
      childId: r.other.id,
      childKey: r.child_key,
      tooLarge: !fresh && before.find((b) => b.childId === r.other.id)?.tooLarge
    }))
  for (const r of relations) {
    const child = await db.get<DatasetMeta>('datasets', r.childId)
    // Wanted again after an earlier removal.
    if (child?.released) await db.put('datasets', { ...child, released: undefined })
    if ((child && !fresh) || r.tooLarge) continue
    try {
      await download(r.childId, fresh)
    } catch (e) {
      // A child table the user cannot read (or that is too large) is simply not shown.
      if (!isGone(e) && !(e instanceof TooLargeError)) throw e
      if (e instanceof TooLargeError) {
        r.tooLarge = true
        if (!(await hasUnsent(r.childId))) await removeDownload(r.childId)
      }
    }
  }
  const updated = { ...meta, relations }
  await db.put('datasets', updated)
  // Tables that left the list (access withdrawn, relation deleted) have no other way off the device.
  for (const b of before)
    if (!relations.some((r) => r.childId === b.childId)) await dropChild(b.childId)
  return updated
}

/** Delete a related table no parent uses any more; with unsent records, after they are sent. */
async function dropChild(id: string) {
  const metas = await db.all<DatasetMeta>('datasets')
  const child = metas.find((m) => m.id === id)
  if (!child || metas.some((m) => m.relations?.some((r) => r.childId === id))) return
  if (await hasUnsent(id)) await db.put('datasets', { ...child, released: true })
  else await removeDownload(id)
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

const canonical = (v: unknown): unknown =>
  typeof v === 'number'
    ? Number(v.toFixed(7)) // the server returns coordinates with 7 decimals
    : Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([, x]) => x !== null && x !== undefined)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, x]) => [k, canonical(x)])
          )
        : v
const sameContent = (a: GeoJSON.Feature, b: GeoJSON.Feature) =>
  JSON.stringify(canonical([a.geometry, a.properties])) ===
  JSON.stringify(canonical([b.geometry, b.properties]))

/**
 * The version an edit is based on: the one the officer was looking at. When a
 * sync brought someone else's change while the form was open, the old version
 * is sent, so the server reports a conflict instead of overwriting that change.
 */
function baseVersion(now: CachedFeature | undefined, seen: CachedFeature | undefined) {
  if (!seen) return now?.version ?? null
  if (!now || now.version === seen.version) return seen.version
  // Only our own edit was sent in the meantime: nothing of anyone else is at stake.
  if (sameContent(now.feature, seen.feature)) return now.version
  return seen.version ?? 0 // 0 is never a stored version, so it always conflicts
}

const EDIT_STORES = ['features', 'queue', 'conflicts']

/** Queue an op, merged with the one already queued for the feature: the server sees one. */
async function enqueue(s: AtomicStores, op: QueuedOp) {
  const queued = (await s.byIndex<QueuedOp>('queue', 'assetId', op.assetId)).filter(
    (q) => q.id === op.id
  )
  for (const q of queued) if (q.seq !== undefined) s.del('queue', q.seq)
  // A "waiting" or "held" card describes the replaced op; the next push re-evaluates the new one.
  s.del('conflicts', `wait:${op.id}`)
  s.del('conflicts', `held:${op.id}`)
  const first = queued[0]
  if (first && op.op === 'upsert' && first.op === 'upsert')
    op = {
      ...op,
      geometry: op.geometry ?? first.geometry,
      properties: { ...first.properties, ...op.properties }
    }
  // A deletion is sent even for a feature the server may not have: it may have
  // arrived without the device hearing back.
  s.put('queue', first ? { ...op, base_version: first.base_version } : op)
}

/**
 * Save a new feature, or the changed `properties` of an existing one.
 * `seen` is the row the officer started from.
 */
export async function saveFeature(
  assetId: string,
  id: string | null,
  geometry: GeoJSON.Geometry | null,
  properties: Record<string, unknown>,
  seen?: CachedFeature
): Promise<string> {
  const fid = id ?? newId()
  const key = featureKey(assetId, fid)
  await db.atomic(EDIT_STORES, async (s) => {
    const now = await s.get<CachedFeature>('features', key)
    const from = (now ?? seen)?.feature
    const base = baseVersion(now, seen)
    const feature = {
      type: 'Feature',
      id: fid,
      geometry: geometry ?? from?.geometry ?? null,
      properties: { ...(from?.properties ?? {}), ...properties }
    } as GeoJSON.Feature
    s.put('features', {
      key,
      assetId,
      id: fid,
      version: now?.version ?? base,
      feature,
      dirty: true
    } satisfies CachedFeature)
    await enqueue(s, {
      assetId,
      op: 'upsert',
      id: fid,
      base_version: base,
      // The server keeps what is not sent; a feature it does not know yet goes complete.
      geometry: base === null ? feature.geometry : geometry,
      properties: base === null ? (feature.properties ?? {}) : properties,
      at: new Date().toISOString()
    })
  })
  touch(assetId)
  await refreshPending()
  return fid
}

export async function deleteFeature(assetId: string, id: string, seen?: CachedFeature) {
  const key = featureKey(assetId, id)
  await db.atomic([...EDIT_STORES, 'blobs'], async (s) => {
    const now = await s.get<CachedFeature>('features', key)
    s.del('features', key)
    // Its attachments have nothing left to belong to.
    for (const b of await s.byIndex<PendingBlob>('blobs', 'featureId', id)) {
      s.del('blobs', b.id)
      s.del('conflicts', `blob:${b.id}`)
    }
    await enqueue(s, {
      assetId,
      op: 'delete',
      id,
      base_version: baseVersion(now, seen),
      was: (now ?? seen)?.feature.properties,
      at: new Date().toISOString()
    })
  })
  touch(assetId)
  await refreshPending()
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
export function discardQueued(c: ConflictRecord): Promise<void> {
  // Not during a sync: it may be sending this very edit, or be about to store its cursor.
  return exclusive(async () => {
    const stores = ['features', 'queue', 'conflicts', 'blobs', 'datasets']
    await db.atomic(stores, async (s) => {
      // Sent or replaced while the officer was deciding.
      if (!(await s.get('conflicts', c.key))) return
      s.del('conflicts', c.key)
      if (c.key.startsWith('blob:')) return s.del('blobs', c.key.slice('blob:'.length))
      let known = false // does the server have this feature?
      for (const q of await s.byIndex<QueuedOp>('queue', 'assetId', c.assetId))
        if (q.id === c.id && q.seq !== undefined) {
          known ||= q.base_version !== null
          s.del('queue', q.seq)
        }
      if (!known)
        for (const b of await s.byIndex<PendingBlob>('blobs', 'featureId', c.id))
          s.del('blobs', b.id)
      // The server copy comes back by reading the dataset again from the start.
      const meta = await s.get<DatasetMeta>('datasets', c.assetId)
      if (known && meta) s.put('datasets', { ...meta, cursor: 0 })
      s.del('features', featureKey(c.assetId, c.id))
    })
    touch(c.assetId)
    await refreshPending()
  })
}

/** The server's answer to one op. */
async function applyResult(assetId: string, op: QueuedOp, r: OpResult) {
  const key = featureKey(assetId, op.id)
  const card = {
    assetId,
    id: op.id,
    local: op.op === 'upsert' ? op.properties : undefined,
    reshaped: op.op === 'upsert' && op.base_version !== null && !!op.geometry,
    at: new Date().toISOString()
  }
  await db.atomic(EDIT_STORES, async (s) => {
    // Edited again while this op was on its way: that op replaced it in the queue.
    const newer = (await s.byIndex<QueuedOp>('queue', 'assetId', assetId)).find(
      (q) => q.id === op.id && q.seq !== op.seq
    )
    if (r.status === 'ok') {
      if (op.seq !== undefined) s.del('queue', op.seq)
      s.del('conflicts', `wait:${op.id}`)
      s.del('conflicts', `held:${op.id}`)
      s.del('conflicts', key)
      // The newer op builds on the version just written.
      if (newer && r.version !== undefined) s.put('queue', { ...newer, base_version: r.version })
      const cached = await s.get<CachedFeature>('features', key)
      if (cached)
        s.put('features', { ...cached, version: r.version ?? cached.version, dirty: !!newer })
      return
    }
    if (newer) return // it meets the same answer on the next push
    if (r.status !== 'conflict') {
      // Refused, or a fault on the server: stays queued and is tried again on
      // every sync until the officer discards it.
      s.put('conflicts', {
        ...card,
        key: `held:${op.id}`,
        status: r.status,
        message: tx(
          '{m} Perubahan tetap disimpan dan dicoba lagi saat sinkron.',
          '{m} The change is kept and tried again on sync.',
          {
            m:
              r.status === 'denied'
                ? tx('Di luar baris yang boleh Anda ubah.', 'Outside the rows you may edit.')
                : `${r.message ?? tx('Galat server', 'Server error')}.`
          }
        )
      } satisfies ConflictRecord)
      return
    }
    if (op.seq !== undefined) s.del('queue', op.seq)
    s.del('conflicts', `wait:${op.id}`)
    s.del('conflicts', `held:${op.id}`)
    s.put('conflicts', {
      ...card,
      key,
      status: 'conflict',
      message: r.message,
      server: r.server
    } satisfies ConflictRecord)
    // The server version wins locally too.
    if (r.server && !r.server.deleted)
      s.put('features', {
        key,
        assetId,
        id: op.id,
        version: r.server.version ?? r.version ?? null,
        feature: r.server,
        dirty: false
      } satisfies CachedFeature)
    else s.del('features', key)
  })
  touch(assetId)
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
      // Signed out, the API answers 404 for every private item: that is no refusal.
      if (!getToken() || ![403, 404, 409].includes(statusOf(e))) throw e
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
    for (let j = 0; j < results.length; j++) await applyResult(assetId, batch[j], results[j])
  }
}

/** The datasets of a deployment, with their related tables. */
export function datasetsOf(d: DeploymentMeta, metas: DatasetMeta[]): Set<string> {
  const ids = new Set(Object.keys(d.datasets))
  for (const m of metas) if (m.id in d.datasets) m.relations?.forEach((r) => ids.add(r.childId))
  return ids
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

async function uploadBlobs(scope: Set<string> | null) {
  const blobs = await db.all<PendingBlob>('blobs')
  for (const b of blobs) {
    if (scope && !scope.has(b.assetId)) continue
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
export async function fetchDataset(assetId: string, fresh = false): Promise<DatasetState> {
  try {
    await download(assetId, fresh)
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
      if (e instanceof TooLargeError && !(await hasUnsent(id))) await removeDownload(id)
      else if (!isGone(e)) throw e
    }
    return
  }
  await setDatasetState(id, await fetchDataset(id))
}

/** Steps after the datasets (refreshing deployments), registered by `deployments.ts`. */
let afterDatasets: (only?: string) => Promise<void> = async () => {}
export const onDatasetsSynced = (fn: (only?: string) => Promise<void>) => (afterDatasets = fn)

/** Sync everything, or `only` one deployment. Resolves to whether all of it went through. */
export async function syncAll(only?: string): Promise<boolean> {
  if (state.running || !navigator.onLine) return false
  state.running = true
  state.only = only ?? null
  state.error = null
  emit()
  try {
    const problems: string[] = []
    await exclusive(async () => {
      await ensureSession()
      const datasets = await db.all<DatasetMeta>('datasets')
      const queuedAssets = new Set((await db.all<QueuedOp>('queue')).map((q) => q.assetId))
      const used = await usedDatasets()
      const deployment = only ? await db.get<DeploymentMeta>('deployments', only) : undefined
      if (only && !deployment) return // removed in the meantime
      const scope = deployment ? datasetsOf(deployment, datasets) : null
      for (const id of pushOrder(datasets, queuedAssets)) {
        if (scope && !scope.has(id)) continue
        try {
          await syncDataset(id, queuedAssets.has(id), !used.has(id))
        } catch (e) {
          // The session ended on the way: say that, not "not found".
          if (!getToken()) await ensureSession()
          // No connection, signed out or asked to slow down: the rest would fail as well.
          if ([0, 401, 429].includes(statusOf(e))) throw e
          problems.push(
            `${datasets.find((d) => d.id === id)?.title ?? id}: ${(e as Error).message}`
          )
        }
      }
      await uploadBlobs(scope)
      await afterDatasets(only)
    })
    if (problems.length) state.error = problems.join('; ')
    if (!only) {
      state.lastSync = new Date().toISOString()
      localStorage.setItem('geohub_field_last_sync', state.lastSync)
    }
  } catch (e) {
    state.error = (e as Error).message
  } finally {
    state.running = false
    state.only = null
    await refreshPending()
  }
  return !state.error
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
