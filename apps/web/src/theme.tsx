import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

const KEY = 'geohub_theme'
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

function readMode(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch {
    /* storage unavailable */
  }
  return 'system'
}

const resolve = (m: ThemeMode): ResolvedTheme =>
  m === 'system' ? (media().matches ? 'dark' : 'light') : m

function apply(theme: ResolvedTheme, animate: boolean) {
  const root = document.documentElement
  if (animate) {
    root.classList.add('theme-transition')
    window.setTimeout(() => root.classList.remove('theme-transition'), 250)
  }
  root.dataset.theme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#0f172a' : '#f8fafc')
}

interface ThemeCtx {
  mode: ThemeMode
  theme: ResolvedTheme
  setMode: (m: ThemeMode) => void
}

const Ctx = createContext<ThemeCtx | undefined>(undefined)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readMode)
  const [theme, setTheme] = useState<ResolvedTheme>(() => resolve(readMode()))

  useEffect(() => {
    apply(theme, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (mode !== 'system') return
    const mq = media()
    const onChange = () => {
      const t = mq.matches ? 'dark' : 'light'
      setTheme(t)
      apply(t, true)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [mode])

  const setMode = useCallback((m: ThemeMode) => {
    try {
      localStorage.setItem(KEY, m)
    } catch {
      /* ignore */
    }
    const t = resolve(m)
    setModeState(m)
    setTheme(t)
    apply(t, true)
  }, [])

  const value = useMemo(() => ({ mode, theme, setMode }), [mode, theme, setMode])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTheme(): ThemeCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useTheme must be used within ThemeProvider')
  return c
}

const OPTIONS: { mode: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { mode: 'light', label: 'Terang', Icon: Sun },
  { mode: 'dark', label: 'Gelap', Icon: Moon },
  { mode: 'system', label: 'Ikuti sistem', Icon: Monitor }
]

/** Segmented light / dark / system switch. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { mode, setMode } = useTheme()
  return (
    <div className={`theme-toggle ${className}`} role="radiogroup" aria-label="Tema">
      {OPTIONS.map(({ mode: m, label, Icon }) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          title={label}
          className={mode === m ? 'active' : ''}
          onClick={() => setMode(m)}
        >
          <Icon size={15} strokeWidth={1.75} />
        </button>
      ))}
    </div>
  )
}

/** Single button cycling light ↔ dark (for compact toolbars). */
export function ThemeCycleButton({ className = 'ui-icon-btn' }: { className?: string }) {
  const { theme, setMode } = useTheme()
  const Icon = theme === 'dark' ? Sun : Moon
  return (
    <button
      type="button"
      className={className}
      title={theme === 'dark' ? 'Tema terang' : 'Tema gelap'}
      onClick={() => setMode(theme === 'dark' ? 'light' : 'dark')}
    >
      <Icon size={17} strokeWidth={1.75} />
    </button>
  )
}
