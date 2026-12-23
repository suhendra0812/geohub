// HTTP client for the GeoHub API.
//
// Security model: the short-lived access token lives only in memory (never in
// localStorage, so XSS cannot exfiltrate a long-lived credential). The refresh
// token is an HttpOnly cookie scoped to /api/auth; on a 401 we refresh once
// (single-flight) and retry.

const BASE = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/+$/, '')

let accessToken: string | null = null
let refreshing: Promise<boolean> | null = null

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message)
  }
}

export function getToken(): string | null {
  return accessToken
}

export function setToken(token: string | null): void {
  accessToken = token
  if (token) sessionEnded = false
}

export function clearToken(): void {
  accessToken = null
  // A renewal from before signing out says nothing about the session after it.
  refreshing = null
}

/** Kept for API compatibility; tokens are refreshed transparently. */
export function isTokenExpired(token?: string | null): boolean {
  const value = token ?? accessToken
  if (!value) return true
  try {
    const payload = JSON.parse(atob(value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()
  } catch {
    return true
  }
}

type RefreshListener = (payload: Record<string, unknown> | null) => void
const refreshListeners = new Set<RefreshListener>()
export function onRefresh(fn: RefreshListener): () => void {
  refreshListeners.add(fn)
  return () => refreshListeners.delete(fn)
}

/** The server refused to renew the session, as opposed to not being reached. */
let sessionEnded = false
export const isSessionEnded = () => sessionEnded

/** Exchange the refresh cookie for a new access token. */
export function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    const current = (async () => {
      try {
        const res = await fetch(`${BASE}/api/auth/refresh`, {
          method: 'POST',
          credentials: 'include'
        })
        if (!res.ok) {
          accessToken = null
          sessionEnded = res.status === 401 || res.status === 403
          refreshListeners.forEach((l) => l(null))
          return false
        }
        const body = (await res.json()) as Record<string, unknown>
        accessToken = String(body.access_token)
        sessionEnded = false
        refreshListeners.forEach((l) => l(body))
        return true
      } catch {
        // Network failure (offline): keep state, caller decides.
        return false
      } finally {
        setTimeout(() => {
          if (refreshing === current) refreshing = null
        }, 0)
      }
    })()
    refreshing = current
  }
  return refreshing
}

async function parseError(res: Response, path: string): Promise<ApiError> {
  let code = 'error'
  let message = `API ${res.status} on ${path}`
  try {
    const body = await res.json()
    if (body?.error) {
      code = body.error.code ?? code
      message = body.error.message ?? message
    }
  } catch {
    /* non-JSON error */
  }
  return new ApiError(res.status, code, message)
}

export async function raw(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers)
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
  const res = await fetch(`${BASE}${path}`, { ...init, headers, credentials: 'include' })
  if (res.status === 401 && retry && !path.startsWith('/api/auth/')) {
    if (await refreshSession()) return raw(path, init, false)
    // A lost connection must not sign anyone out: open forms would go with it.
    if (sessionEnded) window.dispatchEvent(new Event('geohub:unauthorized'))
  }
  return res
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await raw(path, init)
  if (!res.ok) throw await parseError(res, path)
  if (res.status === 204) return undefined as T
  return res.json()
}

export async function get<T>(path: string): Promise<T> {
  return request<T>(path)
}

export async function getJson(path: string): Promise<unknown> {
  return get(path)
}

export const send = <T>(method: string, path: string, body?: unknown) =>
  request<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })

/** Append the access token for URLs consumed by MapLibre / <img> (GET only). */
export function withToken(url: string): string {
  if (!accessToken) return url
  return `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(accessToken)}`
}

export { BASE }
