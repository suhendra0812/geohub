// Offline-first sync engine for the field app.
//
// * Edits are written to IndexedDB immediately and appended to a queue.
// * `syncAll()` pushes queued ops per dataset (server applies each op
//   independently), then pulls changes since the stored cursor.
// * Conflicts (someone else edited the same feature) keep the server copy and
//   are listed for the user; nothing is silently overwritten.
// * Photos/audio are uploaded after their feature exists on the server,
//   straight to object storage via presigned URLs.

import { request, send } from '../services/api/http';
import { putWithProgress } from '../services/api/assets';
import { db, featureKey, type CachedFeature, type ConflictRecord, type DatasetMeta, type PendingBlob, type QueuedOp, type FieldField } from './db';

interface PullResponse {
  title: string;
  can_write: boolean;
  fields: string[] | null;
  cursor: number;
  has_more: boolean;
  changes: { id: string; version: number; deleted: boolean; feature: GeoJSON.Feature | null }[];
}

interface OpResult {
  id: string;
  status: 'ok' | 'conflict' | 'denied' | 'error';
  version?: number;
  message?: string;
  server?: GeoJSON.Feature & { version?: number; deleted?: boolean };
}

export type SyncListener = (s: SyncState) => void;
export interface SyncState {
  running: boolean;
  pending: number;
  lastSync: string | null;
  error: string | null;
}

const state: SyncState = { running: false, pending: 0, lastSync: localStorage.getItem('geohub_field_last_sync'), error: null };
const listeners = new Set<SyncListener>();
const emit = () => listeners.forEach((l) => l({ ...state }));

export function subscribe(l: SyncListener): () => void {
  listeners.add(l);
  l({ ...state });
  return () => listeners.delete(l);
}

export async function refreshPending() {
  state.pending = (await db.count('queue')) + (await db.count('blobs'));
  emit();
}

export const newId = () =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

// ------------------------------------------------------------------ download / pull

async function applyChanges(assetId: string, changes: PullResponse['changes']) {
  const queued = new Set((await db.byIndex<QueuedOp>('queue', 'assetId', assetId)).map((q) => q.id));
  const puts: CachedFeature[] = [];
  const dels: string[] = [];
  for (const c of changes) {
    if (queued.has(c.id)) continue; // local edit pending: push decides (conflict check)
    if (c.deleted || !c.feature) dels.push(featureKey(assetId, c.id));
    else puts.push({ key: featureKey(assetId, c.id), assetId, id: c.id, version: c.version, feature: c.feature, dirty: false });
  }
  if (puts.length) await db.putMany('features', puts);
  if (dels.length) await db.delMany('features', dels);
}

export async function pull(assetId: string): Promise<DatasetMeta> {
  const meta = await db.get<DatasetMeta>('datasets', assetId);
  let cursor = meta?.cursor ?? 0;
  let last: PullResponse;
  do {
    last = await request<PullResponse>(`/api/assets/${assetId}/sync?since=${cursor}&limit=5000`);
    await applyChanges(assetId, last.changes);
    cursor = last.cursor;
  } while (last.has_more);
  const updated: DatasetMeta = {
    ...(meta as DatasetMeta),
    id: assetId,
    title: last.title,
    canWrite: last.can_write,
    fields: last.fields,
    cursor,
    downloadedAt: new Date().toISOString(),
  };
  await db.put('datasets', updated);
  return updated;
}

/** First download: fetch the asset definition (schema) and all rows. */
export async function download(assetId: string): Promise<DatasetMeta> {
  const asset = await request<Record<string, any>>(`/api/assets/${assetId}`);
  const cfg = (asset.config ?? {}) as Record<string, any>;
  const existing = await db.get<DatasetMeta>('datasets', assetId);
  await db.put('datasets', {
    id: assetId,
    title: asset.title,
    geometryType: String(cfg.geometry_type ?? 'Point'),
    schema: (Array.isArray(cfg.schema) ? cfg.schema : []) as FieldField[],
    fields: null,
    canWrite: false,
    cursor: existing?.cursor ?? 0,
    downloadedAt: new Date().toISOString(),
    extent: asset.extent ?? null,
  } satisfies DatasetMeta);
  return pull(assetId);
}

export async function removeDownload(assetId: string) {
  const feats = await db.byIndex<CachedFeature>('features', 'assetId', assetId);
  await db.delMany('features', feats.map((f) => f.key));
  await db.del('datasets', assetId);
}

// ------------------------------------------------------------------ local edits

export async function saveFeature(assetId: string, id: string | null, geometry: GeoJSON.Geometry | null, properties: Record<string, unknown>): Promise<string> {
  const fid = id ?? newId();
  const existing = await db.get<CachedFeature>('features', featureKey(assetId, fid));
  const feature: GeoJSON.Feature = { type: 'Feature', id: fid, geometry: geometry ?? existing?.feature.geometry ?? null, properties: { ...(existing?.feature.properties ?? {}), ...properties } } as GeoJSON.Feature;
  await db.put('features', { key: featureKey(assetId, fid), assetId, id: fid, version: existing?.version ?? null, feature, dirty: true } satisfies CachedFeature);
  await enqueue({ assetId, op: 'upsert', id: fid, base_version: existing?.version ?? null, geometry: feature.geometry, properties, at: new Date().toISOString() });
  return fid;
}

