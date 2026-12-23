// The toolbar on the map of Map Studio: zoom, scale, home, compass, GPS, 3D and full
// screen. A pill at the top centre. The measurement readout opens with it;
// the other tools are in the top bar.
import React from 'react'
import {
  Compass,
  House,
  LocateFixed,
  Maximize,
  Minimize,
  Minus,
  Pentagon,
  Plus,
  Ruler
} from 'lucide-react'
import type { MeasurementMode } from '../types/map'
import { getLocale, useLanguage, tx } from '../i18n'
import '../styles/map-toolbox.css'

export interface MapControlsProps {
  zoom: number
  /** The n of 1:n. */
  scale: number
  onZoomIn: () => void
  onZoomOut: () => void
  onHome: () => void
  /** Degrees the map is turned; the compass turns with it (the needle of the icon leans 45°). */
  bearing: number
  onResetBearing: () => void
  onLocate: () => void
  is3d: boolean
  onToggle3d: () => void
  isFullscreen: boolean
  onToggleFullscreen: () => void
  measurementMode: MeasurementMode
  onClearMeasurement: () => void
  onEndMeasurement: () => void
  measurementValue?: { distance?: number; area?: number; pointCount: number }
}

const I = { size: 17, strokeWidth: 1.75 } as const

export const MapControls: React.FC<MapControlsProps> = (p) => {
  const { t } = useLanguage()
  const btn = (title: string, icon: React.ReactNode, onClick: () => void, active?: boolean) => (
    <button
      type="button"
      className={`mt-btn ${active ? 'active' : ''}`}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
    >
      {icon}
    </button>
  )

  return (
    <div className="map-toolbox">
      <div className="mt-col">
        {btn(tx('Perkecil', 'Zoom out'), <Minus {...I} />, p.onZoomOut)}
        <span className="mt-value mt-zoom" title={tx('Tingkat zoom', 'Zoom level')}>
          {p.zoom.toLocaleString(getLocale(), {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1
          })}
        </span>
        {btn(tx('Perbesar', 'Zoom in'), <Plus {...I} />, p.onZoomIn)}
        <span className="mt-value mt-scale" title={tx('Perkiraan skala', 'Approximate scale')}>
          1:{p.scale.toLocaleString(getLocale())}
        </span>
        <i className="mt-sep mt-wide" aria-hidden />
        {btn(t('tools.resetTitle'), <House {...I} />, p.onHome)}
        {btn(
          t('tools.northTitle'),
          <Compass {...I} style={{ transform: `rotate(${-45 - p.bearing}deg)` }} />,
          p.onResetBearing
        )}
        {btn(tx('Lokasi saya', 'My location'), <LocateFixed {...I} />, p.onLocate)}
        {btn(t('tools.pitchTitle'), <span className="mt-3d">3D</span>, p.onToggle3d, p.is3d)}
        {btn(
          tx('Layar penuh', 'Fullscreen'),
          p.isFullscreen ? <Minimize {...I} /> : <Maximize {...I} />,
          p.onToggleFullscreen,
          p.isFullscreen
        )}
      </div>

      {p.measurementMode !== 'none' && p.measurementValue && (
        <div className="measurement-readout-card mt-readout">
          <div className="readout-header">
            <span className="readout-title">
              {p.measurementMode === 'distance' ? (
                <>
                  <Ruler size={14} strokeWidth={1.75} /> {t('tools.distanceMeas')}
                </>
              ) : (
                <>
                  <Pentagon size={14} strokeWidth={1.75} /> {t('tools.areaMeas')}
                </>
              )}
            </span>
            <span className="readout-actions">
              <button className="readout-clear-btn" onClick={p.onClearMeasurement}>
                {t('tools.clear')}
              </button>
              <button className="readout-clear-btn" onClick={p.onEndMeasurement}>
                {tx('Selesai', 'Done')}
              </button>
            </span>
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
