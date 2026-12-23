// What is still on this device only: queued edits and attachments, described for people.
import {
  db,
  featureKey,
  type CachedFeature,
  type ConflictRecord,
  type DatasetMeta,
  type PendingBlob,
  type QueuedOp
} from './db'

export interface UnsentItem {
  key: string
  assetId: string
  featureId: string
  kind: 'new' | 'changed' | 'deleted' | 'file'
  /** Dataset title. */
  dataset: string
  /** First filled-in attribute of the feature, or a short id. */
  name: string
  /** `changed`: the fields that were edited. */
  fields: string[]
  /** `changed`: the geometry was edited too. */
  reshaped: boolean
  filename?: string
  /** The feature can be shown on a map. */
  onMap: boolean
  /** The server refused it, or it waits for its parent. */
  issue?: ConflictRecord
  at: string
}

/** Everything waiting to be sent, newest first. */
export async function listUnsent(): Promise<UnsentItem[]> {
  const metas = new Map((await db.all<DatasetMeta>('datasets')).map((m) => [m.id, m]))
  const issues = new Map((await db.all<ConflictRecord>('conflicts')).map((c) => [c.key, c]))

  const describe = async (assetId: string, id: string, was?: Record<string, unknown> | null) => {
    const meta = metas.get(assetId)
    const cached = await db.get<CachedFeature>('features', featureKey(assetId, id))
    const props = cached?.feature.properties ?? was ?? {}
    const named = meta?.schema.find(
      (f) => !f.relation && !f.name.startsWith('_') && (props[f.name] ?? '') !== ''
    )
    return {
      assetId,
      featureId: id,
      dataset: meta?.title ?? assetId.slice(0, 8),
      name: named ? String(props[named.name]) : `#${id.slice(0, 8)}`,
      onMap: !!cached?.feature.geometry
    }
  }

  const items: UnsentItem[] = []
  for (const op of await db.all<QueuedOp>('queue')) {
    const schema = metas.get(op.assetId)?.schema ?? []
    const changed = op.op === 'upsert' && op.base_version !== null
    items.push({
      ...(await describe(op.assetId, op.id, op.op === 'delete' ? op.was : null)),
      key: `op:${op.seq}`,
      kind: op.op === 'delete' ? 'deleted' : changed ? 'changed' : 'new',
      fields: changed
        ? Object.keys(op.properties)
            .filter((k) => !k.startsWith('_'))
            .map((k) => schema.find((f) => f.name === k)?.alias || k)
        : [],
      reshaped: changed && !!op.geometry,
      issue: issues.get(`held:${op.id}`) ?? issues.get(`wait:${op.id}`),
      at: op.at
    })
  }
  for (const b of await db.all<PendingBlob>('blobs'))
    items.push({
      ...(await describe(b.assetId, b.featureId)),
      key: `file:${b.id}`,
      kind: 'file',
      fields: [],
      reshaped: false,
      filename: b.filename,
      issue: issues.get(`blob:${b.id}`),
      at: b.at
    })
  return items.sort((a, b) => b.at.localeCompare(a.at))
}
