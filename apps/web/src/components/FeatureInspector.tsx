import React from 'react';
import { X, Copy } from 'lucide-react';
import { useLanguage } from '../i18n';

interface FeatureInspectorProps {
  featureInfo: {
    layerName: string;
    geometryType: string;
    properties: Record<string, any>;
    coordinates?: [number, number];
  } | null;
  onClose: () => void;
}

export const FeatureInspector: React.FC<FeatureInspectorProps> = ({
  featureInfo,
  onClose
}) => {
  const { t } = useLanguage();
  if (!featureInfo) return null;

  const { layerName, geometryType, properties, coordinates } = featureInfo;
  const entries = Object.entries(properties);

  const copyAsJson = () => {
    navigator.clipboard.writeText(JSON.stringify(properties, null, 2));
    alert(t('inspector.copyAlert'));
  };

  return (
    <div className="feature-inspector-card">
      <div className="inspector-header">
        <div className="inspector-title-row">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
          </svg>
          <div className="inspector-heading">
            <div className="inspector-layer">{layerName}</div>
            <div className="inspector-type">{t('inspector.geometry', { type: geometryType })}</div>
          </div>
        </div>
        <button className="inspector-close-btn" onClick={onClose} aria-label="Tutup"><X size={16} strokeWidth={1.75} /></button>
      </div>

      <div className="inspector-content">
        {coordinates && (
          <div className="inspector-coord-badge">
            <span>{t('inspector.location')}</span>
            <span>{coordinates[1].toFixed(5)}°N, {coordinates[0].toFixed(5)}°E</span>
          </div>
        )}

        <div className="properties-list">
          {entries.length === 0 ? (
            <div className="no-props">{t('inspector.noProps')}</div>
          ) : (
            entries.map(([key, val]) => (
              <div key={key} className="prop-row">
                <span className="prop-key">{key}:</span>
                <span className="prop-val">
                  {typeof val === 'object' ? JSON.stringify(val) : String(val ?? '—')}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="inspector-footer">
        <button className="copy-json-btn" onClick={copyAsJson}>
          <Copy size={14} strokeWidth={1.75} /> {t('inspector.copyJson')}
        </button>
      </div>
    </div>
  );
};
