import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useLanguage, tx } from '../i18n';
import { useAuth } from '../auth';
import { useTheme } from '../theme';
import { ArrowLeft, Building2, FolderOpen, Home, LogOut, Menu, Moon, Sun, Users } from 'lucide-react';

// Same icons as the portal navigation (PortalLayout).
const ICON = { size: 20, strokeWidth: 1.75 } as const;

interface MapNavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

const getNavItems = (t: (key: import('../i18n/translations').TranslationKey) => string): MapNavItem[] => [
  { to: '/', label: t('nav.home'), icon: <Home {...ICON} />, end: true },
  { to: '/workspace', label: t('nav.workspace'), icon: <FolderOpen {...ICON} /> },
  { to: '/teams', label: t('nav.teams'), icon: <Users {...ICON} /> },
  { to: '/organization', label: t('nav.organization'), icon: <Building2 {...ICON} /> },
];

export const MapNavSidebar: React.FC<{ onBeforeNavigate?: () => boolean | Promise<boolean> }> = ({ onBeforeNavigate }) => {
  const [collapsed, setCollapsed] = useState(true);
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { logout } = useAuth();
  const { theme, setMode } = useTheme();
  const NAV_ITEMS = getNavItems(t);

  return (
    <>
    {/* Floating hamburger toggle — visible on mobile when collapsed */}
    {collapsed && (
      <button
        className="map-nav-floating-toggle"
        onClick={() => setCollapsed(false)}
        title={t('nav.expandMenu')}
        aria-label={t('nav.expandMenu')}
      >
        <Menu size={18} strokeWidth={2} />
      </button>
    )}

    {/* Mobile drawer backdrop: tap outside the menu to close it */}
    {!collapsed && <div className="map-nav-backdrop" onClick={() => setCollapsed(true)} aria-hidden />}

    <nav className={`map-nav-sidebar ${collapsed ? 'collapsed' : 'expanded'}`}>
      {/* Toggle control at the top (always visible) */}
      <div className="map-nav-toggle">
        <button
          className="map-nav-toggle-btn"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? t('nav.expandMenu') : t('nav.collapseMenu')}
          aria-label={collapsed ? t('nav.expandMenu') : t('nav.collapseMenu')}
        >
          {collapsed ? <Menu size={18} strokeWidth={2} /> : <ArrowLeft size={18} strokeWidth={2} />}
        </button>
      </div>

      <div className="map-nav-links">
        {NAV_ITEMS.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `map-nav-link ${isActive ? 'active' : ''}`
            }
            onClick={(e) => {
              setCollapsed(true);
              const r = onBeforeNavigate?.();
              if (r === undefined || r === true) return;
              e.preventDefault();
              if (r !== false) void r.then((ok) => ok && navigate(item.to));
            }}
            title={item.label}
          >
            <span className="map-nav-icon">{item.icon}</span>
            {!collapsed && <span className="map-nav-label">{item.label}</span>}
          </NavLink>
        ))}
      </div>

      {/* Sign Out */}
      <div className="map-nav-footer">
        <button className="map-nav-link" onClick={() => setMode(theme === 'dark' ? 'light' : 'dark')} title={theme === 'dark' ? tx('Tema terang', 'Light theme') : tx('Tema gelap', 'Dark theme')}>
          <span className="map-nav-icon">{theme === 'dark' ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}</span>
          {!collapsed && <span className="map-nav-label">{theme === 'dark' ? tx('Tema terang', 'Light theme') : tx('Tema gelap', 'Dark theme')}</span>}
        </button>
        <button
          className="map-nav-link map-nav-exit"
          onClick={logout}
          title={t('nav.logout')}
        >
          <span className="map-nav-icon"><LogOut {...ICON} /></span>
          {!collapsed && <span className="map-nav-label">{t('nav.logout')}</span>}
        </button>
      </div>
    </nav>
    </>
  );
};
