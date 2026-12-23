// A stand-in for the GeoHub API, as far as GeoHub Field uses it. It follows the rules of
// `routes::features`: one result per op, optimistic versions, a cursor over a global sequence.
import type { FieldField } from '../field/db'

interface Row {
  version: number
  seq: number
  deleted: boolean
  feature: GeoJSON.Feature
}
interface Dataset {
  title: string
  geometry: string
  schema: FieldField[]
  rows: Map<string, Row>
  relations: { id: string; name: string; child_key: string; other: { id: string } }[]
  /** Rows the person may not write. */
  denied: Set<string>
  /** Rows a policy hides from the person. */
  hidden: Set<string>
}
type Op =
  | {
      op: 'upsert'
      id: string
      base_version?: number
      geometry: GeoJSON.Geometry | null
      properties: Record<string, unknown>
    }
  | { op: 'delete'; id: string; base_version?: number }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refuse = (status: number, code: string) => json({ error: { code, message: code } }, status)

export const point = (x: number, y: number): GeoJSON.Point => ({
  type: 'Point',
  coordinates: [x, y]
})

export class FieldServer {
  private seq = 0
  datasets = new Map<string, Dataset>()
  /** Maps and deployments. */
  items = new Map<string, { type: string; title: string; config: Record<string, unknown> }>()
  favorites = new Set<string>()
  attachments: { dataset: string; feature: string; filename: string }[] = []
  /** Items that are deleted or no longer shared. */
  gone = new Set<string>()
  signedIn = true
  pageSize = 5000
  /** `METHOD path` of every request that arrived. */
  log: string[] = []
  /** Runs before a request is answered; throwing means the connection is lost. */
  before: (method: string, path: string) => void | Promise<void> = () => {}

  dataset(id: string, over: Partial<Dataset> = {}): Dataset {
    const d: Dataset = {
      title: id,
      geometry: 'Point',
      schema: [
        { name: 'nama', alias: 'Nama', dataType: 'text' },
        { name: 'kondisi', alias: 'Kondisi', dataType: 'text' }
      ],
      rows: new Map(),
      relations: [],
      denied: new Set(),
      hidden: new Set(),
      ...over
    }
    this.datasets.set(id, d)
    return d
  }

  /** Someone else (or the test) writes a row. */
  write(
    dataset: string,
    id: string,
    properties: Record<string, unknown>,
    geometry?: GeoJSON.Geometry | null
  ) {
    const rows = this.datasets.get(dataset)!.rows
    const had = rows.get(id)
    rows.set(id, {
      version: (had?.version ?? 0) + 1,
      seq: ++this.seq,
      deleted: false,
      feature: {
        type: 'Feature',
        id,
        geometry: (geometry ?? had?.feature.geometry ?? null) as GeoJSON.Geometry,
        properties: { ...had?.feature.properties, ...properties }
      }
    })
  }
  remove(dataset: string, id: string) {
    const row = this.datasets.get(dataset)!.rows.get(id)!
    Object.assign(row, { deleted: true, version: row.version + 1, seq: ++this.seq })
  }
  props(dataset: string, id: string) {
    const row = this.datasets.get(dataset)!.rows.get(id)
    return row && !row.deleted ? row.feature.properties : undefined
  }

  /** A map with these datasets, and its deployment `id`. */
  deploy(id: string, datasets: string[]) {
    this.items.set(`map-${id}`, {
      type: 'map',
      title: `Peta ${id}`,
      config: {
        basemapId: 'offline-grid',
        layers: datasets.map((d) => ({ id: `layer-${d}`, assetId: d, fieldEditable: true }))
      }
    })
    this.items.set(id, { type: 'field', title: id, config: { mapId: `map-${id}` } })
  }

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input), 'http://geohub.test')
    const method = init.method ?? 'GET'
    const path = url.pathname
    await this.before(method, path + url.search)
    this.log.push(`${method} ${path}`)
    if (path === '/api/auth/refresh')
      return this.signedIn ? json({ access_token: 'token' }) : refuse(401, 'unauthorized')
    // Signed out, the API does not tell a private item from a missing one.
    if (!new Headers(init.headers).has('Authorization')) return refuse(404, 'not_found')

    const [, , root, id, what, feature, last] = path.split('/')
    if (root === 'attachments') return json({})
    if (root !== 'assets' || this.gone.has(id)) return refuse(404, 'not_found')
    if (what === 'favorite') {
      this.favorites[method === 'POST' ? 'add' : 'delete'](id)
      return json({})
    }
    const item = this.items.get(id)
    if (item) return json({ id, ...item, favorited: this.favorites.has(id) })
    const d = this.datasets.get(id)
    if (!d) return refuse(404, 'not_found')
    if (!what)
      return json({
        id,
        type: 'dataset',
        title: d.title,
        config: { geometry_type: d.geometry, schema: d.schema }
      })
    if (what === 'relations') return json(d.relations.map((r) => ({ ...r, role: 'parent' })))
    if (what === 'features' && last === 'attachments') {
      const { filename } = JSON.parse(String(init.body))
      if (!this.props(id, feature)) return refuse(404, 'not_found')
      this.attachments.push({ dataset: id, feature, filename })
      return json({ id: `att-${this.attachments.length}`, upload_url: 'http://storage/put' })
    }
    if (what !== 'sync') return refuse(404, 'not_found')
    if (method === 'POST') {
      const { ops } = JSON.parse(String(init.body)) as { ops: Op[] }
      return json({ results: ops.map((op) => this.apply(id, d, op)) })
    }
    const since = Number(url.searchParams.get('since'))
    const rows = [...d.rows]
      .filter(([k, r]) => r.seq > since && (r.deleted || !d.hidden.has(k)))
      .sort((a, b) => a[1].seq - b[1].seq)
      .slice(0, this.pageSize)
    return json({
      title: d.title,
      can_write: true,
      fields: null,
      cursor: rows.length ? rows[rows.length - 1][1].seq : since,
      has_more: rows.length === this.pageSize,
      changes: rows.map(([k, r]) => ({
        id: k,
        version: r.version,
        deleted: r.deleted,
        feature: r.deleted ? null : r.feature
      }))
    })
  }

  private apply(dataset: string, d: Dataset, op: Op) {
    const row = d.rows.get(op.id)
    if (d.denied.has(op.id)) return { id: op.id, status: 'denied' }
    if (row && op.base_version !== row.version)
      return {
        id: op.id,
        status: 'conflict',
        version: row.version,
        server: { ...row.feature, version: row.version, deleted: row.deleted }
      }
    if (op.op === 'delete') {
      if (row) this.remove(dataset, op.id)
    } else this.write(dataset, op.id, op.properties, op.geometry)
    return { id: op.id, status: 'ok', version: d.rows.get(op.id)?.version }
  }
}
