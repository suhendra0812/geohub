import React, { useState, useRef, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { fetchNotifications, PORTAL_APPS } from "../services/api";
import { can } from "../types/portal";
import { useLanguage } from '../i18n';
import { useAuth } from '../auth';

export function PortalLayout({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { logout, user, offline } = useAuth();
  const [isAppLauncherOpen, setIsAppLauncherOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [notifCount, setNotifCount] = useState(0);
  const launcherRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchNotifications().then(p => setNotifCount(p.count)).catch(() => {});
  }, []);

  const currentUser = user ?? { name: '', username: '', accessLevel: 'member' as const, organization: '' };

  // Close dropdowns when clicking outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (launcherRef.current && !launcherRef.current.contains(e.target as Node)) {
        setIsAppLauncherOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div className="portal-root">
      {/* ── Top Header ── */}
      <header className="portal-header">
        {/* Left: Logo + Brand */}
        <div className="portal-header-left">
          <button
            className="portal-mobile-nav-toggle"
            onClick={() => setIsMobileNavOpen(!isMobileNavOpen)}
            aria-label={t('nav.toggleNav')}
          >
            ☰
          </button>
          <NavLink to="/" className="portal-logo">
            <span className="portal-logo-icon">🌐</span>
            <span className="portal-logo-text">GeoHub</span>
          </NavLink>
        </div>

        {/* Center: Primary Navigation */}
        <nav className={`portal-nav ${isMobileNavOpen ? 'portal-nav--open' : ''}`}>
          <NavLink
            to="/"
            end
            className={({ isActive }) => `portal-nav-link ${isActive ? 'portal-nav-link--active' : ''}`}
            onClick={() => setIsMobileNavOpen(false)}
          >
            {t('nav.home')}
          </NavLink>
          <NavLink
            to="/workspace"
            className={({ isActive }) => `portal-nav-link ${isActive ? 'portal-nav-link--active' : ''}`}
            onClick={() => setIsMobileNavOpen(false)}
          >
            {t('nav.workspace')}
          </NavLink>
          <NavLink
            to="/teams"
            className={({ isActive }) => `portal-nav-link ${isActive ? 'portal-nav-link--active' : ''}`}
            onClick={() => setIsMobileNavOpen(false)}
          >
            {t('nav.teams')}
          </NavLink>
          <NavLink
            to="/organization"
            className={({ isActive }) => `portal-nav-link ${isActive ? 'portal-nav-link--active' : ''}`}
            onClick={() => setIsMobileNavOpen(false)}
          >
            {t("nav.organization")}
          </NavLink>
          {can(user, "users:admin") && (
            <NavLink
              to="/admin"
              className={({ isActive }) => `portal-nav-link ${isActive ? "portal-nav-link--active" : ""}`}
              onClick={() => setIsMobileNavOpen(false)}
            >
              Admin
            </NavLink>
          )}
        </nav>

        {/* Right: Actions */}
        <div className="portal-header-right">
          {/* App Launcher / Waffle Menu */}
          <div className="portal-app-launcher" ref={launcherRef}>
            <button
              className={`portal-icon-btn ${isAppLauncherOpen ? 'portal-icon-btn--active' : ''}`}
              onClick={() => { setIsAppLauncherOpen(!isAppLauncherOpen); setIsUserMenuOpen(false); }}
              title={t('nav.launcher')}
              aria-label={t('nav.launcher')}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
                <rect x="1" y="1" width="5" height="5" rx="1" />
                <rect x="7.5" y="1" width="5" height="5" rx="1" />
                <rect x="14" y="1" width="5" height="5" rx="1" />
                <rect x="1" y="7.5" width="5" height="5" rx="1" />
                <rect x="7.5" y="7.5" width="5" height="5" rx="1" />
                <rect x="14" y="7.5" width="5" height="5" rx="1" />
                <rect x="1" y="14" width="5" height="5" rx="1" />
                <rect x="7.5" y="14" width="5" height="5" rx="1" />
                <rect x="14" y="14" width="5" height="5" rx="1" />
              </svg>
            </button>

            {isAppLauncherOpen && (
              <div className="app-launcher-panel">
                <div className="app-launcher-header">
                  <span>{t('nav.launcher')}</span>
                </div>
                <div className="app-launcher-grid">
                  {PORTAL_APPS.map(app => (
                    <button
                      key={app.id}
                      className="app-launcher-card"
                      onClick={() => {
                        navigate(app.route);
                        setIsAppLauncherOpen(false);
                      }}
                    >
                      <div className="app-launcher-icon" style={{ background: app.color + '22', color: app.color }}>
                        <span>{app.icon}</span>
                      </div>
                      <div className="app-launcher-info">
                        <span className="app-launcher-name">{app.name}</span>
                        <span className="app-launcher-desc">{t('apps.desc.' + app.id)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Notification Bell */}
          <button className="portal-icon-btn" title={t('nav.notifications')} aria-label={t('nav.notifications')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {notifCount > 0 && <span className="portal-notif-badge">{notifCount}</span>}
          </button>

          {/* User Avatar Menu */}
          <div className="portal-user-menu" ref={userMenuRef}>
            <button
              className="portal-avatar-btn"
              onClick={() => { setIsUserMenuOpen(!isUserMenuOpen); setIsAppLauncherOpen(false); }}
              title={currentUser.name}
              aria-label={t('nav.profileMenu')}
            >
              <div className="portal-avatar">
                {currentUser.name.charAt(0).toUpperCase()}
              </div>
            </button>

            {isUserMenuOpen && (
              <div className="user-menu-panel">
                <div className="user-menu-profile">
                  <div className="user-menu-avatar-lg">
                    {currentUser.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="user-menu-info">
                    <span className="user-menu-name">{currentUser.name}</span>
                    <span className="user-menu-username">@{currentUser.username}</span>
                    <span className={`user-menu-role user-role--${currentUser.accessLevel}`}>
                      {t('accessLevel.' + currentUser.accessLevel)}
                    </span>
                  </div>
                </div>
                <div className="user-menu-org">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                    <polyline points="9 22 9 12 15 12 15 22" />
                  </svg>
                  <span>{currentUser.organization}</span>
                </div>
                <div className="user-menu-divider" />
                <NavLink to="/organization" className="user-menu-item" onClick={() => setIsUserMenuOpen(false)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M20 21a8 8 0 1 0-16 0" />
                  </svg>
                  {t('nav.settings')}
                </NavLink>
                <NavLink to="/settings/security" className="user-menu-item" onClick={() => setIsUserMenuOpen(false)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  Keamanan &amp; API key
                </NavLink>
                <button className="user-menu-item user-menu-item--danger" onClick={logout}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                  {t('nav.logout')}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {offline && <div className="offline-banner">Mode offline — data dari cache perangkat. Perubahan akan disinkronkan saat online.</div>}
      {/* ── Page Content ── */}
      <main className="portal-content">
        {children}
      </main>
    </div>
  );
}
