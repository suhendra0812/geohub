import type { OrgMember } from '../../types/portal';
import { get, getJson, send } from './http';

export interface Org {
  id: string;
  slug: string;
  name: string;
  description: string;
  location: string;
  website: string;
  founded: string;
  logo_emoji: string;
  storage_limit: number;
  storage_used: number;
  member_count: number;
  asset_count: number;
  team_count: number;
  settings: Record<string, unknown>;
}

function mapMember(m: Record<string, unknown>): OrgMember {
  return {
    id: String(m.id),
    name: String(m.display_name ?? m.username),
    username: String(m.username),
    email: String(m.email ?? ''),
    accessLevel: (m.role as OrgMember['accessLevel']) ?? 'member',
    status: m.is_active === false ? 'disabled' : m.locked ? 'locked' : 'active',
    lastLogin: String(m.last_login_at ?? ''),
    joinedAt: String(m.created_at ?? ''),
    privilegesGranted: (m.privileges_granted as string[]) ?? [],
    privilegesRevoked: (m.privileges_revoked as string[]) ?? [],
    assetCount: Number(m.asset_count ?? 0),
    mfaEnabled: m.mfa_enabled === true,
  };
}

export async function fetchOrganization(): Promise<Org> {
  const o = (await get('/api/organization')) as Record<string, any>;
  const s = (o.settings ?? {}) as Record<string, any>;
  return {
    id: o.id,
    slug: o.slug,
    name: o.name,
    description: o.description ?? '',
    location: s.location ?? '',
    website: s.website ?? '',
    founded: o.created_at ? new Date(o.created_at).toLocaleDateString() : '',
    logo_emoji: '',
    storage_limit: Number(o.storage_quota_bytes ?? 0),
    storage_used: Number(o.storage_used_bytes ?? 0),
    member_count: Number(o.member_count ?? 0),
    asset_count: Number(o.asset_count ?? 0),
    team_count: Number(o.team_count ?? 0),
    settings: s,
  };
}

export async function fetchMembers(): Promise<OrgMember[]> {
  const list = (await getJson('/api/organization/members')) as Record<string, unknown>[];
  return list.map(mapMember);
}

export const createMember = (m: { username: string; email: string; display_name: string; password: string; role: string }) =>
  send<{ id: string }>('POST', '/api/organization/members', m);

export const updateMember = (
  id: string,
  patch: Partial<{ role: string; is_active: boolean; privileges_granted: string[]; privileges_revoked: string[]; unlock: boolean; password: string; reset_mfa: boolean }>,
) => send('PATCH', `/api/organization/members/${id}`, patch);

export const fetchPrivilegeCatalog = () =>
  get<{ privileges: string[]; roles: { role: string; privileges: string[] }[] }>('/api/organization/privileges');

export interface AuditEntry {
  id: number;
  actor_name: string;
  credential: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  ip: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export const fetchAudit = (params: { action?: string; before?: number; limit?: number } = {}) => {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => v !== undefined && v !== '' && qs.set(k, String(v)));
  return get<AuditEntry[]>(`/api/organization/audit?${qs}`);
};
