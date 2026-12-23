// Small, dependency-free UI primitives shared across pages.
// Icons are lucide (single colour, inherit `currentColor`).
import { useState, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import {
  Image as ImageIcon,
  LayoutTemplate,
  ClipboardList,
  Database,
  FileText,
  Globe2,
  Grid3x3,
  LayoutDashboard,
  Lock,
  Building2,
  Map as MapIcon,
  Search,
  Smartphone,
  MapPinned,
  type LucideProps
} from 'lucide-react'
import { tx } from '../../i18n'
import { useBranding } from '../../branding'
import { brandingAsset } from '../../services/api/branding'

export type IconType = ComponentType<LucideProps>

export const ICON = { size: 16, strokeWidth: 1.75 } as const

export const ASSET_ICONS: Record<string, IconType> = {
  map: MapIcon,
  dataset: MapPinned,
  service: Globe2,
  tile: Grid3x3,
  file: FileText,
  app: LayoutDashboard,
  form: ClipboardList,
  datasource: Database,
  raster: ImageIcon,
  field: Smartphone
}

/**
 * What to show for an asset: a data source is a database connection, unless it is an
 * ArcGIS or REST source, which is an external service. Used for the label, the icon and
 * (as `facet` in the API) the type filter.
 */
export function assetFacet(a: { type: string; config?: Record<string, unknown> }): string {
  if (a.type === 'datasource' && (a.config?.kind === 'rest' || a.config?.kind === 'arcgis'))
    return 'service'
  return a.type
}

/** The colour of an asset type, from --type-* in tokens.css. */
export const typeColor = (type: string) => `var(--type-${type}, var(--text-2))`

/** The icon of an asset type in its own colour; `box` puts it on a tinted square. */
export function AssetTypeIcon({
  type,
  size = 18,
  box = false,
  className = ''
}: {
  type: string
  size?: number
  box?: boolean
  className?: string
}) {
  const I = ASSET_ICONS[type] ?? FileText
  if (!box) return <I size={size} strokeWidth={1.75} style={{ color: typeColor(type) }} />
  return (
    <span
      className={`ui-icon-box type ${className}`}
      style={{ '--type': typeColor(type) } as CSSProperties}
    >
      <I size={size} strokeWidth={1.75} />
    </span>
  )
}

export const APP_ICONS: Record<string, IconType> = {
  'map-studio': MapIcon,
  field: Smartphone,
  'app-builder': LayoutTemplate
}

/** An app has the colour of the asset type it makes. */
const APP_TYPES: Record<string, string> = {
  'map-studio': 'map',
  field: 'field',
  'app-builder': 'app'
}
export const appColor = (id: string) => typeColor(APP_TYPES[id] ?? '')

export const ACCESS_ICONS: Record<string, IconType> = {
  private: Lock,
  org: Building2,
  public: Globe2
}

export function AccessBadge({ access, label }: { access: string; label: string }) {
  const I = ACCESS_ICONS[access] ?? Lock
  return (
    <span className={`ui-badge ${access === 'public' ? 'accent' : ''}`}>
      <I size={12} strokeWidth={2} />
      {label}
    </span>
  )
}

/** Which deployment this is; nothing in production. */
export function EnvBadge() {
  const { environment } = useBranding().branding
  if (!environment) return null
  return (
    <span
      className={`ui-env ${environment === 'DEV' ? 'dev' : ''}`}
      title={tx('Bukan lingkungan produksi', 'Not the production environment')}
    >
      {environment}
    </span>
  )
}

export function Logo({ compact = false }: { compact?: boolean }) {
  const { branding, appName } = useBranding()
  const src = brandingAsset(branding.logo_url)
  const [broken, setBroken] = useState<string | null>(null)
  const custom = src && broken !== src
  return (
    <span className="ui-logo">
      {custom ? (
        <img className="ui-logo-img" src={src} alt="" onError={() => setBroken(src)} />
      ) : (
        <span className="ui-logo-mark" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="9" />
            <ellipse cx="12" cy="12" rx="4" ry="9" />
            <path d="M3.5 9h17M3.5 15h17" />
          </svg>
        </span>
      )}
      {!compact && (
        <span className="ui-logo-name">
          {(!custom || branding.show_app_name) && <span className="ui-logo-text">{appName}</span>}
          <EnvBadge />
        </span>
      )}
    </span>
  )
}

export function PageHeader({
  title,
  subtitle,
  actions
}: {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="ui-page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="ui-page-actions">{actions}</div>}
    </header>
  )
}

export function SearchInput({
  value,
  onChange,
  placeholder
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <label className="ui-search">
      <Search size={15} strokeWidth={1.75} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  )
}

export function EmptyState({
  icon: I = Search,
  title,
  children
}: {
  icon?: IconType
  title: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="ui-empty">
      <span className="ui-icon-box lg">
        <I size={20} strokeWidth={1.75} />
      </span>
      <div className="ui-empty-title">{title}</div>
      {children}
    </div>
  )
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span
      className="ui-avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {(name || '?').trim().charAt(0).toUpperCase()}
    </span>
  )
}

export function StatCard({
  icon: I,
  label,
  value,
  hint,
  tone = 'accent'
}: {
  icon: IconType
  label: string
  tone?: 'accent' | 'info' | 'warning'
  value: ReactNode
  hint?: ReactNode
}) {
  return (
    <div className="ui-stat">
      <div>
        <div className="ui-stat-label">{label}</div>
        <div className="ui-stat-value">{value}</div>
        {hint && <div className="ui-stat-hint">{hint}</div>}
      </div>
      <span className={`ui-icon-box ${tone}`}>
        <I size={18} strokeWidth={1.75} />
      </span>
    </div>
  )
}

export function Tabs<T extends string>({
  value,
  onChange,
  items
}: {
  value: T
  onChange: (v: T) => void
  items: { id: T; label: string; icon?: IconType; count?: number }[]
}) {
  return (
    <div className="ui-tabs" role="tablist">
      {items.map(({ id, label, icon: I, count }) => (
        <button
          key={id}
          role="tab"
          aria-selected={value === id}
          className={value === id ? 'active' : ''}
          onClick={() => onChange(id)}
        >
          {I && <I size={15} strokeWidth={1.75} />}
          {label}
          {count !== undefined && <span className="ui-tab-count">{count}</span>}
        </button>
      ))}
    </div>
  )
}

export function timeAgo(iso: string, lang: 'id' | 'en' = 'id'): string {
  if (!iso) return '—'
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  if (s < 60) return rtf.format(-s, 'second')
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute')
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour')
  if (s < 30 * 86400) return rtf.format(-Math.round(s / 86400), 'day')
  return new Date(iso).toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

export function formatBytes(n: number): string {
  if (!n) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`
}
export { Pager, usePages, usePaging } from './Pager'
