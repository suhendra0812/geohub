import type { UserProfile } from '../../types/portal';
import { BASE, ApiError, get, send, setToken, clearToken, refreshSession } from './http';

export interface LoginPayload {
  token: string;
  user: UserProfile;
}

const PROFILE_CACHE = 'geohub_profile';

export function mapUser(raw: Record<string, unknown>): UserProfile {
  return {
    id: String(raw.id),
    name: String(raw.display_name ?? raw.name ?? raw.username),
    username: String(raw.username),
    email: String(raw.email ?? ''),
    accessLevel: (raw.role as UserProfile['accessLevel']) ?? 'member',
    organization: String(raw.org_name ?? ''),
    orgId: String(raw.org_id ?? ''),
    privileges: Array.isArray(raw.privileges) ? (raw.privileges as string[]) : [],
    teams: Array.isArray(raw.teams) ? (raw.teams as UserProfile['teams']) : [],
    joinedAt: String(raw.created_at ?? ''),
    lastLogin: String(raw.last_login_at ?? ''),
  };
}

/** Last known profile, used to open the PWA offline. Contains no secrets. */
export function cachedProfile(): UserProfile | null {
  try {
    const v = localStorage.getItem(PROFILE_CACHE);
    return v ? (JSON.parse(v) as UserProfile) : null;
  } catch {
    return null;
  }
}

function cacheProfile(u: UserProfile | null) {
  try {
    if (u) localStorage.setItem(PROFILE_CACHE, JSON.stringify(u));
    else localStorage.removeItem(PROFILE_CACHE);
  } catch {
    /* storage unavailable */
  }
}

export async function login(username: string, password: string): Promise<LoginPayload> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, body?.error?.code ?? 'error', body?.error?.message ?? `Login failed (${res.status})`);
  }
  setToken(body.access_token);
  const user = mapUser(body.user);
  cacheProfile(user);
  return { token: body.access_token, user };
}

/** Restore a session on page load using the refresh cookie. */
export async function restoreSession(): Promise<UserProfile | null> {
  const ok = await refreshSession();
  if (!ok) return null;
  return fetchMe();
}

export async function logout(): Promise<void> {
  try {
    await fetch(`${BASE}/api/auth/logout`, { method: 'POST', credentials: 'include' });
  } catch {
    /* offline: cookie expires on its own */
  }
  clearToken();
  cacheProfile(null);
}

export async function fetchMe(): Promise<UserProfile> {
  const u = mapUser((await get('/api/me')) as Record<string, unknown>);
  cacheProfile(u);
  return u;
}

// ---- security settings

export interface SessionInfo {
  id: string;
  user_agent: string;
  ip: string;
  created_at: string;
  last_used_at: string;
  expires_at: string;
}
export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  read_only: boolean;
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export const listSessions = () => get<SessionInfo[]>('/api/me/sessions');
export const revokeSession = (id: string) => send('DELETE', `/api/me/sessions/${id}`);
export const listApiKeys = () => get<ApiKeyInfo[]>('/api/me/api-keys');
export const createApiKey = (name: string, readOnly: boolean, days: number) =>
  send<ApiKeyInfo & { key: string }>('POST', '/api/me/api-keys', { name, read_only: readOnly, expires_in_days: days });
export const revokeApiKey = (id: string) => send('DELETE', `/api/me/api-keys/${id}`);
export const changePassword = (current: string, next: string) =>
  send('POST', '/api/me/password', { current_password: current, new_password: next });
