import type { PortalTeam } from '../../types/portal';
import { get, getJson } from './http';

function mapTeam(t: Record<string, unknown>): PortalTeam {
  const tags = Array.isArray(t.tags) ? (t.tags as string[]) : [];
  return {
    id: String(t.id),
    name: String(t.name),
    description: String(t.description ?? ''),
    memberCount: Number(t.member_count ?? 0),
    assetCount: Number(t.asset_count ?? 0),
    access: (t.access as PortalTeam['access']) ?? 'org',
    owner: String(t.owner ?? 'unknown'),
    created: String(t.created ?? new Date().toISOString()),
    tags,
    joined: Boolean(t.joined),
  };
}

export async function fetchTeams(): Promise<PortalTeam[]> {
  const list = (await getJson('/api/teams')) as Record<string, unknown>[];
  return list.map(mapTeam);
}

export async function toggleTeam(teamId: string): Promise<{ joined: boolean }> {
  return get(`/api/teams/${teamId}/toggle`);
}
