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
import type { MeasurementMode, SpatialBookmark } from '../types/map'
import { AUTO_BASEMAP_ID, BASEMAPS } from '../services/basemaps'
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
  /** Id of a basemap, or AUTO_BASEMAP_ID. */
  basemapId: string
  onSelectBasemap: (id: string) => void
  onSelectBookmark: (bookmark: SpatialBookmark) => void
  onExportScreenshot: () => void
  measurementMode: MeasurementMode
  onSetMeasurementMode: (mode: MeasurementMode) => void
}

type Menu = 'tools' | 'bookmarks' | 'basemap'

const I = { size: 17, strokeWidth: 1.75 } as const

/** A sketch of a map in the colour of the basemap; half light and half dark for the automatic one. */
function BasemapThumb({ color }: { color: string }) {
  const dark = '#1a1d24'
  const ground = color || '#e0e0e0'
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16))
  const lines = (r * 299 + g * 587 + b * 114) / 1000 < 128 ? '#ffffff' : '#0f172a'
  return (
    <svg viewBox="0 0 120 60" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="120" height="60" fill={ground} />
      {!color && <path d="M74 0H120V60H46Z" fill={dark} />}
      <g fill="none" stroke={color ? lines : '#94a3b8'} strokeOpacity={color ? 0.28 : 0.7}>
        <path d="M-4 44C24 30 44 52 70 34S108 20 126 24" strokeWidth="5" />
        <path d="M30 -4 42 64M84 -4 76 64M-4 16 126 6" strokeWidth="2" />
      </g>
    </svg>
  )
}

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

  const basemaps = [
    {
      id: AUTO_BASEMAP_ID,
      name: tx('Otomatis (tema)', 'Automatic (theme)'),
      description: tx(
        'Terang di tema terang, gelap di tema gelap',
        'Light in the light theme, dark in the dark theme'
      ),
      previewColor: ''
    },
    ...BASEMAPS
  ]
  const basemapName = basemaps.find((b) => b.id === p.basemapId)?.name ?? ''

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
      title: t('navbar.basemap', { name: basemapName }),
      label: t('navbar.basemap', { name: basemapName }),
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
          <div className="bm-grid">
            {basemaps.map((bm) => (
              <button
                key={bm.id}
                type="button"
                role="menuitemradio"
                aria-checked={bm.id === p.basemapId}
                className="bm-tile"
                title={bm.description}
                onClick={() => {
                  p.onSelectBasemap(bm.id)
                  setMenu(null)
                }}
              >
                <BasemapThumb color={bm.previewColor} />
                <span>{bm.name}</span>
                {bm.id === p.basemapId && (
                  <i className="bm-check" aria-hidden>
                    <Check size={12} strokeWidth={3} />
                  </i>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
