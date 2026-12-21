// Relations between datasets: a spatial parent (e.g. hydrants) and child
// tables without geometry (e.g. inspections). Related records are always read
// with the child table's own permissions and policies.
import type { PortalAsset } from '../../types/portal'
import { request, send } from './http'

export interface AssetRelation {
  id: string
  name: string
  role: 'parent' | 'child'
  child_key: string
  other: { id: string; title: string; geometry_type: string | null }
}

/** Result of a package action (`include_related`) on a parent dataset. */
export interface RelatedResult {
  applied: string[]
  skipped: { id: string; title: string | null }[]
}

export const listRelations = (asset: string) =>
  request<AssetRelation[]>(`/api/assets/${asset}/relations`)

export const createRelation = (
  asset: string,
  body: { child_id: string; name: string; child_key?: string }
) => send<AssetRelation>('POST', `/api/assets/${asset}/relations`, body)

export const deleteRelation = (asset: string, rid: string) =>
  send('DELETE', `/api/assets/${asset}/relations/${rid}`)

/** `{ parentFeatureId: count }` of child records the caller can read. */
export const relationCounts = (parent: string, rid: string) =>
  request<Record<string, number>>(`/api/assets/${parent}/relations/${rid}/counts`)

export const fetchRelated = (child: string, rid: string, parentFid: string) =>
  request<GeoJSON.FeatureCollection>(
    `/api/assets/${child}/features?related=${rid}&parent_fid=${encodeURIComponent(parentFid)}`
  )

/** A table is a dataset without geometry. */
export const isTable = (a: Pick<PortalAsset, 'type' | 'config'>) =>
  a.type === 'dataset' && a.config?.geometry_type === 'none'

// ---- package actions (parent + related tables)

export const putShareWithRelated = (
  id: string,
  s: {
    principal_type: 'user' | 'team'
    principal_id: string
    permission: string
    expires_at?: string | null
  }
) =>
  send<{ ok: boolean; related?: RelatedResult }>('PUT', `/api/assets/${id}/shares`, {
    ...s,
    include_related: true
  })

export const deleteShareWithRelated = (id: string, type: string, pid: string) =>
  send<{ ok: boolean; related?: RelatedResult }>(
    'DELETE',
    `/api/assets/${id}/shares/${type}/${pid}?include_related=true`
  )

export const setAccessWithRelated = (id: string, access: PortalAsset['access']) =>
  send<{ related?: RelatedResult }>('PATCH', `/api/assets/${id}`, { access, include_related: true })

export const deleteAssetWithRelated = (id: string) =>
  send<{ related?: RelatedResult }>('DELETE', `/api/assets/${id}?include_related=true`)
