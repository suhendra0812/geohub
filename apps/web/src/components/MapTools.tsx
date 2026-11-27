import React from 'react';
import { Ruler, Square } from 'lucide-react';
import { MeasurementMode } from '../types/map';
import { useLanguage } from '../i18n';

interface MapToolsProps {
  measurementMode: MeasurementMode;
  onSetMeasurementMode: (mode: MeasurementMode) => void;
  onClearMeasurement: () => void;
  is3d: boolean;
  onToggle3d: () => void;
  onResetBearing: () => void;
  onResetExtent: () => void;
  measurementValue?: { distance?: number; area?: number; pointCount: number };
}

export const MapTools: React.FC<MapToolsProps> = ({
  measurementMode,
  onSetMeasurementMode,
  onClearMeasurement,
  is3d,
  onToggle3d,
  onResetBearing,
  onResetExtent,
  measurementValue
}) => {
  const { t } = useLanguage();
  return (
    <div className="map-floating-toolbox">
      {/* GIS Tool Buttons Group */}
      <div className="tools-button-group">
        {/* Distance Measure */}
        <button
          className={`map-tool-btn ${measurementMode === 'distance' ? 'active' : ''}`}
          onClick={() => onSetMeasurementMode(measurementMode === 'distance' ? 'none' : 'distance')}
          title={t('tools.distanceTitle')}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M2 12h20M2 12l5-5M2 12l5 5M22 12l-5-5M22 12l5 5"></path>
          </svg>
          <span className="tool-label">{t('tools.distance')}</span>
        </button>

        {/* Area Measure */}
        <button
          className={`map-tool-btn ${measurementMode === 'area' ? 'active' : ''}`}
          onClick={() => onSetMeasurementMode(measurementMode === 'area' ? 'none' : 'area')}
          title={t('tools.areaTitle')}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 3l18 0l-4 18l-14 -4z"></path>
          </svg>
          <span className="tool-label">{t('tools.area')}</span>
        </button>

        {/* 3D Pitch */}
        <button
          className={`map-tool-btn ${is3d ? 'active' : ''}`}
          onClick={onToggle3d}
          title={t('tools.pitchTitle')}
        >
          <span className="bold-icon">3D</span>
          <span className="tool-label">{t('tools.pitch')}</span>
        </button>

        {/* Reset Bearing / Compass */}
        <button
          className="map-tool-btn"
          onClick={onResetBearing}
          title={t('tools.northTitle')}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polygon points="12 2 19 21 12 17 5 21 12 2"></polygon>
          </svg>
          <span className="tool-label">{t('tools.north')}</span>
        </button>

        {/* Reset Extent */}
        <button
          className="map-tool-btn"
          onClick={onResetExtent}
          title={t('tools.resetTitle')}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="2" y1="12" x2="22" y2="12"></line>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
          </svg>
          <span className="tool-label">{t('tools.reset')}</span>
        </button>
      </div>

      {/* Measurement Active Result Box */}
      {measurementMode !== 'none' && measurementValue && (
        <div className="measurement-readout-card">
          <div className="readout-header">
            <span className="readout-title">
              {measurementMode === 'distance' ? <><Ruler size={14} strokeWidth={1.75} /> {t('tools.distanceMeas')}</> : <><Square size={14} strokeWidth={1.75} /> {t('tools.areaMeas')}</>}
            </span>
            <button className="readout-clear-btn" onClick={onClearMeasurement}>{t('tools.clear')}</button>
          </div>
          <div className="readout-content">
            {measurementMode === 'distance' && (
              <div className="readout-metric">
                <span className="metric-value">
                  {measurementValue.distance !== undefined
                    ? measurementValue.distance >= 1
                      ? `${measurementValue.distance.toFixed(2)} km`
                      : `${(measurementValue.distance * 1000).toFixed(0)} m`
                    : '0 m'}
                </span>
                <span className="metric-points">({t('tools.pointsPlaced', { n: measurementValue.pointCount })})</span>
              </div>
            )}
            {measurementMode === 'area' && (
              <div className="readout-metric">
                <span className="metric-value">
                  {measurementValue.area !== undefined && measurementValue.area > 0
                    ? measurementValue.area >= 1
                      ? `${measurementValue.area.toFixed(2)} km²`
                      : `${(measurementValue.area * 100).toFixed(1)} ha`
                    : t('tools.click3Plus')}
                </span>
                <span className="metric-points">({t('tools.vertices', { n: measurementValue.pointCount })})</span>
              </div>
            )}
            <div className="readout-hint">{t('tools.hint')}</div>
          </div>
        </div>
      )}
    </div>
  );
};
