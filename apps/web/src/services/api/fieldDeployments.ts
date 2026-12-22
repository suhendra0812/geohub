// Field deployments: assets of type `field` that offer one map to GeoHub Field.
import type { AssetShare, PortalAsset } from '../../types/portal'
import type { LayerItem } from '../../types/map'
import { fieldLayerMode } from '../../lib/fieldLayers'
import {
  createAsset,
  effectiveAccess,
  fetchAsset,
  listPolicies,
  listShares,
  putShare,
  searchAssets
} from './assets'
import { ApiError } from './http'
import { listRelations } from './relations'
import { tx } from '../../i18n'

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
  /**
   * A share cannot fix it. `owner`: only the item's owner can check and share. `limited`: shared, but the
   * person's role or the data policies refuse. `policies`: shared with the team, but the item has data
   * policies, which can only be checked per person.
   */
  blocked?: 'owner' | 'limited' | 'policies'
}

export interface AccessCheck {
  missing: MissingGrant[]
  /** Items that stay private while the deployment is open to the organization. */
  hidden: string[]
  /** Editable layers the organization can only view: visibility never gives edit. */
  viewOnly: string[]
  /** Items with data policies, while the deployment is open to the organization. */
  restricted: string[]
  /** Shared with nobody and private: only its owner can open it. */
  unshared: boolean
}

const RANK: Record<string, number> = { none: 0, view: 1, edit: 2, manage: 3 }
/** Null when the item is not there for the caller; any other failure is a failed check. */
const visible = <T>(p: Promise<T>): Promise<T | null> =>
  p.catch((e) => {
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return null
    throw e
  })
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
    const relations = (await visible(listRelations(l.assetId!))) ?? []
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
  const viewOnly: string[] = []
  const restricted: string[] = []
  const orgWide = deployment.access !== 'private'

  for (const n of needed) {
    const asset = await visible(fetchAsset(n.id))
    const open = !!asset && asset.access !== 'private'
    const manage = asset?.permission === 'manage'
    const existing = manage ? await listShares(n.id) : []
    const policies = manage && n.data ? await listPolicies(n.id) : []
    if (orgWide) {
      const title = asset?.title ?? n.title
      if (!open) hidden.push(title)
      else if (n.need === 'edit') viewOnly.push(title)
      if (open && policies.length) restricted.push(title)
    }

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
      const byVisibility = open && n.need === 'view'
      if (!manage) return byVisibility ? null : { ...grant, blocked: 'owner' }
      if (s.principal_type === 'team') {
        if (!byVisibility && !(had && RANK[had.permission] >= RANK[n.need])) return grant
        return policies.length ? { ...grant, blocked: 'policies' } : null
      }
      const access = await effectiveAccess(n.id, s.principal_id)
      const shared = RANK[access.permission ?? 'none'] >= RANK[n.need]
      if (!shared) return grant
      const works = !n.data || (n.need === 'edit' ? access.can_write : access.can_read)
      return works ? null : { ...grant, blocked: 'limited' }
    })
    missing.push(...(await Promise.all(checks)).filter((g) => g !== null))
  }
  return { missing, hidden, viewOnly, restricted, unshared: !orgWide && !shares.length }
}

const grantKey = (g: MissingGrant) => [g.assetId, g.principalType, g.principalId, g.need].join('/')

/**
 * Add the grants the user confirmed. Checks again first: a share given since the list was drawn
 * would otherwise be replaced by a lower one.
 */
export async function addAccess(deployment: PortalAsset, confirmed: MissingGrant[]): Promise<void> {
  const keys = new Set(confirmed.map(grantKey))
  const { missing } = await checkAccess(deployment)
  const failed: string[] = []
  for (const g of missing) {
    if (g.blocked || !keys.has(grantKey(g))) continue
    try {
      await putShare(g.assetId, {
        principal_type: g.principalType,
        principal_id: g.principalId,
        permission: g.need,
        expires_at: g.expiresAt
      })
    } catch (e) {
      // One refused share must not hold back the others.
      failed.push(`${g.principalName}, ${g.title} (${(e as Error).message})`)
    }
  }
  if (failed.length)
    throw new Error(tx('Gagal menambahkan: ', 'Could not add: ') + failed.join('; '))
}
