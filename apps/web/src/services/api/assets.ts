import type { AssetPolicy, AssetShare, PolicyRule, PortalAsset } from '../../types/portal'
import { raw, request, send, ApiError } from './http'

export interface AssetCreatePayload {
  title: string
  description?: string
  tags?: string[]
  type?: PortalAsset['type']
  access?: PortalAsset['access']
  config?: Record<string, unknown>
  /** Create inside one of my folders. */
  folder?: string | null
}

const LEGACY_TYPES: Record<string, PortalAsset['type']> = {
  layer: 'service',
  application: 'app',
  document: 'file'
}

export function mapAsset(a: Record<string, unknown>): PortalAsset {
  const t = String(a.type ?? 'dataset')
  return {
    id: String(a.id),
    title: String(a.title),
    description: String(a.description ?? ''),
    type: (LEGACY_TYPES[t] ?? t) as PortalAsset['type'],
    owner: String(a.owner ?? 'unknown'),
    ownerId: a.owner_id ? String(a.owner_id) : undefined,
    folderId: a.folder_id ? String(a.folder_id) : null,
    created: String(a.created ?? ''),
    modified: String(a.modified ?? ''),
    access: (a.access as PortalAsset['access']) ?? 'private',
    tags: Array.isArray(a.tags) ? (a.tags as string[]) : [],
    viewCount: Number(a.view_count ?? 0),
    favorited: Boolean(a.favorited),
    shared: Boolean(a.shared),
    hasFile: Boolean(a.has_file),
    sizeBytes: Number(a.size_bytes ?? 0),
    extent: Array.isArray(a.extent) ? (a.extent as PortalAsset['extent']) : null,
    permission: a.permission as PortalAsset['permission'],
    featureCount: typeof a.feature_count === 'number' ? a.feature_count : null,
    config:
      a.config && typeof a.config === 'object' ? (a.config as Record<string, unknown>) : undefined,
    relatedParents: Array.isArray(a.related_parents) ? (a.related_parents as string[]) : [],
    secretsSet: Array.isArray(a.secrets_set) ? (a.secrets_set as string[]) : undefined
  }
}

export interface AssetQuery {
  q?: string
  type?: PortalAsset['type']
  /** The type as shown (`assetFacet`): `service` includes ArcGIS and REST connections. */
  facet?: PortalAsset['type']
  owner?: 'me'
  favorites?: boolean
  shared_with_me?: boolean
  team?: string
  /** My content in one folder: folder id or 'root'. */
  folder?: string
  sort?: 'modified' | 'created' | 'title' | 'views'
  limit?: number
  offset?: number
}

export async function searchAssets(
  query: AssetQuery = {}
): Promise<{ items: PortalAsset[]; total: number }> {
  const qs = new URLSearchParams()
  Object.entries(query).forEach(
    ([k, v]) => v !== undefined && v !== '' && v !== false && qs.set(k, String(v))
  )
  const res = await raw(`/api/assets?${qs}`)
  if (!res.ok) throw new ApiError(res.status, 'error', `assets ${res.status}`)
  const list = (await res.json()) as Record<string, unknown>[]
  return {
    items: list.map(mapAsset),
    total: Number(res.headers.get('x-total-count') ?? list.length)
  }
}

export async function fetchAssets(): Promise<PortalAsset[]> {
  return (await searchAssets({ limit: 200 })).items
}

export async function createAsset(payload: AssetCreatePayload): Promise<PortalAsset> {
  const raw = await send<Record<string, unknown>>('POST', '/api/assets', {
    title: payload.title,
    description: payload.description,
    tags: payload.tags,
    type: payload.type ?? 'dataset',
    access: payload.access ?? 'private',
    config: payload.config,
    folder: payload.folder ?? undefined
  })
  return mapAsset(raw)
}

export async function fetchAsset(id: string): Promise<PortalAsset> {
  return mapAsset(await request<Record<string, unknown>>(`/api/assets/${id}`))
}

export async function updateAsset(
  id: string,
  payload: Partial<AssetCreatePayload>
): Promise<PortalAsset> {
  return mapAsset(await send<Record<string, unknown>>('PATCH', `/api/assets/${id}`, payload))
}

export async function deleteAsset(id: string): Promise<void> {
  await send('DELETE', `/api/assets/${id}`)
}

export const setFavorite = (id: string, on: boolean) =>
  send(on ? 'POST' : 'DELETE', `/api/assets/${id}/favorite`)

// ---- hosted features

export async function fetchFeatures(
  id: string,
  limit?: number
): Promise<GeoJSON.FeatureCollection> {
  return request<GeoJSON.FeatureCollection>(
    `/api/assets/${id}/features${limit ? `?limit=${limit}` : ''}`
  )
}

export async function replaceFeatures(
  id: string,
  fc: GeoJSON.FeatureCollection
): Promise<{ count: number }> {
  return send('PUT', `/api/assets/${id}/features`, fc)
}

export const tileUrl = (id: string) => `/api/tiles/${id}/{z}/{x}/{y}.pbf`

// ---- sharing & policies

export const listShares = (id: string) => request<AssetShare[]>(`/api/assets/${id}/shares`)
export const putShare = (
  id: string,
  s: {
    principal_type: 'user' | 'team'
    principal_id: string
    permission: string
    expires_at?: string | null
  }
) => send('PUT', `/api/assets/${id}/shares`, s)
export const deleteShare = (id: string, type: string, pid: string) =>
  send('DELETE', `/api/assets/${id}/shares/${type}/${pid}`)

