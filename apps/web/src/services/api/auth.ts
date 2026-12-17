import type { UserProfile } from '../../types/portal';
import { BASE, ApiError, get, send, setToken, clearToken, refreshSession } from './http';

export interface LoginPayload {
  token: string;
  user: UserProfile;
}

/** The password was right but the account asks for a second step. */
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

export const needsMfa = (r: LoginPayload | MfaChallenge): r is MfaChallenge => 'mfaRequired' in r;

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

async function postAuth(path: string, payload: unknown): Promise<Record<string, any>> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, body?.error?.code ?? 'error', body?.error?.message ?? `Login failed (${res.status})`);
  }
  return body;
}

export async function login(username: string, password: string): Promise<LoginPayload | MfaChallenge> {
  const body = await postAuth('/api/auth/login', { username, password });
  if (body.mfa_required) return { mfaRequired: true, mfaToken: String(body.mfa_token) };
  return signedIn(body);
}

/** The second step: a code from the authenticator app, or a recovery code. */
export async function verifyMfa(mfaToken: string, code: string): Promise<LoginPayload> {
  return signedIn(await postAuth('/api/auth/mfa', { mfa_token: mfaToken, code }));
}

function signedIn(body: Record<string, any>): LoginPayload {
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

// ---- single sign-on and two-step verification

export interface Providers {
  oidc: { label: string } | null;
}
export const fetchProviders = () => get<Providers>('/api/auth/providers');

export interface MfaStatus {
  available: boolean;
  enabled: boolean;
  recovery_codes_left: number;
}
export const getMfa = () => get<MfaStatus>('/api/me/mfa');
export const setupMfa = () => send<{ secret: string; otpauth_url: string }>('POST', '/api/me/mfa/setup', {});
export const enableMfa = (code: string) => send<{ recovery_codes: string[] }>('POST', '/api/me/mfa/enable', { code });
export const disableMfa = (password: string, code: string) => send('POST', '/api/me/mfa/disable', { password, code });
