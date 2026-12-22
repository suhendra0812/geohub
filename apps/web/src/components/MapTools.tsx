// Map tools in the top bar of Map Studio, beside Save: bookmarks, basemap, screenshot and
// measuring. A row of icons on a wide screen, one button with a menu on a phone.
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bookmark,
  Camera,
  Check,
  LayoutGrid,
  MapPin,
  Pentagon,
  Ruler,
  Wrench
} from 'lucide-react'
import type { BasemapOption, MeasurementMode, SpatialBookmark } from '../types/map'
import { BASEMAPS } from '../services/basemaps'
import { useMobile } from '../lib/useMobile'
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

export interface MapToolsProps {
  currentBasemap: BasemapOption
  onSelectBasemap: (basemap: BasemapOption) => void
  onSelectBookmark: (bookmark: SpatialBookmark) => void
  onExportScreenshot: () => void
  measurementMode: MeasurementMode
  onSetMeasurementMode: (mode: MeasurementMode) => void
}

type Menu = 'tools' | 'bookmarks' | 'basemap'

const I = { size: 17, strokeWidth: 1.75 } as const

export function MapTools(p: MapToolsProps) {
  const { t } = useLanguage()
  const mobile = useMobile()
  const [menu, setMenu] = useState<Menu | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setMenu(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null)
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', key)
    }
  }, [menu])

  const measure = (mode: 'distance' | 'area') => {
    p.onSetMeasurementMode(p.measurementMode === mode ? 'none' : mode)
    setMenu(null)
  }
  const tools = [
    {
      key: 'bookmarks',
      title: t('navbar.bookmarks'),
      label: t('navbar.bookmarks'),
      icon: <Bookmark {...I} />,
      active: menu === 'bookmarks',
      run: () => setMenu(menu === 'bookmarks' ? null : 'bookmarks')
    },
    {
      key: 'basemap',
      title: t('navbar.basemap', { name: p.currentBasemap.name }),
      label: t('navbar.basemap', { name: p.currentBasemap.name }),
      icon: <LayoutGrid {...I} />,
      active: menu === 'basemap',
      run: () => setMenu(menu === 'basemap' ? null : 'basemap')
    },
    {
      key: 'screenshot',
      title: t('navbar.screenshotTitle'),
      label: tx('Tangkapan layar', 'Screenshot'),
      icon: <Camera {...I} />,
      active: false,
      run: () => {
        p.onExportScreenshot()
        setMenu(null)
      }
    },
    {
      key: 'distance',
      title: t('tools.distanceTitle'),
      label: tx('Ukur jarak', 'Measure distance'),
      icon: <Ruler {...I} />,
      active: p.measurementMode === 'distance',
      run: () => measure('distance')
    },
    {
      key: 'area',
      title: t('tools.areaTitle'),
      label: tx('Ukur luas', 'Measure area'),
      icon: <Pentagon {...I} />,
      active: p.measurementMode === 'area',
      run: () => measure('area')
    }
  ]

  const header = (text: string) => (
    <div className="dropdown-header">
      {mobile && (
        <button
          type="button"
          className="map-tools-back"
          onClick={() => setMenu('tools')}
          aria-label={tx('Kembali', 'Back')}
        >
          <ArrowLeft size={15} strokeWidth={1.75} />
        </button>
      )}
      {text}
    </div>
  )

  return (
    <div className="map-tools" ref={box}>
      {mobile ? (
        <button
          type="button"
          className={`map-tools-btn ${menu || p.measurementMode !== 'none' ? 'active' : ''}`}
          onClick={() => setMenu(menu ? null : 'tools')}
          aria-expanded={!!menu}
          title={tx('Alat peta', 'Map tools')}
          aria-label={tx('Alat peta', 'Map tools')}
        >
          <Wrench {...I} />
        </button>
      ) : (
        tools.map((tool) => (
          <button
            key={tool.key}
            type="button"
            className={`map-tools-btn ${tool.active ? 'active' : ''}`}
            onClick={tool.run}
            title={tool.title}
            aria-label={tool.title}
            aria-pressed={tool.active}
          >
            {tool.icon}
          </button>
        ))
      )}

      {menu === 'tools' && (
        <div className="map-tools-menu" role="menu">
          {tools.map((tool) => (
            <button
              key={tool.key}
              type="button"
              role="menuitem"
              className={`dropdown-item ${tool.active ? 'active' : ''}`}
              onClick={tool.run}
            >
              {tool.icon}
              <span>{tool.label}</span>
            </button>
          ))}
        </div>
      )}
      {menu === 'bookmarks' && (
        <div className="map-tools-menu" role="menu">
          {header(t('navbar.navigateTo'))}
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
              <MapPin size={14} strokeWidth={1.75} />
              <span className="bm-name">{bm.name}</span>
            </button>
          ))}
        </div>
      )}
      {menu === 'basemap' && (
        <div className="map-tools-menu wide" role="menu">
          {header(t('navbar.chooseBasemap'))}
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
              <div className="basemap-color-pill" style={{ backgroundColor: bm.previewColor }} />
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
    </div>
  )
}
