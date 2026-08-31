import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useLanguage } from '../i18n';

const ICON_PROPS = { width: 20, height: 20, viewBox: '0 0 24 24' as const, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

function HomeIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M3 10.5L12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M9.5 21v-6h5v6" />
    </svg>
  );
}

function BoxIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function BuildingIcon() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="2" y="3" width="14" height="18" rx="1" />
      <path d="M16 9h4a2 2 0 0 1 2 2v10" />
      <line x1="6" y1="7" x2="8" y2="7" />
      <line x1="6" y1="11" x2="8" y2="11" />
      <line x1="6" y1="15" x2="8" y2="15" />
      <line x1="12" y1="7" x2="12" y2="7" />
      <line x1="12" y1="11" x2="12" y2="11" />
      <line x1="12" y1="15" x2="12" y2="15" />
    </svg>
  );
}

function ChartIcon() {
  return (
    <svg {...ICON_PROPS}>
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

interface MapNavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

const getNavItems = (t: (key: import('../i18n/translations').TranslationKey) => string): MapNavItem[] => [
  { to: '/', label: t('nav.home'), icon: <HomeIcon />, end: true },
  { to: '/workspace', label: t('nav.workspace'), icon: <BoxIcon /> },
  { to: '/teams', label: t('nav.teams'), icon: <UsersIcon /> },
  { to: '/organization', label: t('nav.organization'), icon: <BuildingIcon /> },
  { to: '/apps/insight-board', label: t('nav.insights'), icon: <ChartIcon /> },
];

export const MapNavSidebar: React.FC = () => {
  const [collapsed, setCollapsed] = useState(true);
  const navigate = useNavigate();
  const { t } = useLanguage();
  const NAV_ITEMS = getNavItems(t);

  return (
    <nav className={`map-nav-sidebar ${collapsed ? 'collapsed' : 'expanded'}`}>
      {/* GeoHub Logo */}
      <div className="map-nav-logo">
        <div className="map-nav-logo-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
            <line x1="8" y1="2" x2="8" y2="18"></line>
            <line x1="16" y1="6" x2="16" y2="22"></line>
          </svg>
        </div>
        {!collapsed && <span className="map-nav-logo-text">GeoHub</span>}
      </div>

      {/* Toggle control always visible */}
      <div className="map-nav-toggle">
        {!collapsed && <span className="map-nav-title">{t('nav.home')}</span>}
        <button
          className="map-nav-toggle-btn"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? t('nav.expandMenu') : t('nav.collapseMenu')}
          aria-label={collapsed ? t('nav.expandMenu') : t('nav.collapseMenu')}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(180deg)', transition: 'transform 0.2s' }}
          >
            <line x1="9" y1="6" x2="15" y2="12" />
            <line x1="15" y1="12" x2="9" y2="18" />
          </svg>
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
            title={item.label}
          >
            <span className="map-nav-icon">{item.icon}</span>
            {!collapsed && <span className="map-nav-label">{item.label}</span>}
          </NavLink>
        ))}
      </div>

      {/* Back to portal */}
      <div className="map-nav-footer">
        <button
          className="map-nav-link map-nav-exit"
          onClick={() => navigate('/')}
          title={t('nav.exitPortal')}
        >
          <span className="map-nav-icon"><LogoutIcon /></span>
          {!collapsed && <span className="map-nav-label">{t('nav.exitPortal')}</span>}
        </button>
      </div>
    </nav>
  );
};
