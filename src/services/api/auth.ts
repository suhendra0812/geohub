import type { UserProfile } from '../../types/portal';
import { BASE, get, request, setToken, clearToken } from './http';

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

export async function fetchMe(): Promise<UserProfile> {
  const raw = (await get('/api/me')) as Record<string, unknown>;
  return mapUser(raw);
}