export async function deleteFeature(assetId: string, id: string) {
  const existing = await db.get<CachedFeature>('features', featureKey(assetId, id));
  await db.del('features', featureKey(assetId, id));
  await enqueue({ assetId, op: 'delete', id, base_version: existing?.version ?? null, at: new Date().toISOString() });
}

export async function attach(assetId: string, featureId: string, file: Blob, filename: string) {
  await db.put('blobs', { id: newId(), assetId, featureId, filename, type: file.type || 'application/octet-stream', blob: file, at: new Date().toISOString() } satisfies PendingBlob);
  await refreshPending();
}

async function enqueue(op: QueuedOp) {
  // Collapse consecutive edits of the same feature so the server sees one op.
  const queued = (await db.byIndex<QueuedOp>('queue', 'assetId', op.assetId)).filter((q) => q.id === op.id);
  for (const q of queued) {
    if (q.seq !== undefined) await db.del('queue', q.seq);
  }
  const first = queued[0];
  if (first && op.op === 'upsert' && first.op === 'upsert') {
    op = { ...op, base_version: first.base_version, properties: { ...first.properties, ...op.properties } };
  } else if (first) {
    op = { ...op, base_version: first.base_version };
  }
  // Created and deleted while offline → nothing to send.
  if (!(op.op === 'delete' && op.base_version === null)) await db.put('queue', op);
  await refreshPending();
}

// ------------------------------------------------------------------ push

async function push(assetId: string) {
  const ops = await db.byIndex<QueuedOp>('queue', 'assetId', assetId);
  for (let i = 0; i < ops.length; i += 500) {
    const batch = ops.slice(i, i + 500);
    const body = {
      ops: batch.map((o) =>
        o.op === 'upsert'
          ? { op: 'upsert', id: o.id, base_version: o.base_version ?? undefined, geometry: o.geometry, properties: o.properties }
          : { op: 'delete', id: o.id, base_version: o.base_version ?? undefined },
      ),
    };
    const { results } = await send<{ results: OpResult[] }>('POST', `/api/assets/${assetId}/sync`, body);
    for (let j = 0; j < results.length; j++) {
      const r = results[j];
      const op = batch[j];
      if (op.seq !== undefined) await db.del('queue', op.seq);
      const key = featureKey(assetId, r.id);
      if (r.status === 'ok') {
        const cached = await db.get<CachedFeature>('features', key);
        if (cached) await db.put('features', { ...cached, version: r.version ?? cached.version, dirty: false });
        await db.del('conflicts', key);
      } else {
        await db.put('conflicts', {
          key,
          assetId,
          id: r.id,
          status: r.status,
          message: r.message,
          local: op.op === 'upsert' ? op.properties : undefined,
          server: r.server,
          at: new Date().toISOString(),
        } satisfies ConflictRecord);
        // Restore the authoritative server copy locally.
        if (r.server && !r.server.deleted) {
          await db.put('features', { key, assetId, id: r.id, version: r.server.version ?? null, feature: r.server, dirty: false } satisfies CachedFeature);
        } else if (r.status !== 'conflict') {
          await db.del('features', key);
        }
      }
    }
  }
}

async function uploadBlobs() {
  const blobs = await db.all<PendingBlob>('blobs');
  for (const b of blobs) {
    // Feature must be on the server first.
    const stillQueued = (await db.byIndex<QueuedOp>('queue', 'assetId', b.assetId)).some((q) => q.id === b.featureId);
    if (stillQueued) continue;
    try {
      const ticket = await send<{ id: string; upload_url: string }>('POST', `/api/assets/${b.assetId}/features/${b.featureId}/attachments`, {
        filename: b.filename,
        content_type: b.type,
        size: b.blob.size,
      });
      await putWithProgress(ticket.upload_url, b.blob, b.type);
      await send('POST', `/api/attachments/${ticket.id}/complete`);
      await db.del('blobs', b.id);
    } catch (e) {
      const status = (e as { status?: number }).status;
      // Permanent failures (forbidden/not found/too large) are dropped with a record.
      if (status && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        await db.del('blobs', b.id);
        await db.put('conflicts', { key: `blob:${b.id}`, assetId: b.assetId, id: b.featureId, status: 'error', message: `Lampiran ${b.filename}: ${(e as Error).message}`, at: new Date().toISOString() } satisfies ConflictRecord);
      }
    }
  }
}

export async function syncAll(): Promise<void> {
  if (state.running || !navigator.onLine) return;
  state.running = true;
  state.error = null;
  emit();
  try {
    const datasets = await db.all<DatasetMeta>('datasets');
    const queuedAssets = new Set((await db.all<QueuedOp>('queue')).map((q) => q.assetId));
    for (const id of new Set([...datasets.map((d) => d.id), ...queuedAssets])) {
      if (queuedAssets.has(id)) await push(id);
      if (datasets.some((d) => d.id === id)) await pull(id);
    }
    await uploadBlobs();
    state.lastSync = new Date().toISOString();
    localStorage.setItem('geohub_field_last_sync', state.lastSync);
  } catch (e) {
    state.error = (e as Error).message;
  } finally {
    state.running = false;
    await refreshPending();
  }
}

let started = false;
/** Auto-sync when connectivity returns and every 2 minutes while online. */
export function startAutoSync() {
  if (started) return;
  started = true;
  window.addEventListener('online', () => void syncAll());
  setInterval(() => void syncAll(), 120_000);
  void refreshPending();
}
