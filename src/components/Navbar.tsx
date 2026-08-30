import React, { useState } from 'react';
import { BasemapOption, SpatialBookmark } from '../types/geoportal';
import { BASEMAPS } from '../services/basemaps';
import { useLanguage } from '../i18n';

interface NavbarProps {
  currentBasemap: BasemapOption;
  onSelectBasemap: (basemap: BasemapOption) => void;
  activeLayerCount: number;
  totalFeatureCount: number;
  onSelectBookmark: (bookmark: SpatialBookmark) => void;
  onExportProject: () => void;
  onExportScreenshot: () => void;
  onToggleAttributeTable: () => void;
  isAttributeTableOpen: boolean;
  backendHealthy: boolean;
}

const BOOKMARKS: SpatialBookmark[] = [
  { id: 'indonesia-ikn', name: 'Nusantara (IKN)', flag: '🇮🇩', center: [116.75, -1.05], zoom: 10.5, pitch: 45, bearing: -15 },
  { id: 'indonesia-jakarta', name: 'Jakarta Metropole', flag: '🇮🇩', center: [106.8456, -6.2088], zoom: 11, pitch: 30, bearing: 0 },
  { id: 'indonesia-bali', name: 'Bali Island', flag: '🇮🇩', center: [115.1889, -8.4095], zoom: 9.5, pitch: 20, bearing: 0 },
  { id: 'southeast-asia', name: 'Southeast Asia (ASEAN)', flag: '🌏', center: [115.0, 2.0], zoom: 4.8, pitch: 0, bearing: 0 },
  { id: 'tokyo-japan', name: 'Tokyo Bay', flag: '🇯🇵', center: [139.6917, 35.6895], zoom: 10.5, pitch: 35, bearing: 10 },
  { id: 'europe', name: 'Europe', flag: '🇪🇺', center: [10.0, 50.0], zoom: 4.2, pitch: 0, bearing: 0 },
  { id: 'north-america', name: 'North America', flag: '🇺🇸', center: [-98.5, 39.8], zoom: 3.8, pitch: 0, bearing: 0 },
  { id: 'global', name: 'Global Overview', flag: '🌍', center: [100.0, 10.0], zoom: 2.2, pitch: 0, bearing: 0 }
];

export const Navbar: React.FC<NavbarProps> = ({
  currentBasemap,
  onSelectBasemap,
  activeLayerCount,
  totalFeatureCount,
  onSelectBookmark,
  onExportProject,
  onExportScreenshot,
  onToggleAttributeTable,
  isAttributeTableOpen,
  backendHealthy
}) => {
  const [showBasemapMenu, setShowBasemapMenu] = useState(false);
  const [showBookmarksMenu, setShowBookmarksMenu] = useState(false);
  const { t } = useLanguage();

  return (
    <header className="geoportal-navbar">
      {/* Left Branding */}
      <div className="navbar-brand">
        <div className="brand-text">
          <div className="brand-title">Map Studio</div>
        </div>
      </div>

      {/* Center Controls: Bookmarks & Basemaps */}
      <div className="navbar-center">
        {/* Bookmarks Dropdown */}
        <div className="nav-dropdown-wrapper">
          <button
            className="nav-btn dropdown-toggle"
            onClick={() => {
              setShowBookmarksMenu(!showBookmarksMenu);
              setShowBasemapMenu(false);
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
            </svg>
            <span>{t('navbar.bookmarks')}</span>
            <span className="caret">▾</span>
          </button>

          {showBookmarksMenu && (
            <div className="dropdown-menu bookmarks-menu" onMouseLeave={() => setShowBookmarksMenu(false)}>
              <div className="dropdown-header">{t('navbar.navigateTo')}</div>
              {BOOKMARKS.map((bm) => (
                <button
                  key={bm.id}
                  className="dropdown-item"
                  onClick={() => {
                    onSelectBookmark(bm);
                    setShowBookmarksMenu(false);
                  }}
                >
                  <span className="bm-flag">{bm.flag}</span>
                  <span className="bm-name">{bm.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Basemap Switcher Dropdown */}
        <div className="nav-dropdown-wrapper">
          <button
            className="nav-btn dropdown-toggle active-basemap-btn"
            onClick={() => {
              setShowBasemapMenu(!showBasemapMenu);
              setShowBookmarksMenu(false);
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="7" height="7"></rect>
              <rect x="14" y="3" width="7" height="7"></rect>
              <rect x="14" y="14" width="7" height="7"></rect>
              <rect x="3" y="14" width="7" height="7"></rect>
            </svg>
            <span>{t('navbar.basemap', { name: currentBasemap.name })}</span>
            <span className="caret">▾</span>
          </button>

          {showBasemapMenu && (
            <div className="dropdown-menu basemap-menu" onMouseLeave={() => setShowBasemapMenu(false)}>
              <div className="dropdown-header">{t('navbar.chooseBasemap')}</div>
              {BASEMAPS.map((bm) => (
                <button
                  key={bm.id}
                  className={`dropdown-item basemap-item ${bm.id === currentBasemap.id ? 'active' : ''}`}
                  onClick={() => {
                    onSelectBasemap(bm);
                    setShowBasemapMenu(false);
                  }}
                >
                  <div className="basemap-color-pill" style={{ backgroundColor: bm.previewColor }}></div>
                  <div className="basemap-item-text">
                    <div className="basemap-item-name">{bm.name}</div>
                    <div className="basemap-item-desc">{bm.description}</div>
                  </div>
                  {bm.id === currentBasemap.id && <span className="checkmark">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Layer Count Stats */}
        <div className="nav-stat-pill" title={t('navbar.statTitle')}>
          <span className="stat-label">{t('navbar.active')}</span>
          <span className="stat-val">{t('navbar.layerCount', { n: activeLayerCount })}</span>
          <span className="stat-sep">•</span>
          <span className="stat-val">{t('navbar.featureCount', { n: totalFeatureCount })}</span>
        </div>
      </div>

      {/* Right Actions */}
      <div className="navbar-right">
        {/* Backend Status Indicator */}
        <div className={`status-indicator ${backendHealthy ? 'online' : 'checking'}`} title={t('navbar.statusTitle', { status: backendHealthy ? t('navbar.statusConnected') : t('navbar.statusConnecting') })}>
          <span className="status-dot"></span>
          <span className="status-text">{backendHealthy ? t('navbar.statusOnline') : t('navbar.statusConnecting')}</span>
        </div>

        {/* Attribute Table Drawer Button */}
        <button
          className={`nav-btn icon-btn ${isAttributeTableOpen ? 'btn-highlight' : ''}`}
          onClick={onToggleAttributeTable}
          title={t('navbar.tableTitle')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18"></path>
          </svg>
          <span>{t('navbar.dataTable')}</span>
        </button>

        {/* Export Screenshot */}
        <button className="nav-btn icon-btn" onClick={onExportScreenshot} title={t('navbar.screenshotTitle')}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
            <circle cx="12" cy="13" r="4"></circle>
          </svg>
          <span>{t('navbar.screenshot')}</span>
        </button>

        {/* Export Map JSON */}
        <button className="nav-btn primary-btn" onClick={onExportProject} title={t('navbar.exportJsonTitle')}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
            <polyline points="17 21 17 13 7 13 7 21"></polyline>
            <polyline points="7 3 7 8 15 8"></polyline>
          </svg>
          <span>{t('navbar.exportJson')}</span>
        </button>
      </div>
    </header>
  );
};
