import React, { useState } from 'react';
import { LayerItem, OgcServiceType } from '../types/map';
import {
  buildWfsLayer,
  buildWmsLayer,
  buildWmtsLayer,
  buildOgcAssetConfig,
  defaultFormat,
  detectServiceType,
  fetchCapabilities,
  OgcCapabilities,
  OgcLayerMeta,
} from '../services/ogc';
import { createAsset } from '../services/api';
import { useLanguage } from '../i18n';
import { TranslationKey } from '../i18n/translations';

interface BuiltLayerInfo {
  geometryType?: string;
  featureCount?: number;
}

interface OgcImportPanelProps {
  onAddLayer: (layer: LayerItem) => void;
  onAssetSaved?: () => void;
}

const SERVICE_LABELS: Record<OgcServiceType, TranslationKey> = {
  WFS: 'sidebar.ogc.wfs',
  WMS: 'sidebar.ogc.wms',
  WMTS: 'sidebar.ogc.wmts',
};

export const OgcImportPanel: React.FC<OgcImportPanelProps> = ({ onAddLayer, onAssetSaved }) => {
  const { t } = useLanguage();
  const [serviceType, setServiceType] = useState<OgcServiceType>('WMS');
  const [url, setUrl] = useState('');
  const [caps, setCaps] = useState<OgcCapabilities | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<null | 'connect' | 'add' | 'save'>(null);
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<string>('');
  const [builtInfo, setBuiltInfo] = useState<Record<string, BuiltLayerInfo>>({});

  const selectedLayers = caps ? caps.layers.filter((l) => selected.has(l.name)) : [];

  const resetService = () => {
    setCaps(null);
    setSelected(new Set());
    setBuiltInfo({});
    setError('');
    setSuccess('');
  };

  const handleConnect = async () => {
    setBusy('connect');
    setError('');
    setSuccess('');
    try {
      if (!/^https?:\/\//i.test(url.trim())) {
        throw new Error(t('sidebar.ogc.notConnected', { type: SERVICE_LABELS[serviceType] }));
      }
      const detected = detectServiceType(url) || serviceType;
      const capsResult = await fetchCapabilities(url, detected);
      if (!capsResult.layers || capsResult.layers.length === 0) {
        setCaps(capsResult);
        setSelected(new Set());
      } else {
        setCaps(capsResult);
        setSelected(new Set([capsResult.layers[0].name]));
      }
    } catch (err: any) {
      setError(t('sidebar.ogc.connectError', { msg: err?.message || String(err) }));
    } finally {
      setBusy(null);
    }
  };

  const buildOneLayer = async (meta: OgcLayerMeta): Promise<LayerItem> => {
    if (!caps) throw new Error('no capabilities');
    const format = defaultFormat(meta.formats || caps.formats);
    const style = meta.styles?.[0];
    if (caps.serviceType === 'WFS') {
      const layer = await buildWfsLayer(caps, meta);
      setBuiltInfo((prev) => ({
        ...prev,
        [meta.name]: {
          geometryType: layer.geometryType,
          featureCount: layer.data?.features?.length || 0,
        },
      }));
      return layer;
    }
    if (caps.serviceType === 'WMTS') {
      return buildWmtsLayer(caps, meta, {
        style,
        tileMatrixSet: meta.tileMatrixSets?.[0],
        format,
      });
    }
    return buildWmsLayer(caps, meta, { format, style });
  };

  const handleAddToMap = async () => {
    if (!caps || selectedLayers.length === 0) return;
    setBusy('add');
    setError('');
    setSuccess('');
    let added = 0;
    for (const meta of selectedLayers) {
      try {
        const layer = await buildOneLayer(meta);
        onAddLayer(layer);
        added += 1;
      } catch (err: any) {
        setError(t('sidebar.ogc.addFailed', { msg: err?.message || String(err) }));
      }
    }
    if (added > 0) setSuccess(t('sidebar.ogc.addedNotice', { n: added }));
    setBusy(null);
  };

  const handleSaveAsset = async () => {
    if (!caps || selectedLayers.length === 0) return;
    setBusy('save');
    setError('');
    setSuccess('');
    try {
      const meta = selectedLayers[0];
      let info: BuiltLayerInfo | undefined = builtInfo[meta.name];
      if (caps.serviceType === 'WFS' && !info) {
        try {
          const layer = await buildWfsLayer(caps, meta);
          info = {
            geometryType: layer.geometryType,
            featureCount: layer.data?.features?.length || 0,
          };
          setBuiltInfo((prev) => ({ ...prev, [meta.name]: info as BuiltLayerInfo }));
        } catch {
          info = { geometryType: 'Point', featureCount: 0 };
        }
      }
      const format = defaultFormat(meta.formats || caps.formats);
      const style = meta.styles?.[0];
      const title = meta.title || meta.name;
      const config = buildOgcAssetConfig(
        {
          service: caps,
          layer: meta,
          format,
          style,
          srs: caps.serviceType === 'WFS' ? meta.crs?.[0] || 'EPSG:4326' : 'EPSG:3857',
          tileMatrixSet: meta.tileMatrixSets?.[0],
        },
        {
          geometryType: info?.geometryType,
          featureCount: info?.featureCount,
        }
      );
      await createAsset({
        title,
        description: `OGC ${caps.serviceType} service: ${meta.name}`,
        tags: ['ogc', caps.serviceType.toLowerCase()],
        type: 'service',
        access: 'private',
        config,
      });
      setSuccess(t('sidebar.ogc.assetSaved', { title }));
      onAssetSaved?.();
    } catch (err: any) {
      setError(t('sidebar.ogc.assetSaveFailed', { msg: err?.message || String(err) }));
    } finally {
      setBusy(null);
    }
  };

  const toggleLayer = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleAll = () => {
    if (!caps) return;
    setSelected((prev) =>
      prev.size === caps.layers.length ? new Set() : new Set(caps.layers.map((l) => l.name))
    );
  };

  return (
    <div className="ingest-section ogc-import-section">
      <h4>{t('sidebar.ogc.title')}</h4>
      <p className="section-tip">{t('sidebar.ogc.tip')}</p>

      {!caps && (
        <div className="ogc-connect-form">
          <label className="ogc-field-label">{t('sidebar.ogc.serviceType')}</label>
          <div className="ogc-type-selector">
            {(['WFS', 'WMS', 'WMTS'] as OgcServiceType[]).map((st) => (
              <button
                key={st}
                type="button"
                className={`ogc-type-btn ${serviceType === st ? 'active' : ''}`}
                onClick={() => setServiceType(st)}
              >
                {t(SERVICE_LABELS[st])}
              </button>
            ))}
          </div>
          <input
            type="url"
            className="search-input ogc-url-input"
            placeholder={t('sidebar.ogc.urlPlaceholder')}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
          />
          <button
            className="primary-action-btn ogc-connect-btn"
            onClick={handleConnect}
            disabled={busy === 'connect'}
          >
            {busy === 'connect' ? t('sidebar.ogc.connecting') : t('sidebar.ogc.connect')}
          </button>
        </div>
      )}

      {error && <p className="ogc-error">{error}</p>}
      {success && <p className="ogc-success">{success}</p>}

      {caps && (
        <div className="ogc-service-body">
          <div className="ogc-service-header">
            <div className="ogc-service-meta">
              <span className="ogc-service-type-pill">{caps.serviceType}</span>
              <button type="button" className="ogc-new-service" onClick={resetService}>
                {t('sidebar.ogc.newService')}
              </button>
            </div>
            <div className="ogc-service-title">{t('sidebar.ogc.serviceTitle', { title: caps.title })}</div>
          </div>

          {caps.layers.length === 0 ? (
            <p className="ogc-empty">{t('sidebar.ogc.noneAvailable')}</p>
          ) : (
            <>
              <div className="ogc-layers-header">
                <span>{t('sidebar.ogc.layers')}</span>
                <button type="button" className="ogc-select-all" onClick={toggleAll}>
                  {t('sidebar.ogc.selectAll')}
                </button>
              </div>
              <div className="ogc-layer-list">
                {caps.layers.map((meta) => (
                  <label key={meta.name} className={`ogc-layer-item ${selected.has(meta.name) ? 'selected' : ''}`}>
                    <input
                      type="checkbox"
                      checked={selected.has(meta.name)}
                      onChange={() => toggleLayer(meta.name)}
                    />
                    <span className="ogc-layer-name">{meta.title || meta.name}</span>
                    <span className="ogc-layer-codename">{meta.name}</span>
                    <span className="ogc-layer-format">
                      {t('sidebar.ogc.format', { format: defaultFormat(meta.formats || caps.formats) })}
                    </span>
                  </label>
                ))}
              </div>

              <div className="ogc-actions">
                <button
                  className="primary-action-btn"
                  onClick={handleAddToMap}
                  disabled={busy !== null || selectedLayers.length === 0}
                >
                  {busy === 'add' ? t('sidebar.ogc.adding') : t('sidebar.ogc.addToMap', { n: selectedLayers.length })}
                </button>
                <button
                  type="button"
                  className="ogc-save-asset-btn"
                  onClick={handleSaveAsset}
                  disabled={busy !== null || selectedLayers.length === 0}
                >
                  {busy === 'save' ? t('sidebar.ogc.saving') : t('sidebar.ogc.saveAsset')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};