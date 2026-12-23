import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearToken, refreshSession } from '../services/api/http'
import { FieldServer, point } from '../test/fieldServer'
import {
  db,
  featureKey,
  type CachedFeature,
  type ConflictRecord,
  type DatasetMeta,
  type DeploymentMeta,
  type PendingBlob,
  type QueuedOp
} from './db'
import { chooseFavorite, downloadDeployment, isFavorite, removeDeployment } from './deployments'
import { attach, deleteFeature, discardQueued, saveFeature, subscribe, syncAll } from './sync'
import { listUnsent } from './unsent'

vi.mock('../services/api/assets', async (original) => ({
  ...(await original<typeof import('../services/api/assets')>()),
  putWithProgress: async () => {}
}))

let server: FieldServer
const online = (on: boolean) => Object.assign(navigator, { onLine: on })
const row = (dataset: string, id: string) =>
  db.get<CachedFeature>('features', featureKey(dataset, id))
const propsOf = async (dataset: string, id: string) => (await row(dataset, id))?.feature.properties
const queue = () => db.all<QueuedOp>('queue')
const cards = () => db.all<ConflictRecord>('conflicts')
const lastError = () => {
  let error: string | null = null
  subscribe((s) => (error = s.error))()
  return error
}
/** Changes one attribute, starting from the row as it is on the device. */
const edit = async (dataset: string, id: string, props: Record<string, unknown>) =>
  saveFeature(dataset, id, null, props, await row(dataset, id))

beforeEach(async () => {
  for (const store of ['deployments', 'datasets', 'features', 'queue', 'blobs', 'conflicts']) {
    const key = { features: 'key', conflicts: 'key', queue: 'seq' }[store] ?? 'id'
    await db.delMany(
      store,
      (await db.all<Record<string, IDBValidKey>>(store)).map((x) => x[key])
    )
  }
  localStorage.clear()
  clearToken()
  // The answer to a session refresh is shared until the next task: not with the next test.
  await new Promise((resolve) => setTimeout(resolve))
  online(true)
  server = new FieldServer()
  vi.stubGlobal('fetch', server.fetch)
  server.dataset('hidran')
  server.write('hidran', 'h1', { nama: 'H1', kondisi: 'Baik' }, point(107, -6))
  server.write('hidran', 'h2', { nama: 'H2', kondisi: 'Baik' }, point(107.1, -6))
  server.deploy('A', ['hidran'])
  await downloadDeployment('A')
  server.log = []
})

describe('sending edits', () => {
  it('sends a new feature complete and gives it the server version', async () => {
    const id = await saveFeature('hidran', null, point(107.2, -6), { nama: 'H3' })
    expect((await row('hidran', id))?.version).toBeNull()
    expect(await syncAll()).toBe(true)
    expect(server.props('hidran', id)).toEqual({ nama: 'H3' })
    expect(await row('hidran', id)).toMatchObject({ version: 1, dirty: false })
    expect(await queue()).toEqual([])
  })

  it('merges edits of one feature into one op based on the version first seen', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    await edit('hidran', 'h1', { nama: 'H1b' })
    expect(await queue()).toMatchObject([
      { id: 'h1', base_version: 1, properties: { kondisi: 'Rusak', nama: 'H1b' } }
    ])
    await syncAll()
    expect(server.props('hidran', 'h1')).toEqual({ nama: 'H1b', kondisi: 'Rusak' })
  })

  it('sends only the changed attributes', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    expect((await queue())[0]).toMatchObject({ properties: { kondisi: 'Rusak' }, geometry: null })
  })

  it('sends a deletion', async () => {
    await deleteFeature('hidran', 'h1', await row('hidran', 'h1'))
    await syncAll()
    expect(server.props('hidran', 'h1')).toBeUndefined()
    expect(await row('hidran', 'h1')).toBeUndefined()
  })

  it('keeps every edit when the connection is lost while sending', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    server.before = (method) => {
      if (method === 'POST') throw new TypeError('network')
    }
    expect(await syncAll()).toBe(false)
    expect(lastError()).toBe('network')
    expect(await queue()).toHaveLength(1)
    expect(await propsOf('hidran', 'h1')).toMatchObject({ kondisi: 'Rusak' })
    server.before = () => {}
    expect(await syncAll()).toBe(true)
    expect(server.props('hidran', 'h1')).toMatchObject({ kondisi: 'Rusak' })
  })

  it('keeps an edit made while the one before it is being sent', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    let once = true
    server.before = async (method, path) => {
      if (method !== 'POST' || !path.endsWith('/sync') || !once) return
      once = false
      await edit('hidran', 'h1', { nama: 'H1b' })
    }
    await syncAll()
    expect(await queue()).toMatchObject([{ id: 'h1', base_version: 2 }])
    expect(await row('hidran', 'h1')).toMatchObject({ dirty: true })
    await syncAll()
    expect(server.props('hidran', 'h1')).toEqual({ nama: 'H1b', kondisi: 'Rusak' })
    expect(await cards()).toEqual([])
  })
})

