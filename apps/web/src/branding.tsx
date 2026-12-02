import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { EMPTY_BRANDING, fetchBranding, type Branding } from './services/api/branding';
import { useAuth } from './auth';

export const DEFAULT_APP_NAME = 'GeoHub';
const CACHE_KEY = 'geohub.branding';

interface BrandingCtx {
  branding: Branding;
  /** The app name to show: the organization's, or GeoHub. */
  appName: string;
  /** Replace the branding after an admin saves it, so every screen updates at once. */
  setBranding: (b: Branding) => void;
}

const Ctx = createContext<BrandingCtx>({ branding: EMPTY_BRANDING, appName: DEFAULT_APP_NAME, setBranding: () => {} });

function cached(): Branding {
  try {
    const v = localStorage.getItem(CACHE_KEY);
    return v ? { ...EMPTY_BRANDING, ...(JSON.parse(v) as Partial<Branding>) } : EMPTY_BRANDING;
  } catch {
    return EMPTY_BRANDING;
  }
}

/** Loads the branding (cached for offline use) and keeps the tab title in step. */
export function BrandingProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [branding, setState] = useState<Branding>(cached);

  const setBranding = useCallback((b: Branding) => {
    setState(b);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(b));
    } catch {
      /* storage full or disabled */
    }
  }, []);

  // Signing in can switch to another organization's branding.
  useEffect(() => {
    let live = true;
    fetchBranding()
      .then((b) => live && setBranding(b))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [user?.id, setBranding]);

  const appName = branding.app_name.trim() || DEFAULT_APP_NAME;

  useEffect(() => {
    // Pages that set their own title (published apps) append the app name themselves.
    if (!document.title || document.title === DEFAULT_APP_NAME || document.title === document.documentElement.dataset.appName) {
      document.title = appName;
    }
    document.documentElement.dataset.appName = appName;
  }, [appName]);

  const value = useMemo(() => ({ branding, appName, setBranding }), [branding, appName, setBranding]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBranding(): BrandingCtx {
  return useContext(Ctx);
}
