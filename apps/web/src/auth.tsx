import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  cachedProfile,
  login as apiLogin,
  verifyMfa as apiVerifyMfa,
  logout as apiLogout,
  restoreSession,
  LoginPayload,
  MfaChallenge,
  needsMfa
} from './services/api'
import { isSessionEnded, onRefresh } from './services/api/http'
import { mapUser } from './services/api/auth'
import { UserProfile } from './types/portal'
import { tx } from './i18n'

interface AuthContextValue {
  user: UserProfile | null
  loading: boolean
  /** True when the user was restored from cache because the network is down. */
  offline: boolean
  /** Resolves with an MfaChallenge when the account asks for a second step; finish it with `verifyMfa`. */
  login: (username: string, password: string) => Promise<LoginPayload | MfaChallenge>
  verifyMfa: (mfaToken: string, code: string) => Promise<LoginPayload>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)

  // Restore the session from the HttpOnly refresh cookie on load.
  useEffect(() => {
    let cancelled = false
    restoreSession()
      .then((u) => {
        if (cancelled) return
        if (u) {
          setUser(u)
          setOffline(false)
        } else if (!isSessionEnded() && cachedProfile()) {
          // Server not reached (offline or a dead connection): open from cache; queued edits sync later.
          setUser(cachedProfile())
          setOffline(true)
        }
      })
      .catch(() => {
        if (!cancelled && cachedProfile()) {
          setUser(cachedProfile())
          setOffline(true)
        }
      })
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const off = onRefresh((payload) => {
      if (!payload?.user) return
      setUser(mapUser(payload.user as Record<string, unknown>))
      setOffline(false)
    })
    const onUnauthorized = () => {
      if (navigator.onLine) setUser(null)
    }
    const onOnline = () => {
      if (offline) restoreSession().then((u) => u && (setUser(u), setOffline(false)))
    }
    window.addEventListener('geohub:unauthorized', onUnauthorized)
    window.addEventListener('online', onOnline)
    return () => {
      off()
      window.removeEventListener('geohub:unauthorized', onUnauthorized)
      window.removeEventListener('online', onOnline)
    }
  }, [offline])

  const login = useCallback(async (username: string, password: string) => {
    const payload = await apiLogin(username, password)
    if (needsMfa(payload)) return payload
    setUser(payload.user)
    setOffline(false)
    return payload
  }, [])

  const verifyMfa = useCallback(async (mfaToken: string, code: string) => {
    const payload = await apiVerifyMfa(mfaToken, code)
    setUser(payload.user)
    setOffline(false)
    return payload
  }, [])

  const logout = useCallback(async () => {
    await apiLogout()
    setUser(null)
  }, [])

  const value = useMemo(
    () => ({ user, loading, offline, login, verifyMfa, logout }),
    [user, loading, offline, login, verifyMfa, logout]
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    if (!loading && !user)
      navigate(`/login?next=${encodeURIComponent(location.pathname)}`, { replace: true })
  }, [loading, user, navigate, location.pathname])

  if (loading) {
    return <div className="app-loading">{tx('Memuat…', 'Loading…')}</div>
  }
  if (!user) return null
  return <>{children}</>
}
