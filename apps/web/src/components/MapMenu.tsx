import React, { useEffect } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useLanguage, tx } from '../i18n'
import { useAuth } from '../auth'
import { useTheme } from '../theme'
import { Avatar } from './ui'
import { Building2, FolderOpen, Home, LogOut, Moon, Sun, Users } from 'lucide-react'

// Same icons as the portal navigation (PortalLayout).
const ICON = { size: 20, strokeWidth: 1.75 } as const

interface MapNavItem {
  to: string
  label: string
  icon: React.ReactNode
  end?: boolean
}

const getNavItems = (
  t: (key: import('../i18n/translations').TranslationKey) => string
): MapNavItem[] => [
  { to: '/', label: t('nav.home'), icon: <Home {...ICON} />, end: true },
  { to: '/catalogue', label: t('nav.catalogue'), icon: <FolderOpen {...ICON} /> },
  { to: '/teams', label: t('nav.teams'), icon: <Users {...ICON} /> },
  { to: '/organization', label: t('nav.organization'), icon: <Building2 {...ICON} /> }
]

/**
 * The portal links, theme and sign out. It opens from the menu button next to the
 * Map Studio icon, on every screen size, and the app closes it when another panel opens.
 */
export const MapMenu: React.FC<{
  open: boolean
  onClose: () => void
  onBeforeNavigate?: () => boolean | Promise<boolean>
}> = ({ open, onClose, onBeforeNavigate }) => {
  const navigate = useNavigate()
  const { t } = useLanguage()
  const { user, logout } = useAuth()
  const { theme, setMode } = useTheme()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  const themeLabel =
    theme === 'dark' ? tx('Tema terang', 'Light theme') : tx('Tema gelap', 'Dark theme')

  return (
    <>
      {/* Tap outside the menu to close it */}
      <div className="map-menu-backdrop" onClick={onClose} aria-hidden />
      <nav className="map-menu" aria-label={t('nav.expandMenu')}>
        <div className="map-nav-links">
          {getNavItems(t).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `map-nav-link ${isActive ? 'active' : ''}`}
              onClick={(e) => {
                onClose()
                const r = onBeforeNavigate?.()
                if (r === undefined || r === true) return
                e.preventDefault()
                if (r !== false) void r.then((ok) => ok && navigate(item.to))
              }}
              title={item.label}
            >
              <span className="map-nav-icon">{item.icon}</span>
              <span className="map-nav-label">{item.label}</span>
            </NavLink>
          ))}
        </div>

        <div className="map-nav-footer">
          {user && (
            <div className="map-menu-user" title={user.name}>
              {user.avatar ? (
                <img className="map-menu-avatar" src={user.avatar} alt="" />
              ) : (
                <Avatar name={user.name} size={32} />
              )}
              <strong>{user.name}</strong>
            </div>
          )}
          <button
            className="map-nav-link"
            onClick={() => setMode(theme === 'dark' ? 'light' : 'dark')}
            title={themeLabel}
          >
            <span className="map-nav-icon">
              {theme === 'dark' ? (
                <Sun size={18} strokeWidth={1.75} />
              ) : (
                <Moon size={18} strokeWidth={1.75} />
              )}
            </span>
            <span className="map-nav-label">{themeLabel}</span>
          </button>
          <button className="map-nav-link map-nav-exit" onClick={logout} title={t('nav.logout')}>
            <span className="map-nav-icon">
              <LogOut {...ICON} />
            </span>
            <span className="map-nav-label">{t('nav.logout')}</span>
          </button>
        </div>
      </nav>
    </>
  )
}
