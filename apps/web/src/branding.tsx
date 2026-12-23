import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import {
  EMPTY_BRANDING,
  brandingAsset,
  fetchBranding,
  type Branding
} from './services/api/branding'
import { useAuth } from './auth'
import { DEFAULT_ACCENT } from './lib/accents'
import { useTheme } from './theme'

export const DEFAULT_APP_NAME = 'GeoHub'
const CACHE_KEY = 'geohub.branding'
const DEFAULT_ICON = '/favicon.svg'

/** public/favicon.svg in the accent color of the page. */
function markIcon(): string {
  const css = getComputedStyle(document.documentElement)
  const color = (name: string) => css.getPropertyValue(name).trim()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="${color('--accent')}"/><g transform="translate(12 12) scale(.78) translate(-12 -12)" fill="none" stroke="${color('--accent-fg')}" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3.5 9h17M3.5 15h17"/></g></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

interface BrandingCtx {
  branding: Branding
  /** The app name to show: the organization's, or GeoHub. */
  appName: string
  /** Replace the branding after an admin saves it, so every screen updates at once. */
  setBranding: (b: Branding) => void
}

const Ctx = createContext<BrandingCtx>({
  branding: EMPTY_BRANDING,
  appName: DEFAULT_APP_NAME,
  setBranding: () => {}
})

function cached(): Branding {
  try {
    const v = localStorage.getItem(CACHE_KEY)
    return v ? { ...EMPTY_BRANDING, ...(JSON.parse(v) as Partial<Branding>) } : EMPTY_BRANDING
  } catch {
    return EMPTY_BRANDING
  }
}

/** Loads the branding (cached for offline use) and keeps the tab title in step. */
export function BrandingProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const { theme } = useTheme()
  const [branding, setState] = useState<Branding>(cached)

  const setBranding = useCallback((b: Branding) => {
    setState(b)
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(b))
    } catch {
      /* storage full or disabled */
    }
  }, [])

  // Signing in can switch to another organization's branding.
  useEffect(() => {
    let live = true
    fetchBranding()
      .then((b) => live && setBranding(b))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [user?.id, setBranding])

  const appName = branding.app_name.trim() || DEFAULT_APP_NAME

  const { environment } = branding
  useEffect(() => {
    const title = environment ? `[${environment}] ${appName}` : appName
    // Pages that set their own title (published apps) append the app name themselves.
    if (
      !document.title ||
      document.title === DEFAULT_APP_NAME ||
      document.title === document.documentElement.dataset.appName
    ) {
      document.title = title
    }
    document.documentElement.dataset.appName = title
  }, [appName, environment])

  const accent = branding.accent || DEFAULT_ACCENT
  useLayoutEffect(() => {
    document.documentElement.dataset.accent = accent
  }, [accent])

  // The tab icon follows the organization's favicon, or the GeoHub mark in the accent color.
  const iconUrl = brandingAsset(branding.favicon_url)
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!link) return
    if (iconUrl) {
      link.removeAttribute('type') // the server sniffs the format; the default is SVG
      link.href = iconUrl
    } else {
      link.type = 'image/svg+xml'
      link.href = accent === DEFAULT_ACCENT ? DEFAULT_ICON : markIcon()
    }
  }, [iconUrl, accent, theme])

  const value = useMemo(
    () => ({ branding, appName, setBranding }),
    [branding, appName, setBranding]
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useBranding(): BrandingCtx {
  return useContext(Ctx)
}
