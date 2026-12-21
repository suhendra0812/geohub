// One map toolbox in the top-left corner of the map: navigation (zoom,
// locate, fullscreen), map (bookmarks, basemap, screenshot) and analysis
// (measure distance/area, 3D, north up, full extent). Closed until the wrench
// button is clicked, on every screen size. Menus and the measurement readout open
// to the right of the toolbox.
import React, { useState } from 'react'
import {
  Bookmark,
  Camera,
  Check,
  Compass,
  Globe,
  LayoutGrid,
  LocateFixed,
  MapPin,
  Maximize,
  Minimize,
  Minus,
  Pentagon,
  Plus,
  Ruler,
  Square,
  Wrench,
  X
} from 'lucide-react'
import type { BasemapOption, MeasurementMode, SpatialBookmark } from '../types/map'
import { BASEMAPS } from '../services/basemaps'
import { useLanguage, tx } from '../i18n'
import '../styles/map-toolbox.css'

const BOOKMARKS: SpatialBookmark[] = [
  {
    id: 'indonesia-ikn',
    name: 'Nusantara (IKN)',
    flag: '🇮🇩',
    center: [116.75, -1.05],
    zoom: 10.5,
    pitch: 45,
    bearing: -15
  },
  {
    id: 'indonesia-jakarta',
    name: 'Jakarta Metropole',
    flag: '🇮🇩',
    center: [106.8456, -6.2088],
    zoom: 11,
    pitch: 30,
    bearing: 0
  },
  {
    id: 'indonesia-bali',
    name: 'Bali Island',
    flag: '🇮🇩',
    center: [115.1889, -8.4095],
    zoom: 9.5,
    pitch: 20,
    bearing: 0
  },
  {
    id: 'southeast-asia',
    name: 'Southeast Asia (ASEAN)',
    flag: '🌏',
    center: [115.0, 2.0],
    zoom: 4.8,
    pitch: 0,
    bearing: 0
  },
  {
    id: 'tokyo-japan',
    name: 'Tokyo Bay',
    flag: '🇯🇵',
    center: [139.6917, 35.6895],
    zoom: 10.5,
    pitch: 35,
    bearing: 10
  },
  {
    id: 'europe',
    name: 'Europe',
    flag: '🇪🇺',
    center: [10.0, 50.0],
    zoom: 4.2,
    pitch: 0,
    bearing: 0
  },
  {
    id: 'north-america',
    name: 'North America',
    flag: '🇺🇸',
    center: [-98.5, 39.8],
    zoom: 3.8,
    pitch: 0,
    bearing: 0
  },
  {
    id: 'global',
    name: 'Global Overview',
    flag: '🌍',
    center: [100.0, 10.0],
    zoom: 2.2,
    pitch: 0,
    bearing: 0
  }
]

export interface MapToolboxProps {
  // navigation
  onZoomIn: () => void
  onZoomOut: () => void
  onLocate: () => void
  onToggleFullscreen: () => void
  isFullscreen: boolean
  // map
  currentBasemap: BasemapOption
  onSelectBasemap: (basemap: BasemapOption) => void
  onSelectBookmark: (bookmark: SpatialBookmark) => void
  onExportScreenshot: () => void
  // analysis
  measurementMode: MeasurementMode
  onSetMeasurementMode: (mode: MeasurementMode) => void
  onClearMeasurement: () => void
  measurementValue?: { distance?: number; area?: number; pointCount: number }
  is3d: boolean
  onToggle3d: () => void
  onResetBearing: () => void
  onResetExtent: () => void
}

const I = { size: 17, strokeWidth: 1.75 } as const