describe('changes made by someone else', () => {
  it('reports a conflict and shows the server copy', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    server.write('hidran', 'h1', { kondisi: 'Hilang' })
    await syncAll()
    expect(server.props('hidran', 'h1')).toMatchObject({ kondisi: 'Hilang' })
    expect(await propsOf('hidran', 'h1')).toMatchObject({ kondisi: 'Hilang' })
    expect(await cards()).toMatchObject([
      { id: 'h1', status: 'conflict', local: { kondisi: 'Rusak' } }
    ])
  })

  it('does not overwrite a change that arrived while the form was open', async () => {
    const seen = await row('hidran', 'h1')
    server.write('hidran', 'h1', { kondisi: 'Hilang' })
    await syncAll()
    await saveFeature('hidran', 'h1', null, { kondisi: 'Rusak' }, seen)
    await syncAll()
    expect(server.props('hidran', 'h1')).toMatchObject({ kondisi: 'Hilang' })
    expect(await cards()).toMatchObject([{ status: 'conflict' }])
  })

  it('brings in new, changed and deleted rows', async () => {
    server.write('hidran', 'h3', { nama: 'H3' }, point(107, -6))
    server.write('hidran', 'h1', { nama: 'H1x' })
    server.remove('hidran', 'h2')
    await syncAll()
    expect(await propsOf('hidran', 'h3')).toEqual({ nama: 'H3' })
    expect(await propsOf('hidran', 'h1')).toMatchObject({ nama: 'H1x' })
    expect(await row('hidran', 'h2')).toBeUndefined()
  })
})

describe('refused edits', () => {
  it('keeps a refused row and sends it when it is allowed', async () => {
    server.datasets.get('hidran')!.denied.add('h1')
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    await syncAll()
    expect(await queue()).toHaveLength(1)
    expect(await cards()).toMatchObject([{ key: 'held:h1', status: 'denied' }])
    server.datasets.get('hidran')!.denied.clear()
    await syncAll()
    expect(server.props('hidran', 'h1')).toMatchObject({ kondisi: 'Rusak' })
    expect(await cards()).toEqual([])
  })

  it('still syncs the other datasets, and keeps the edits of the refused one', async () => {
    server.dataset('katup')
    server.write('katup', 'k1', { nama: 'K1' }, point(107, -6))
    server.deploy('B', ['katup'])
    await downloadDeployment('B')
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    await edit('katup', 'k1', { kondisi: 'Rusak' })
    server.gone.add('hidran')
    await syncAll()
    expect(server.props('katup', 'k1')).toMatchObject({ kondisi: 'Rusak' })
    expect(await queue()).toMatchObject([{ assetId: 'hidran', id: 'h1' }])
    expect(await propsOf('hidran', 'h1')).toMatchObject({ kondisi: 'Rusak' })
  })

  it('puts the server copy back when a waiting edit is discarded', async () => {
    server.datasets.get('hidran')!.denied.add('h1')
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    await syncAll()
    await discardQueued((await cards())[0])
    expect(await queue()).toEqual([])
    await syncAll()
    expect(await propsOf('hidran', 'h1')).toMatchObject({ kondisi: 'Baik' })
  })

  it('does not take "signed out" for "withdrawn"', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    clearToken()
    server.signedIn = false
    expect(await syncAll()).toBe(false)
    expect(await db.get<DeploymentMeta>('deployments', 'A')).toMatchObject({ status: 'ready' })
    expect(await queue()).toHaveLength(1)
    expect(await cards()).toEqual([])
  })

  it('does not reuse a session renewed just before signing out', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    clearToken()
    await refreshSession()
    clearToken()
    server.signedIn = false
    expect(await syncAll()).toBe(false)
    expect(await cards()).toEqual([])
  })

  it('does not take a session that ends during a sync for "withdrawn"', async () => {
    server.dataset('katup')
    server.write('katup', 'k1', { nama: 'K1' }, point(107, -6))
    server.deploy('B', ['katup'])
    await downloadDeployment('B')
    await edit('katup', 'k1', { kondisi: 'Rusak' })
    server.before = (method, path) => {
      if (method !== 'GET' || !path.startsWith('/api/assets/hidran/sync')) return
      clearToken()
      server.signedIn = false
    }
    expect(await syncAll()).toBe(false)
    expect(lastError()).toMatch(/masuk lagi|sign in again/i)
    expect(await queue()).toHaveLength(1)
    expect(await cards()).toEqual([])
  })
})

