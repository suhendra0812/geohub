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

export function isTokenExpired(token?: string | null): boolean {
  const value = token ?? getToken();
  if (!value) return true;
  try {
    const [, payloadB64] = value.split('.');
    if (!payloadB64) return true;
    const base64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64));
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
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

export async function get<T>(path: string): Promise<T> {
  return request<T>(path);
}

export async function getJson(path: string): Promise<unknown> {
  return get(path);
}

export { BASE };
