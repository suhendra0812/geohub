import React, { useEffect, useRef, useState, type CSSProperties } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import {
  Bell,
  Building2,
  FolderOpen,
  Home,
  KeyRound,
  LayoutGrid,
  LogOut,
  Menu,
  Shield,
  UserCog,
  Users,
  WifiOff,
  X
} from 'lucide-react'
import {
  fetchNotifications,
  markNotificationsRead,
  PORTAL_APPS,
  type NotificationItem
} from '../services/api'
import { can } from '../types/portal'
import { useLanguage, tx } from '../i18n'
import { useAuth } from '../auth'
import { ThemeToggle } from '../theme'
import { APP_ICONS, appColor, Avatar, Logo, timeAgo } from '../components/ui'
import { useBranding } from '../branding'
import { GlobalSearch } from '../components/GlobalSearch'

type Panel = 'apps' | 'notif' | 'user' | null

function useOutside(ref: React.RefObject<HTMLElement>, onOut: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOut()
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onOut()
    document.addEventListener('mousedown', h)
    document.addEventListener('keydown', k)
    return () => {
      document.removeEventListener('mousedown', h)
      document.removeEventListener('keydown', k)
    }
  }, [ref, onOut])
}

export function PortalLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate()
  const { t, lang } = useLanguage()
  const { logout, user, offline } = useAuth()
  const { appName } = useBranding()
  const [panel, setPanel] = useState<Panel>(null)
  const [mobileNav, setMobileNav] = useState(false)
  const [notifs, setNotifs] = useState<NotificationItem[]>([])
  const actionsRef = useRef<HTMLDivElement>(null)
  useOutside(actionsRef, () => setPanel(null))

  useEffect(() => {
    fetchNotifications()
      .then((p) => setNotifs(p.items))
      .catch(() => {})
  }, [])
  const unread = notifs.filter((n) => !n.read).length

  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p))
  const go = (path: string) => {
    setPanel(null)
    setMobileNav(false)
    navigate(path)
  }

  const nav = [
    { to: '/', label: t('nav.home'), icon: Home, end: true },
    { to: '/catalogue', label: t('nav.catalogue'), icon: FolderOpen },
    { to: '/teams', label: t('nav.teams'), icon: Users },
    { to: '/organization', label: t('nav.organization'), icon: Building2 },
    ...(can(user, 'users:admin') ? [{ to: '/admin', label: 'Admin', icon: Shield }] : [])
  ]

  return (
    <div className="shell">
      <header className="shell-header">
        <div className="shell-left">
          <button
            className="ui-icon-btn shell-burger"
            onClick={() => setMobileNav((v) => !v)}
            aria-label={t('nav.toggleNav')}
          >
            {mobileNav ? <X size={18} strokeWidth={1.75} /> : <Menu size={18} strokeWidth={1.75} />}
          </button>
          <NavLink to="/" className="shell-brand" aria-label={appName}>
            <Logo />
          </NavLink>
        </div>

        <nav className={`shell-nav ${mobileNav ? 'open' : ''}`}>
          {nav.map(({ to, label, icon: I, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
              onClick={() => setMobileNav(false)}
            >
              <I size={16} strokeWidth={1.75} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="shell-actions" ref={actionsRef}>
          <GlobalSearch pages={nav} />

          <div className="shell-pop-anchor">
            <button
              className={`ui-icon-btn ${panel === 'apps' ? 'active' : ''}`}
              onClick={() => toggle('apps')}
              title={t('nav.launcher')}
              aria-label={t('nav.launcher')}
            >
              <LayoutGrid size={18} strokeWidth={1.75} />
            </button>
            {panel === 'apps' && (
              <div className="shell-pop shell-pop--apps">
                <div className="shell-pop-title">{t('nav.launcher')}</div>
                {PORTAL_APPS.map((app) => {
                  const I = APP_ICONS[app.id] ?? LayoutGrid
                  return (
                    <button key={app.id} className="shell-app" onClick={() => go(app.route)}>
                      <span
                        className="ui-icon-box type"
                        style={{ '--type': appColor(app.id) } as CSSProperties}
                      >
                        <I size={18} strokeWidth={1.75} />
                      </span>
                      <span>
                        <span className="shell-app-name">{app.name}</span>
                        <span className="shell-app-desc">{t('apps.desc.' + app.id)}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="shell-pop-anchor">
            <button
              className={`ui-icon-btn ${panel === 'notif' ? 'active' : ''}`}
              onClick={() => {
                toggle('notif')
                if (unread)
                  markNotificationsRead()
                    .then(() => setNotifs((n) => n.map((x) => ({ ...x, read: true }))))
                    .catch(() => {})
              }}
              title={t('nav.notifications')}
              aria-label={t('nav.notifications')}
            >
              <Bell size={18} strokeWidth={1.75} />
              {unread > 0 && <span className="shell-dot" />}
            </button>
            {panel === 'notif' && (
              <div className="shell-pop shell-pop--notif">
                <div className="shell-pop-title">{t('nav.notifications')}</div>
                {notifs.length === 0 && (
                  <div className="shell-pop-empty">
                    {tx('Belum ada notifikasi.', 'No notifications yet.')}
                  </div>
                )}
                {notifs.slice(0, 12).map((n) => (
                  <button
                    key={n.id}
                    className={`shell-notif ${n.read ? '' : 'unread'}`}
                    onClick={() => n.link && go(n.link)}
                  >
                    <span className="shell-notif-msg">{n.message}</span>
                    <span className="shell-notif-time">{timeAgo(n.created_at, lang)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="shell-pop-anchor">
            <button
              className="shell-avatar-btn"
              onClick={() => toggle('user')}
              aria-label={t('nav.profileMenu')}
              title={user?.name}
            >
              <Avatar name={user?.name ?? ''} size={30} />
            </button>
            {panel === 'user' && (
              <div className="shell-pop shell-pop--user">
                <div className="shell-user">
                  <Avatar name={user?.name ?? ''} size={40} />
                  <div>
                    <div className="shell-user-name">{user?.name}</div>
                    <div className="shell-user-sub">@{user?.username}</div>
                  </div>
                </div>
                <div className="shell-user-meta">
                  <span className="ui-badge">
                    {t('accessLevel.' + (user?.accessLevel ?? 'member'))}
                  </span>
                  <span className="shell-user-org">
                    <Building2 size={13} strokeWidth={1.75} /> {user?.organization}
                  </span>
                </div>
                <div className="shell-pop-sep" />
                <button className="shell-menu-item" onClick={() => go('/organization')}>
                  <UserCog size={16} strokeWidth={1.75} /> {t('nav.settings')}
                </button>
                <button className="shell-menu-item" onClick={() => go('/settings/security')}>
                  <KeyRound size={16} strokeWidth={1.75} /> Keamanan &amp; API key
                </button>
                <div className="shell-menu-theme">
                  <span>{tx('Tema', 'Theme')}</span>
                  <ThemeToggle />
                </div>
                <div className="shell-pop-sep" />
                <button className="shell-menu-item danger" onClick={() => void logout()}>
                  <LogOut size={16} strokeWidth={1.75} /> {t('nav.logout')}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {offline && (
        <div className="offline-banner">
          <WifiOff size={14} strokeWidth={1.75} />{' '}
          {tx(
            'Mode offline — data dari cache perangkat. Perubahan disinkronkan saat online.',
            "Offline mode — data from the device cache. Changes sync when you're back online."
          )}
        </div>
      )}

      <main className="shell-main">{children}</main>
    </div>
  )
}
