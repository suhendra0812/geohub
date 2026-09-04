import type { OrgMember } from '../../types/portal';
import { get, getJson } from './http';

export interface Org {
  id: string;
  name: string;
  description: string;
  location: string;
  website: string;
  founded: string;
  logo_emoji: string;
  storage_limit: number;
  storage_used: number;
}

function mapMember(m: Record<string, unknown>): OrgMember {
  return {
    id: String(m.id),
    name: String(m.name),
    username: String(m.username),
    email: String(m.email),
    accessLevel: (m.access_level as OrgMember['accessLevel']) ?? 'member',
    status: (m.status as OrgMember['status']) ?? 'active',
    lastLogin: String(m.last_login ?? ''),
    joinedAt: String(m.joined_at ?? ''),
  };
}

export async function fetchOrganization(): Promise<Org> {
  return get('/api/organization') as Promise<Org>;
}

export async function fetchMembers(): Promise<OrgMember[]> {
  const list = (await getJson('/api/organization/members')) as Record<string, unknown>[];
  return list.map(mapMember);
}
