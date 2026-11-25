import React, { useState } from 'react';
import { X } from 'lucide-react';
import { LayerItem, LayerStyle } from '../types/map';
import { useLanguage } from '../i18n';

interface LayerStylerProps {
  layer: LayerItem;
  onUpdateStyle: (layerId: string, newStyle: LayerStyle) => void;
  onClose: () => void;
}

export const LayerStyler: React.FC<LayerStylerProps> = ({
  layer,
  onUpdateStyle,
  onClose
}) => {
  const [style, setStyle] = useState<LayerStyle>({ ...layer.style });
  const { t } = useLanguage();

  // Extract available property keys for label field
  const features = layer.data?.features || [];
  const sampleProperties = features[0]?.properties || {};
  const propertyKeys = Object.keys(sampleProperties);

  const handleSave = () => {
    onUpdateStyle(layer.id, style);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog styler-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>
            </svg>
            <h3>{t('styler.title', { name: layer.name })}</h3>
          </div>
          <button className="modal-close-btn" onClick={onClose} aria-label="Tutup"><X size={16} strokeWidth={1.75} /></button>
        </div>

        <div className="modal-body">
          {/* Geometry Type Notice */}
          <div className="styler-info-bar">
            <span>{t('styler.geometry')} <strong>{layer.geometryType}</strong></span>
            <span>{t('styler.features')} <strong>{features.length}</strong></span>
          </div>

          {/* Color & Fill Controls for Polygons */}
          {(layer.geometryType.includes('Polygon') || layer.geometryType === 'Polygon') && (
            <div className="style-section">
              <h4>{t('styler.fillSection')}</h4>
              <div className="style-field-row">
                <label>{t('styler.fillColor')}</label>
                <div className="color-picker-wrapper">
                  <input
                    type="color"
                    value={style.fillColor}
                    onChange={(e) => setStyle({ ...style, fillColor: e.target.value })}
                  />
                  <span className="hex-display">{style.fillColor}</span>
                </div>
              </div>

              <div className="style-field-row">
                <label>{t('styler.fillOpacity', { n: Math.round(style.fillOpacity * 100) })}</label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={style.fillOpacity}
                  onChange={(e) => setStyle({ ...style, fillOpacity: parseFloat(e.target.value) })}
                />
              </div>
            </div>
          )}

          {/* Stroke / Outline Styling */}
          <div className="style-section">
            <h4>{t('styler.strokeSection')}</h4>
            <div className="style-field-row">
              <label>{t('styler.strokeColor')}</label>
              <div className="color-picker-wrapper">
                <input
                  type="color"
                  value={style.strokeColor}
                  onChange={(e) => setStyle({ ...style, strokeColor: e.target.value })}
                />
                <span className="hex-display">{style.strokeColor}</span>
              </div>
            </div>

            <div className="style-field-row">
              <label>{t('styler.strokeWidth', { n: style.strokeWidth })}</label>
              <input
                type="range"
                min="0"
                max="10"
                step="0.5"
                value={style.strokeWidth}
                onChange={(e) => setStyle({ ...style, strokeWidth: parseFloat(e.target.value) })}
              />
            </div>
          </div>

          {/* Point / Marker Styling */}
          {(layer.geometryType.includes('Point') || layer.geometryType === 'Point') && (
            <div className="style-section">
              <h4>{t('styler.pointSection')}</h4>
              <div className="style-field-row">
                <label>{t('styler.circleColor')}</label>
                <div className="color-picker-wrapper">
                  <input
                    type="color"
                    value={style.circleColor}
                    onChange={(e) => setStyle({ ...style, circleColor: e.target.value })}
                  />
                  <span className="hex-display">{style.circleColor}</span>
                </div>
              </div>

              <div className="style-field-row">
                <label>{t('styler.circleRadius', { n: style.circleRadius })}</label>
                <input
                  type="range"
                  min="3"
                  max="25"
                  step="1"
                  value={style.circleRadius}
                  onChange={(e) => setStyle({ ...style, circleRadius: parseInt(e.target.value, 10) })}
                />
              </div>

              <div className="style-field-row">
                <label>{t('styler.circleStroke')}</label>
                <div className="color-picker-wrapper">
                  <input
                    type="color"
                    value={style.circleStrokeColor}
                    onChange={(e) => setStyle({ ...style, circleStrokeColor: e.target.value })}
                  />
                  <span className="hex-display">{style.circleStrokeColor}</span>
                </div>
              </div>
            </div>
          )}

          {/* Labels */}
          {propertyKeys.length > 0 && (
            <div className="style-section">
              <h4>{t('styler.labelsSection')}</h4>
              <div className="style-field-row checkbox-row">
                <label>
                  <input
                    type="checkbox"
                    checked={style.showLabels || false}
                    onChange={(e) => setStyle({ ...style, showLabels: e.target.checked })}
                  />
                  {t('styler.showLabels')}
                </label>
              </div>

              {style.showLabels && (
                <div className="style-field-row">
                  <label>{t('styler.labelField')}</label>
                  <select
                    value={style.labelField || propertyKeys[0]}
                    onChange={(e) => setStyle({ ...style, labelField: e.target.value })}
                    className="property-select"
                  >
                    {propertyKeys.map((k) => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="secondary-btn" onClick={onClose}>{t('styler.cancel')}</button>
          <button className="primary-btn" onClick={handleSave}>{t('styler.apply')}</button>
        </div>
      </div>
    </div>
  );
};