describe('related tables and attachments', () => {
  beforeEach(async () => {
    server.dataset('inspeksi', { geometry: 'none' })
    server.datasets.get('hidran')!.relations = [
      { id: 'r1', name: 'Inspeksi', child_key: 'hidran_id', other: { id: 'inspeksi' } }
    ]
    await syncAll()
  })

  it('sends a parent created offline before its records', async () => {
    const parent = await saveFeature('hidran', null, point(107, -6), { nama: 'Baru' })
    const child = await saveFeature('inspeksi', null, null, { nama: 'I1', hidran_id: parent })
    await syncAll()
    expect(server.props('hidran', parent)).toBeDefined()
    expect(server.props('inspeksi', child)).toMatchObject({ hidran_id: parent })
  })

  it('holds a record back while its parent is refused', async () => {
    const parent = await saveFeature('hidran', null, point(107, -6), { nama: 'Baru' })
    server.datasets.get('hidran')!.denied.add(parent)
    const child = await saveFeature('inspeksi', null, null, { nama: 'I1', hidran_id: parent })
    await syncAll()
    expect(server.props('inspeksi', child)).toBeUndefined()
    expect((await cards()).map((c) => c.status).sort()).toEqual(['denied', 'waiting'])
    server.datasets.get('hidran')!.denied.clear()
    await syncAll()
    expect(server.props('inspeksi', child)).toMatchObject({ hidran_id: parent })
    expect(await cards()).toEqual([])
  })

  it('uploads an attachment once its feature is on the server', async () => {
    const id = await saveFeature('hidran', null, point(107, -6), { nama: 'Baru' })
    await attach('hidran', id, new Blob(['x']), 'foto.jpg')
    server.datasets.get('hidran')!.denied.add(id)
    await syncAll()
    expect(server.log.filter((l) => l.includes('attachments'))).toEqual([])
    expect(await db.all<PendingBlob>('blobs')).toHaveLength(1)
    server.datasets.get('hidran')!.denied.clear()
    await syncAll()
    expect(server.attachments).toEqual([{ dataset: 'hidran', feature: id, filename: 'foto.jpg' }])
    expect(await db.all<PendingBlob>('blobs')).toEqual([])
  })
})