export const listPolicies = (id: string) => request<AssetPolicy[]>(`/api/assets/${id}/policies`)
export const createPolicy = (id: string, name: string, rule: PolicyRule) =>
  send<AssetPolicy>('POST', `/api/assets/${id}/policies`, { name, rule })
export const deletePolicy = (id: string, pid: string) =>
  send('DELETE', `/api/assets/${id}/policies/${pid}`)

export interface EffectiveAccess {
  permission: PortalAsset['permission']
  can_read?: boolean
  can_write?: boolean
  restricted?: boolean
  fields?: string[] | null
}
export const effectiveAccess = (id: string, asUser?: string) =>
  request<EffectiveAccess>(`/api/assets/${id}/access${asUser ? `?as_user=${asUser}` : ''}`)

// ---- files (object storage, presigned)

export async function uploadAssetFile(
  id: string,
  file: File,
  onProgress?: (pct: number) => void
): Promise<void> {
  const contentType = file.type || 'application/octet-stream'
  const ticket = await send<{ upload_url: string; key: string }>(
    'POST',
    `/api/assets/${id}/upload`,
    {
      filename: file.name,
      content_type: contentType,
      size: file.size
    }
  )
  await putWithProgress(ticket.upload_url, file, contentType, onProgress)
  await send('POST', `/api/assets/${id}/upload/complete`, {
    key: ticket.key,
    content_type: contentType,
    filename: file.name
  })
}

export function putWithProgress(
  url: string,
  body: Blob,
  contentType: string,
  onProgress?: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', contentType)
    xhr.upload.onprogress = (e) =>
      e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100))
    xhr.onload = () =>
      xhr.status < 300 ? resolve() : reject(new Error(`upload failed (${xhr.status})`))
    xhr.onerror = () => reject(new Error('upload failed (network)'))
    xhr.send(body)
  })
}

export const downloadUrl = (id: string) => `/api/assets/${id}/download`

// ---- folders (personal, one level — ArcGIS Online "My Content" style)

export interface ContentFolder {
  id: string
  title: string
  itemCount: number
  created: string
  modified: string
}

const mapFolder = (f: Record<string, unknown>): ContentFolder => ({
  id: String(f.id),
  title: String(f.title),
  itemCount: Number(f.item_count ?? 0),
  created: String(f.created ?? ''),
  modified: String(f.modified ?? '')
})

export async function fetchFolders(): Promise<{ rootCount: number; folders: ContentFolder[] }> {
  const r = await request<{ root_count: number; folders: Record<string, unknown>[] }>(
    '/api/folders'
  )
  return { rootCount: Number(r.root_count ?? 0), folders: (r.folders ?? []).map(mapFolder) }
}

export async function createFolder(title: string): Promise<ContentFolder> {
  return mapFolder(await send<Record<string, unknown>>('POST', '/api/folders', { title }))
}

export async function renameFolder(id: string, title: string): Promise<ContentFolder> {
  return mapFolder(await send<Record<string, unknown>>('PATCH', `/api/folders/${id}`, { title }))
}

export async function deleteFolder(id: string): Promise<{ movedToRoot: number }> {
  const r = await send<{ moved_to_root: number }>('DELETE', `/api/folders/${id}`)
  return { movedToRoot: Number(r?.moved_to_root ?? 0) }
}

/** Move my items to a folder (null = root). Items I don't own are skipped. */
export async function moveAssets(
  ids: string[],
  folder: string | null
): Promise<{ moved: string[]; skipped: string[] }> {
  return send<{ moved: string[]; skipped: string[] }>('POST', '/api/assets/move', { ids, folder })
}

// ---- dataset schema (fields)

export type FieldDataType = 'text' | 'integer' | 'decimal' | 'boolean' | 'date'

export type FieldDomain =
  | { type: 'coded'; values: { code: string | number | boolean; label: string }[] }
  | { type: 'range'; min?: number | null; max?: number | null }

export interface SchemaField {
  name: string
  alias?: string
  dataType: FieldDataType
  nullable?: boolean
  description?: string
  defaultValue?: string | number | boolean | null
  domain?: FieldDomain
}

export interface SchemaFieldStats {
  non_null: number
  distinct: number
  types: Record<string, number>
  sample: unknown[]
}

export interface DatasetSchema {
  fields: SchemaField[]
  feature_count: number
  stats: Record<string, SchemaFieldStats>
  unregistered: string[]
  filtered_by: Record<string, string[]>
  geometry_type: string | null
}

export const fetchSchema = (id: string) => request<DatasetSchema>(`/api/assets/${id}/schema`)

export const saveSchema = (
  id: string,
  body: { fields: SchemaField[]; renames: { from: string; to: string }[]; drops: string[] }
) => send<DatasetSchema>('PUT', `/api/assets/${id}/schema`, body)

// ---- hosted rasters (apps/api/src/routes/rasters.rs)

export interface RasterInfo {
  status: 'processing' | 'ready' | 'error'
  message?: string
  width?: number
  height?: number
  bands?: number
  data_type?: string
  nodata?: number | null
  bounds?: [number, number, number, number]
  source_epsg?: number | null
  overviews?: number
  /** Approximate range of the first band. */
  min?: number | null
  max?: number | null
}

/** Converts the asset's uploaded GeoTIFF to a COG in the background; poll the asset for the outcome. */
export const processRaster = (id: string, sSrs?: string) =>
  send<{ status: string }>('POST', `/api/assets/${id}/raster`, { s_srs: sSrs?.trim() || undefined })
