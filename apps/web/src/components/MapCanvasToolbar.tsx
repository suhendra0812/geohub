import React, { useEffect, useState } from 'react';
import { MapPin, Check } from 'lucide-react';
import { BasemapOption, SpatialBookmark } from '../types/map';
import { BASEMAPS } from '../services/basemaps';
import { useLanguage, tx } from '../i18n';

interface MapCanvasToolbarProps {
  currentBasemap: BasemapOption;
  onSelectBasemap: (basemap: BasemapOption) => void;
  onSelectBookmark: (bookmark: SpatialBookmark) => void;
  onExportScreenshot: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onToggleFullscreen: () => void;
  onLocate: () => void;
  isFullscreen: boolean;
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

export const MapCanvasToolbar: React.FC<MapCanvasToolbarProps> = ({
  currentBasemap,
  onSelectBasemap,
  onSelectBookmark,
  onExportScreenshot,
  onZoomIn,
  onZoomOut,
  onToggleFullscreen,
  onLocate,
  isFullscreen
}) => {
  const [openMenu, setOpenMenu] = useState<'bookmarks' | 'basemap' | null>(null);
  // Widescreen: the toolbox is always shown (no kebab). Smaller screens keep it collapsible.
  const wide = useWidescreen();
  const [isOpen, setIsOpen] = useState(false);
  const shown = wide || isOpen;
  const { t } = useLanguage();

  const toggleMenu = (menu: 'bookmarks' | 'basemap') => {
    setOpenMenu(openMenu === menu ? null : menu);
  };

  return (
    <div className="map-canvas-toolbar">
      {/* Toggle button to show/hide toolbox (hidden on widescreen, where the toolbox is always open) */}
      {!wide && (
      <button
        className={`map-canvas-tool map-canvas-toolbar-toggle ${isOpen ? 'active' : ''}`}
        onClick={() => {
          setIsOpen(!isOpen);
          setOpenMenu(null);
        }}
        title={isOpen ? tx('Sembunyikan toolbox', 'Hide toolbox') : tx('Tampilkan toolbox', 'Show toolbox')}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="1.4" fill="currentColor" />
          <circle cx="12" cy="5" r="1.4" fill="currentColor" />
          <circle cx="12" cy="19" r="1.4" fill="currentColor" />
        </svg>
      </button>
      )}

      {/* Collapsible toolbox */}
      {shown && (
        <div className={`map-canvas-tools-panel ${wide ? 'is-wide' : ''}`}>
          {/* Navigation Controls (custom, replacing built-in Maplibre) */}
          <button className="map-canvas-tool" onClick={onZoomIn} title={tx('Perbesar', tx('Perbesar', 'Zoom In'))}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <button className="map-canvas-tool" onClick={onZoomOut} title={tx('Perkecil', tx('Perkecil', 'Zoom Out'))}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <button className={`map-canvas-tool ${isFullscreen ? 'active' : ''}`} onClick={onToggleFullscreen} title={tx('Layar penuh', tx('Layar penuh', 'Fullscreen'))}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {isFullscreen ? (
                <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"></path>
              ) : (
                <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"></path>
              )}
            </svg>
          </button>
          <button className="map-canvas-tool" onClick={onLocate} title={tx('Lokasi saya', tx('Lokasi saya', 'Find My Location'))}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3"></circle>
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
            </svg>
          </button>

          <div className="map-canvas-tool-divider"></div>

          {/* Bookmarks Dropdown */}
          <div className="map-tool-group">
            <button
              className={`map-canvas-tool ${openMenu === 'bookmarks' ? 'active' : ''}`}
              onClick={() => toggleMenu('bookmarks')}
              title={t('navbar.bookmarks')}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
              </svg>
            </button>
            {openMenu === 'bookmarks' && (
              <div className="map-tool-dropdown" onMouseLeave={() => setOpenMenu(null)}>
                <div className="dropdown-header">{t('navbar.navigateTo')}</div>
                {BOOKMARKS.map((bm) => (
                  <button
                    key={bm.id}
                    className="dropdown-item"
                    onClick={() => {
                      onSelectBookmark(bm);
                      setOpenMenu(null);
                    }}
                  >
                    <span className="bm-flag"><MapPin size={14} strokeWidth={1.75} /></span>
                    <span className="bm-name">{bm.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Basemap Switcher Dropdown */}
          <div className="map-tool-group">
            <button
              className={`map-canvas-tool ${openMenu === 'basemap' ? 'active' : ''}`}
              onClick={() => toggleMenu('basemap')}
              title={t('navbar.basemap', { name: currentBasemap.name })}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7"></rect>
                <rect x="14" y="3" width="7" height="7"></rect>
                <rect x="14" y="14" width="7" height="7"></rect>
                <rect x="3" y="14" width="7" height="7"></rect>
              </svg>
            </button>
            {openMenu === 'basemap' && (
              <div className="map-tool-dropdown map-tool-dropdown-basemap" onMouseLeave={() => setOpenMenu(null)}>
                <div className="dropdown-header">{t('navbar.chooseBasemap')}</div>
                {BASEMAPS.map((bm) => (
                  <button
                    key={bm.id}
                    className={`dropdown-item basemap-item ${bm.id === currentBasemap.id ? 'active' : ''}`}
                    onClick={() => {
                      onSelectBasemap(bm);
                      setOpenMenu(null);
                    }}
                  >
                    <div className="basemap-color-pill" style={{ backgroundColor: bm.previewColor }}></div>
                    <div className="basemap-item-text">
                      <div className="basemap-item-name">{bm.name}</div>
                      <div className="basemap-item-desc">{bm.description}</div>
                    </div>
                    {bm.id === currentBasemap.id && <span className="checkmark"><Check size={14} strokeWidth={1.75} /></span>}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Export Screenshot */}
          <button className="map-canvas-tool" onClick={onExportScreenshot} title={t('navbar.screenshotTitle')}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
              <circle cx="12" cy="13" r="4"></circle>
            </svg>
          </button>
        </div>
      )}
    </div>
  );
};

const WIDE_QUERY = '(min-width: 1280px) and (min-height: 640px)';

/** True on widescreen viewports (≥ 1280 px wide), kept in sync with resizes. */
export function useWidescreen(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE_QUERY);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}
