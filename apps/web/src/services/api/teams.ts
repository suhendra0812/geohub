import type { PortalTeam } from '../../types/portal'
import { get, getJson, send } from './http'

function mapTeam(t: Record<string, unknown>): PortalTeam {
  return {
    id: String(t.id),
    name: String(t.name),
    description: String(t.description ?? ''),
    memberCount: Number(t.member_count ?? 0),
    assetCount: Number(t.asset_count ?? 0),
    access: (t.access as PortalTeam['access']) ?? 'org',
    open: Boolean(t.open),
    owner: String(t.owner ?? 'unknown'),
    created: String(t.created ?? ''),
    tags: Array.isArray(t.tags) ? (t.tags as string[]) : [],
    joined: Boolean(t.joined),
    myRole: (t.my_role as PortalTeam['myRole']) ?? null
  }
}

export async function fetchTeams(): Promise<PortalTeam[]> {
  const list = (await getJson('/api/teams')) as Record<string, unknown>[]
  return list.map(mapTeam)
}

/** Join an open team, or leave a team you are in. */
export async function toggleTeam(teamId: string, joined: boolean): Promise<{ joined: boolean }> {
  await send('POST', `/api/teams/${teamId}/${joined ? 'leave' : 'join'}`)
  return { joined: !joined }
}

export async function createTeam(t: {
  name: string
  description?: string
  access?: string
  open?: boolean
  tags?: string[]
}): Promise<PortalTeam> {
  return mapTeam(await send<Record<string, unknown>>('POST', '/api/teams', t))
}

export interface TeamMember {
  user_id: string
  username: string
  display_name: string
  role: 'member' | 'manager'
  joined_at: string
}

export async function fetchTeam(
  id: string
): Promise<{ team: PortalTeam; members: TeamMember[]; can_manage: boolean }> {
  const r = await get<{
    team: Record<string, unknown>
    members: TeamMember[]
    can_manage: boolean
  }>(`/api/teams/${id}`)
  return { team: mapTeam(r.team), members: r.members, can_manage: r.can_manage }
}

export const setTeamMember = (id: string, userId: string, role: 'member' | 'manager' = 'member') =>
  send('PUT', `/api/teams/${id}/members`, { user_id: userId, role })
export const removeTeamMember = (id: string, userId: string) =>
  send('DELETE', `/api/teams/${id}/members/${userId}`)
export const deleteTeam = (id: string) => send('DELETE', `/api/teams/${id}`)