export const MapToolbox: React.FC<MapToolboxProps> = (p) => {
  const { t } = useLanguage()
  const [isOpen, setIsOpen] = useState(false)
  const [menu, setMenu] = useState<'bookmarks' | 'basemap' | null>(null)
  // Menus open beside the column, level with the button that opened them.
  const [menuTop, setMenuTop] = useState(0)
  // Collapsed by default on every screen size; the wrench button opens it.
  const shown = isOpen
  const toggleMenu = (m: 'bookmarks' | 'basemap', el: HTMLElement) => {
    const col = el.closest('.mt-col') as HTMLElement | null
    setMenuTop(el.offsetTop - (col?.scrollTop ?? 0))
    setMenu((cur) => (cur === m ? null : m))
  }

  const btn = (
    key: string,
    title: string,
    icon: React.ReactNode,
    onClick: (el: HTMLElement) => void,
    active = false
  ) => (
    <button
      key={key}
      type="button"
      className={`mt-btn ${key === 'toggle' ? 'mt-toggle' : ''} ${active ? 'active' : ''}`}
      onClick={(e) => onClick(e.currentTarget)}
      title={title}
      aria-label={title}
      aria-pressed={active || undefined}
    >
      {icon}
    </button>
  )

  return (
    <div className="map-toolbox" onMouseLeave={() => setMenu(null)}>
      {/* The show/hide button sits on its own; the tools open to its right */}
      <div className="mt-toggle-box">
        {btn(
          'toggle',
          isOpen
            ? tx('Sembunyikan alat peta', 'Hide map tools')
            : tx('Tampilkan alat peta', 'Show map tools'),
          isOpen ? <X {...I} /> : <Wrench {...I} />,
          () => {
            setIsOpen((v) => !v)
            setMenu(null)
          },
          isOpen
        )}
      </div>

      {shown && (
        <div className="mt-col">
          {btn('zin', tx('Perbesar', 'Zoom in'), <Plus {...I} />, p.onZoomIn)}
          {btn('zout', tx('Perkecil', 'Zoom out'), <Minus {...I} />, p.onZoomOut)}
          {btn('loc', tx('Lokasi saya', 'My location'), <LocateFixed {...I} />, p.onLocate)}
          {btn(
            'fs',
            tx('Layar penuh', 'Fullscreen'),
            p.isFullscreen ? <Minimize {...I} /> : <Maximize {...I} />,
            p.onToggleFullscreen,
            p.isFullscreen
          )}

          <i className="mt-sep" aria-hidden />

          {btn(
            'bm',
            t('navbar.bookmarks'),
            <Bookmark {...I} />,
            (el) => toggleMenu('bookmarks', el),
            menu === 'bookmarks'
          )}
          {btn(
            'base',
            t('navbar.basemap', { name: p.currentBasemap.name }),
            <LayoutGrid {...I} />,
            (el) => toggleMenu('basemap', el),
            menu === 'basemap'
          )}
          {btn('shot', t('navbar.screenshotTitle'), <Camera {...I} />, p.onExportScreenshot)}

          <i className="mt-sep" aria-hidden />

          {btn(
            'dist',
            t('tools.distanceTitle'),
            <Ruler {...I} />,
            () => p.onSetMeasurementMode(p.measurementMode === 'distance' ? 'none' : 'distance'),
            p.measurementMode === 'distance'
          )}
          {btn(
            'area',
            t('tools.areaTitle'),
            <Pentagon {...I} />,
            () => p.onSetMeasurementMode(p.measurementMode === 'area' ? 'none' : 'area'),
            p.measurementMode === 'area'
          )}
          {btn(
            '3d',
            t('tools.pitchTitle'),
            <span className="mt-3d">3D</span>,
            p.onToggle3d,
            p.is3d
          )}
          {btn('north', t('tools.northTitle'), <Compass {...I} />, p.onResetBearing)}
          {btn('extent', t('tools.resetTitle'), <Globe {...I} />, p.onResetExtent)}
        </div>
      )}

      {shown && menu === 'bookmarks' && (
        <div className="map-tool-dropdown mt-menu" role="menu" style={{ marginTop: menuTop }}>
          <div className="dropdown-header">{t('navbar.navigateTo')}</div>
          {BOOKMARKS.map((bm) => (
            <button
              key={bm.id}
              className="dropdown-item"
              role="menuitem"
              onClick={() => {
                p.onSelectBookmark(bm)
                setMenu(null)
              }}
            >
              <span className="bm-flag">
                <MapPin size={14} strokeWidth={1.75} />
              </span>
              <span className="bm-name">{bm.name}</span>
            </button>
          ))}
        </div>
      )}
      {shown && menu === 'basemap' && (
        <div
          className="map-tool-dropdown map-tool-dropdown-basemap mt-menu"
          role="menu"
          style={{ marginTop: menuTop }}
        >
          <div className="dropdown-header">{t('navbar.chooseBasemap')}</div>
          {BASEMAPS.map((bm) => (
            <button
              key={bm.id}
              role="menuitem"
              className={`dropdown-item basemap-item ${bm.id === p.currentBasemap.id ? 'active' : ''}`}
              onClick={() => {
                p.onSelectBasemap(bm)
                setMenu(null)
              }}
            >
              <div
                className="basemap-color-pill"
                style={{ backgroundColor: bm.previewColor }}
              ></div>
              <div className="basemap-item-text">
                <div className="basemap-item-name">{bm.name}</div>
                <div className="basemap-item-desc">{bm.description}</div>
              </div>
              {bm.id === p.currentBasemap.id && (
                <span className="checkmark">
                  <Check size={14} strokeWidth={1.75} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {!menu && p.measurementMode !== 'none' && p.measurementValue && (
        <div className="measurement-readout-card mt-readout">
          <div className="readout-header">
            <span className="readout-title">
              {p.measurementMode === 'distance' ? (
                <>
                  <Ruler size={14} strokeWidth={1.75} /> {t('tools.distanceMeas')}
                </>
              ) : (
                <>
                  <Square size={14} strokeWidth={1.75} /> {t('tools.areaMeas')}
                </>
              )}
            </span>
            <button className="readout-clear-btn" onClick={p.onClearMeasurement}>
              {t('tools.clear')}
            </button>
          </div>
          <div className="readout-content">
            {p.measurementMode === 'distance' && (
              <div className="readout-metric">
                <span className="metric-value">
                  {p.measurementValue.distance !== undefined
                    ? p.measurementValue.distance >= 1
                      ? `${p.measurementValue.distance.toFixed(2)} km`
                      : `${(p.measurementValue.distance * 1000).toFixed(0)} m`
                    : '0 m'}
                </span>
                <span className="metric-points">
                  ({t('tools.pointsPlaced', { n: p.measurementValue.pointCount })})
                </span>
              </div>
            )}
            {p.measurementMode === 'area' && (
              <div className="readout-metric">
                <span className="metric-value">
                  {p.measurementValue.area !== undefined && p.measurementValue.area > 0
                    ? p.measurementValue.area >= 1
                      ? `${p.measurementValue.area.toFixed(2)} km²`
                      : `${(p.measurementValue.area * 100).toFixed(1)} ha`
                    : t('tools.click3Plus')}
                </span>
                <span className="metric-points">
                  ({t('tools.vertices', { n: p.measurementValue.pointCount })})
                </span>
              </div>
            )}
            <div className="readout-hint">{t('tools.hint')}</div>
          </div>
        </div>
      )}
    </div>
  )
}
