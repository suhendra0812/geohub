import type {
  UserProfile,
  PortalAsset,
  PortalTeam,
  OrgMember,
  ActivityItem,
  AppDefinition,
} from '../types/portal';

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

export interface Dashboard {
  id: string;
  title: string;
  description: string;
  owner: string;
  updated: string;
  widgets: number;
}

export interface NotificationsPayload {
  count: number;
  items: { id: string; message: string; read: boolean }[];
}

const BASE = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/+$/, '');

const TOKEN_KEY = 'geohub_auth_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    clearToken();
    window.dispatchEvent(new Event('geohub:unauthorized'));
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(detail || `API ${res.status} on ${path}`);
  }
  return res.json();
}

async function get<T>(path: string): Promise<T> {
  return request<T>(path);
}

// --- authentication ---
export interface LoginPayload {
  token: string;
  user: UserProfile;
}

function mapUser(raw: Record<string, unknown>): UserProfile {
  return {
    id: String(raw.id),
    name: String(raw.name),
    username: String(raw.username),
    email: String(raw.email),
    accessLevel: (raw.access_level as UserProfile['accessLevel']) ?? 'member',
    organization: String(raw.organization ?? ''),
    joinedAt: String(raw.joined_at ?? ''),
    lastLogin: String(raw.last_login ?? ''),
  };
}

export async function login(username: string, password: string): Promise<LoginPayload> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(detail || `Login failed (${res.status})`);
  }
  const raw = (await res.json()) as { token: string; user: Record<string, unknown> };
  setToken(raw.token);
  return { token: raw.token, user: mapUser(raw.user) };
}

export function logout(): void {
  clearToken();
}

async function getJson(path: string): Promise<unknown> {
  return get(path);
}

// --- current user / me ---
export async function fetchMe(): Promise<UserProfile> {
  const raw = (await getJson('/api/me')) as Record<string, unknown>;
  return {
    id: String(raw.id),
    name: String(raw.name),
    username: String(raw.username),
    email: String(raw.email),
    accessLevel: (raw.access_level as UserProfile['accessLevel']) ?? 'member',
    organization: String(raw.organization ?? ''),
    joinedAt: String(raw.joined_at ?? ''),
    lastLogin: String(raw.last_login ?? ''),
  };
}

// --- assets ---
function mapAsset(a: Record<string, unknown>): PortalAsset {
  const tags = Array.isArray(a.tags) ? (a.tags as string[]) : [];
  return {
    id: String(a.id),
    title: String(a.title),
    description: String(a.description ?? ''),
    type: (a.type as PortalAsset['type']) ?? 'layer',
    owner: String(a.owner ?? 'unknown'),
    created: String(a.created ?? new Date().toISOString()),
    modified: String(a.modified ?? new Date().toISOString()),
    access: (a.access as PortalAsset['access']) ?? 'private',
    tags,
    viewCount: Number(a.view_count ?? 0),
    favorited: Boolean(a.favorited),
    shared: Boolean(a.shared),
    config: (a.config && typeof a.config === 'object' ? a.config : undefined) as Record<string, unknown> | undefined,
  };
}

export async function fetchAssets(): Promise<PortalAsset[]> {
  const list = (await getJson('/api/assets')) as Record<string, unknown>[];
  return list.map(mapAsset);
}

export interface AssetCreatePayload {
  title: string;
  description?: string;
  tags?: string[];
  config?: Record<string, unknown>;
}

export async function createAsset(payload: AssetCreatePayload): Promise<PortalAsset> {
  const raw = await request<Record<string, unknown>>('/api/assets', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return mapAsset(raw);
}

export async function fetchAsset(id: string): Promise<PortalAsset> {
  const raw = await request<Record<string, unknown>>(`/api/assets/${id}`);
  return mapAsset(raw);
}

export async function updateAsset(id: string, payload: AssetCreatePayload): Promise<PortalAsset> {
  const raw = await request<Record<string, unknown>>(`/api/assets/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return mapAsset(raw);
}

export async function deleteAsset(id: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/assets/${id}`, { method: 'DELETE' });
}

// --- teams ---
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

// --- organization / members ---
export async function fetchOrganization(): Promise<Org> {
  return get('/api/organization') as Promise<Org>;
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

export async function fetchMembers(): Promise<OrgMember[]> {
  const list = (await getJson('/api/organization/members')) as Record<string, unknown>[];
  return list.map(mapMember);
}

// --- activity ---
function mapActivity(a: Record<string, unknown>): ActivityItem {
  return {
    id: String(a.id),
    user: String(a.user),
    action: String(a.action),
    target: String(a.target ?? ''),
    targetType: (a.target_type as ActivityItem['targetType']) ?? 'asset',
    timestamp: String(a.timestamp),
  };
}

export async function fetchActivity(): Promise<ActivityItem[]> {
  const list = (await getJson('/api/activity')) as Record<string, unknown>[];
  return list.map(mapActivity);
}

// --- dashboards ---
function mapDashboard(d: Record<string, unknown>): Dashboard {
  return {
    id: String(d.id),
    title: String(d.title),
    description: String(d.description ?? ''),
    owner: String(d.owner ?? ''),
    updated: String(d.updated ?? ''),
    widgets: Number(d.widgets ?? 0),
  };
}

export async function fetchDashboards(): Promise<Dashboard[]> {
  const list = (await getJson('/api/dashboards')) as Record<string, unknown>[];
  return list.map(mapDashboard);
}

// --- notifications ---
export async function fetchNotifications(): Promise<NotificationsPayload> {
  const raw = (await getJson('/api/notifications')) as { count?: number; items?: unknown[] };
  return {
    count: Number(raw.count ?? 0),
    items: Array.isArray(raw.items)
      ? raw.items.map((i) => i as { id: string; message: string; read: boolean })
      : [],
  };
}

// --- static app registry (UI configuration, not user data) ---
export const PORTAL_APPS: AppDefinition[] = [
  { id: 'map-studio', name: 'Map Studio', description: 'Buat dan analisis peta interaktif dengan layer GIS', icon: '🗺️', route: '/apps/map-studio', color: '#0284c7', category: 'mapping', available: true },
  { id: 'insight-board', name: 'Insight Board', description: 'Visualisasi data geospasial dalam bentuk dashboard', icon: '📊', route: '/apps/insight-board', color: '#7c3aed', category: 'analytics', available: true },
];
