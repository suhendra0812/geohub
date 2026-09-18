import React from 'react';
import { MeasurementMode, EditorGeomanTool } from '../types/map';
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
  editorOpen: boolean;
  onToggleEditor: () => void;
  editorTool: EditorGeomanTool | null;
  onSetEditorTool: (tool: EditorGeomanTool | null) => void;
  editingTargetName?: string | null;
}

export const MapTools: React.FC<MapToolsProps> = ({
  measurementMode,
  onSetMeasurementMode,
  onClearMeasurement,
  is3d,
  onToggle3d,
  onResetBearing,
  onResetExtent,
  measurementValue,
  editorOpen,
  onToggleEditor,
  editorTool,
  onSetEditorTool,
  editingTargetName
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

        {/* Editor (geoman) */}
        <button
          className={`map-tool-btn ${editorOpen ? 'active' : ''}`}
          onClick={onToggleEditor}
          title={t('tools.editorTitle')}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path>
          </svg>
          <span className="tool-label">{t('tools.editor')}</span>
        </button>
      </div>

      {/* Editor Window */}
      {editorOpen && (
        <div className="editor-panel">
          <div className="editor-panel-header">
            <span className="editor-panel-title">✏️ {t('editor.title')}</span>
            <button className="editor-panel-close" onClick={onToggleEditor} title={t('editor.closeTitle')}>
              ✕
            </button>
          </div>
          {editingTargetName && (
            <div className="editor-panel-target" title={t('editor.targetTitle')}>
              🎯 {editingTargetName}
            </div>
          )}
          <div className="editor-panel-grid">
            <button
              className={`editor-tool-btn ${editorTool === 'point' ? 'active' : ''}`}
              onClick={() => onSetEditorTool(editorTool === 'point' ? null : 'point')}
              title={t('editor.pointTitle')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"></path>
                <circle cx="12" cy="10" r="2.5"></circle>
              </svg>
              <span>{t('editor.point')}</span>
            </button>
            <button
              className={`editor-tool-btn ${editorTool === 'line' ? 'active' : ''}`}
              onClick={() => onSetEditorTool(editorTool === 'line' ? null : 'line')}
              title={t('editor.lineTitle')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 20l14-14"></path>
                <circle cx="5" cy="19" r="1.6"></circle>
                <circle cx="19" cy="5" r="1.6"></circle>
              </svg>
              <span>{t('editor.line')}</span>
            </button>
            <button
              className={`editor-tool-btn ${editorTool === 'polygon' ? 'active' : ''}`}
              onClick={() => onSetEditorTool(editorTool === 'polygon' ? null : 'polygon')}
              title={t('editor.polygonTitle')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 3l9 5v8l-9 5-9-5V8z"></path>
              </svg>
              <span>{t('editor.polygon')}</span>
            </button>
            <button
              className={`editor-tool-btn ${editorTool === 'edit' ? 'active' : ''}`}
              onClick={() => onSetEditorTool(editorTool === 'edit' ? null : 'edit')}
              title={t('editor.editTitle')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M8 6h10M8 12h10M8 18h10"></path>
                <circle cx="4" cy="6" r="1.2"></circle>
                <circle cx="4" cy="12" r="1.2"></circle>
                <circle cx="4" cy="18" r="1.2"></circle>
              </svg>
              <span>{t('editor.edit')}</span>
            </button>
            <button
              className={`editor-tool-btn ${editorTool === 'delete' ? 'active' : ''}`}
              onClick={() => onSetEditorTool(editorTool === 'delete' ? null : 'delete')}
              title={t('editor.deleteTitle')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
              <span>{t('editor.delete')}</span>
            </button>
            <button
              className="editor-tool-btn editor-tool-btn--done"
              onClick={() => onSetEditorTool(null)}
              title={t('editor.doneTitle')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
              <span>{t('editor.done')}</span>
            </button>
          </div>
          <div className="editor-panel-hint">
            {editingTargetName ? t('editor.hint') : t('editor.hintNoTarget')}
          </div>
        </div>
      )}

      {/* Measurement Active Result Box */}
      {measurementMode !== 'none' && measurementValue && (
        <div className="measurement-readout-card">
          <div className="readout-header">
            <span className="readout-title">
              {measurementMode === 'distance' ? `📏 ${t('tools.distanceMeas')}` : `📐 ${t('tools.areaMeas')}`}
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