describe('one map at a time', () => {
  beforeEach(async () => {
    server.dataset('katup')
    server.write('katup', 'k1', { nama: 'K1', kondisi: 'Baik' }, point(107, -6))
    server.deploy('B', ['katup'])
    await downloadDeployment('B')
  })

  it('sends only the edits of that map', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    await edit('katup', 'k1', { kondisi: 'Rusak' })
    server.log = []
    expect(await syncAll('B')).toBe(true)
    expect(server.props('katup', 'k1')).toMatchObject({ kondisi: 'Rusak' })
    expect(await queue()).toMatchObject([{ assetId: 'hidran' }])
    expect(server.log.filter((l) => l.includes('hidran'))).toEqual([])
  })

  it('reloads every row, drops what the server no longer gives, and keeps unsent edits', async () => {
    const mine = await saveFeature('katup', null, point(107, -6), { nama: 'Baru' })
    server.write('katup', 'k2', { nama: 'K2' }, point(107, -6))
    await syncAll('A') // k2 is not on the device yet, `mine` is not sent
    await edit('katup', 'k1', { kondisi: 'Rusak' })
    server.write('katup', 'k3', { nama: 'K3' }, point(107, -6))
    await downloadDeployment('B')
    server.datasets.get('katup')!.hidden.add('k3') // a policy was narrowed: no tombstone
    await downloadDeployment('B')
    expect(await row('katup', 'k3')).toBeDefined()
    await downloadDeployment('B', undefined, true)
    expect(await row('katup', 'k3')).toBeUndefined()
    expect(await propsOf('katup', 'k2')).toEqual({ nama: 'K2' })
    expect(await propsOf('katup', 'k1')).toMatchObject({ kondisi: 'Rusak' })
    expect(await row('katup', mine)).toBeDefined()
    expect(await queue()).toHaveLength(2)
  })

  it('keeps the old copy when a reload is cut off between two pages', async () => {
    for (let i = 2; i < 6; i++) server.write('katup', `k${i}`, { nama: `K${i}` }, point(107, -6))
    await syncAll()
    const before = (await db.get<DatasetMeta>('datasets', 'katup'))!.cursor
    server.pageSize = 2
    let pages = 0
    server.before = (method, path) => {
      if (method === 'GET' && path.includes('/sync?') && ++pages > 1) throw new TypeError('network')
    }
    await expect(downloadDeployment('B', undefined, true)).rejects.toThrow('network')
    expect(await db.countBy('features', 'assetId', 'katup')).toBe(5)
    expect((await db.get<DatasetMeta>('datasets', 'katup'))!.cursor).toBe(before)
    expect(await db.get<DeploymentMeta>('deployments', 'B')).toMatchObject({ status: 'ready' })
  })

  it('keeps the data of a removed map until its edits are sent', async () => {
    await edit('katup', 'k1', { kondisi: 'Rusak' })
    online(false)
    expect(await removeDeployment('B')).toEqual(['katup'])
    expect(await queue()).toHaveLength(1)
    online(true)
    await syncAll()
    expect(server.props('katup', 'k1')).toMatchObject({ kondisi: 'Rusak' })
    expect(await db.get('datasets', 'katup')).toBeUndefined()
    expect(await row('katup', 'k1')).toBeUndefined()
    expect(await row('hidran', 'h1')).toBeDefined()
  })

  it('keeps a withdrawn map on the device and still sends its edits', async () => {
    await edit('katup', 'k1', { kondisi: 'Rusak' })
    server.gone.add('B')
    await syncAll()
    expect(await db.get<DeploymentMeta>('deployments', 'B')).toMatchObject({
      status: 'unavailable'
    })
    expect(server.props('katup', 'k1')).toMatchObject({ kondisi: 'Rusak' })
  })

  it('sends a favourite chosen offline with the next sync', async () => {
    online(false)
    await chooseFavorite('B', true)
    expect(isFavorite('B', false)).toBe(true)
    expect(server.favorites.size).toBe(0)
    online(true)
    await syncAll()
    expect([...server.favorites]).toEqual(['B'])
    expect(await db.get<DeploymentMeta>('deployments', 'B')).toMatchObject({ favorite: true })
  })
})

describe('the list of unsent changes', () => {
  it('names each change', async () => {
    await edit('hidran', 'h1', { kondisi: 'Rusak' })
    await deleteFeature('hidran', 'h2', await row('hidran', 'h2'))
    const id = await saveFeature('hidran', null, point(107, -6), { nama: 'Baru' })
    await attach('hidran', id, new Blob(['x']), 'foto.jpg')
    const items = await listUnsent()
    expect(items.map((i) => [i.kind, i.name, i.fields.join(), i.filename]).sort()).toEqual([
      ['changed', 'H1', 'Kondisi', undefined],
      ['deleted', 'H2', '', undefined],
      ['file', 'Baru', '', 'foto.jpg'],
      ['new', 'Baru', '', undefined]
    ])
  })
})
