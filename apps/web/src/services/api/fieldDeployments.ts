// Field deployments: assets of type `field` that offer one map to GeoHub Field.
import type { AssetShare, PortalAsset } from '../../types/portal'
import type { LayerItem } from '../../types/map'
import { fieldLayerMode } from '../../lib/fieldLayers'
import {
  createAsset,
  effectiveAccess,
  fetchAsset,
  listShares,
  putShare,
  searchAssets
} from './assets'
import { listRelations } from './relations'

export const deploymentMapId = (a: PortalAsset): string => String(a.config?.mapId ?? '')

export const fieldUrl = (id: string): string => `${window.location.origin}/field/${id}`

export const createDeployment = (
  mapId: string,
  title: string,
  description: string,
  folder?: string
): Promise<PortalAsset> =>
  createAsset({
    title,
    description,
    type: 'field',
    folder,
    tags: ['field'],
    config: { version: 1, mapId }
  })

/** The deployments of a map that the user can see. */
export async function deploymentsOf(mapId: string): Promise<PortalAsset[]> {
  const found: PortalAsset[] = []
  for (let offset = 0; ; offset += 200) {
    const { items, total } = await searchAssets({ type: 'field', limit: 200, offset })
    found.push(...items.filter((a) => deploymentMapId(a) === mapId))
    if (!items.length || offset + items.length >= total) return found
  }
}

export interface MissingGrant {
  assetId: string
  title: string
  principalType: 'user' | 'team'
  principalId: string
  principalName: string
  need: 'view' | 'edit'
  expiresAt: string | null
  /** A share cannot fix it: `owner` = only the item's owner can check and share, `policy` = its data policies refuse. */
  blocked?: 'owner' | 'policy'
}

export interface AccessCheck {
  missing: MissingGrant[]
  /** Items that stay private while the deployment is open to the organization. */
  hidden: string[]
}

const RANK: Record<string, number> = { none: 0, view: 1, edit: 2, manage: 3 }
const live = (s: AssetShare) => !s.expires_at || new Date(s.expires_at) > new Date()
/** The later of two expiry dates; null never expires. */
const later = (a: string | null, b: string | null) =>
  a === null || b === null ? null : new Date(a) > new Date(b) ? a : b

interface Needed {
  id: string
  title: string
  need: 'view' | 'edit'
  data: boolean
}

/** The map, its hosted datasets and their related tables, with the access a field officer needs. */
async function neededAssets(mapId: string): Promise<Needed[]> {
  const map = await fetchAsset(mapId)
  const out = new Map<string, Needed>()
  const add = (n: Needed) => {
    const had = out.get(n.id)
    if (!had || n.need === 'edit') out.set(n.id, n)
  }
  add({ id: map.id, title: map.title, need: 'view', data: false })
  const layers = (Array.isArray(map.config?.layers) ? map.config.layers : []) as LayerItem[]
  for (const l of layers) {
    if (fieldLayerMode(l) !== 'dataset') continue
    const need = l.fieldEditable ? 'edit' : 'view'
    add({ id: l.assetId!, title: l.name, need, data: true })
    const relations = await listRelations(l.assetId!).catch(() => [])
    for (const r of relations)
      if (r.role === 'parent') add({ id: r.other.id, title: r.other.title, need, data: true })
  }
  return [...out.values()]
}

/** Who the deployment is shared with but cannot reach its map or datasets. */
export async function checkAccess(deployment: PortalAsset): Promise<AccessCheck> {
  const [needed, allShares] = await Promise.all([
    neededAssets(deploymentMapId(deployment)),
    listShares(deployment.id)
  ])
  const shares = allShares.filter(live)
  const missing: MissingGrant[] = []
  const hidden: string[] = []

  for (const n of needed) {
    const asset = await fetchAsset(n.id).catch(() => null)
    const open = !!asset && asset.access !== 'private'
    if (deployment.access !== 'private' && !open) hidden.push(asset?.title ?? n.title)
    const manage = asset?.permission === 'manage'
    const existing = manage ? await listShares(n.id) : []

    const checks = shares.map(async (s): Promise<MissingGrant | null> => {
      const had = existing.find(
        (e) => e.principal_type === s.principal_type && e.principal_id === s.principal_id && live(e)
      )
      const grant: MissingGrant = {
        assetId: n.id,
        title: asset?.title ?? n.title,
        principalType: s.principal_type,
        principalId: s.principal_id,
        principalName: s.principal_name ?? s.principal_id.slice(0, 8),
        need: n.need,
        // Never shorten a share that is already there.
        expiresAt: had ? later(had.expires_at, s.expires_at) : s.expires_at
      }
      if (open && n.need === 'view') return null
      if (!manage) return { ...grant, blocked: 'owner' }
      if (s.principal_type === 'team')
        return had && RANK[had.permission] >= RANK[n.need] ? null : grant
      const access = await effectiveAccess(n.id, s.principal_id)
      const shared = RANK[access.permission ?? 'none'] >= RANK[n.need]
      if (!shared) return grant
      const works = !n.data || (n.need === 'edit' ? access.can_write : access.can_read)
      return works ? null : { ...grant, blocked: 'policy' }
    })
    missing.push(...(await Promise.all(checks)).filter((g) => g !== null))
  }
  return { missing, hidden }
}

const grantKey = (g: MissingGrant) => [g.assetId, g.principalType, g.principalId, g.need].join('/')

/**
 * Add the grants the user confirmed. Checks again first: a share given since the list was drawn
 * would otherwise be replaced by a lower one.
 */
export async function addAccess(deployment: PortalAsset, confirmed: MissingGrant[]): Promise<void> {
  const keys = new Set(confirmed.map(grantKey))
  const { missing } = await checkAccess(deployment)
  for (const g of missing) {
    if (g.blocked || !keys.has(grantKey(g))) continue
    await putShare(g.assetId, {
      principal_type: g.principalType,
      principal_id: g.principalId,
      permission: g.need,
      expires_at: g.expiresAt
    })
  }
}
