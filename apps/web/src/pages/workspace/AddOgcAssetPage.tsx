import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useLanguage, tx } from '../../i18n';
import { TranslationKey } from '../../i18n/translations';
import { OgcServiceType } from '../../types/map';
import { buildOgcAssetConfig, buildWfsLayer, defaultFormat, detectServiceType, fetchCapabilities, OgcCapabilities, OgcLayerMeta } from '../../services/ogc';
import { createAsset } from '../../services/api';
import { PageHeader } from '../../components/ui';
import { AssetBasicsCard, useAssetBasics } from '../../components/workspace/AssetBasics';
import '../../components/datasource/datasource.css';

const SERVICE_OPTIONS: { value: OgcServiceType; desc: TranslationKey }[] = [
  { value: 'WFS', desc: 'addOgc.wfsDesc' },
  { value: 'WMS', desc: 'addOgc.wmsDesc' },
  { value: 'WMTS', desc: 'addOgc.wmtsDesc' }
];

/** Workspace → Buat aset → Layanan eksternal → Layanan OGC: a live, read-only layer from a WMS/WFS/WMTS server; same layout as the other new-asset pages. */
export function AddOgcAssetPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const basics = useAssetBasics();

  const [serviceType, setServiceType] = useState<OgcServiceType>('WMS');
  const [url, setUrl] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [caps, setCaps] = useState<OgcCapabilities | null>(null);
  const [selectedLayer, setSelectedLayer] = useState<OgcLayerMeta | null>(null);
  const [connectError, setConnectError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleConnect = async () => {
    setConnecting(true);
    setConnectError('');
    setCaps(null);
    setSelectedLayer(null);
    try {
      if (!/^https?:\/\//i.test(url.trim())) throw new Error(t('addOgc.notConnected'));
      const detected = detectServiceType(url) || serviceType;
      const result = await fetchCapabilities(url, detected);
      setCaps(result);
      setSelectedLayer(result.layers[0] || null);
      if (result.layers[0]?.title && !basics.title) basics.setTitle(result.layers[0].title);
    } catch (e) {
      setConnectError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  };

  const pickLayer = (meta: OgcLayerMeta) => {
    setSelectedLayer(meta);
    if (meta.title) basics.setTitle(meta.title);
  };

  const handleSubmit = async () => {
    if (!caps || !selectedLayer) return;
    setError('');
    setSaving(true);
    try {
      const format = defaultFormat(selectedLayer.formats || caps.formats);
      const style = selectedLayer.styles?.[0];
      const srs = caps.serviceType === 'WFS' ? selectedLayer.crs?.[0] || 'EPSG:4326' : 'EPSG:3857';

      let geometryType: string | undefined;
      let featureCount: number | undefined;
      if (caps.serviceType === 'WFS') {
        try {
          const layer = await buildWfsLayer(caps, selectedLayer);
          geometryType = layer.geometryType;
          featureCount = layer.data?.features?.length || 0;
        } catch {
          geometryType = 'Point';
          featureCount = 0;
        }
      }

      const config = buildOgcAssetConfig(
        { service: caps, layer: selectedLayer, format, style, srs, tileMatrixSet: selectedLayer.tileMatrixSets?.[0] },
        { geometryType, featureCount }
      );

      const a = await createAsset({
        title: basics.title.trim(),
        description: basics.description.trim(),
        tags: ['ogc', caps.serviceType.toLowerCase()],
        type: 'service',
        access: basics.access,
        folder: basics.folder || undefined,
        config
      });
      navigate(`/workspace/item/${a.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('addOgc.submitError'));
      setSaving(false);
    }
  };

  return (
    <div className="page-add-asset ds-page">
      <button className="gh-btn ghost small" onClick={() => navigate(-1)} disabled={saving}>
        <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Kembali', 'Back')}
      </button>
      <PageHeader
        title={tx('Layanan OGC baru', 'New OGC service')}
        subtitle={tx(
          'Hubungkan WMS, WFS atau WMTS lalu pilih satu layer. Layer dibaca langsung dari server; tidak ada data yang disalin.',
          'Connect a WMS, WFS or WMTS server and pick a layer. The layer is read live from the server; no data is copied.'
        )}
      />
      {error && <div className="gh-alert err">{error}</div>}

      <div className="ds-card">
        <fieldset className="ds-form" disabled={saving}>
          <legend>{t('sidebar.ogc.serviceType')}</legend>
          {SERVICE_OPTIONS.map((opt) => (
            <label key={opt.value} className="ds-radio">
              <input type="radio" name="ogc-type" checked={serviceType === opt.value} onChange={() => setServiceType(opt.value)} />
              <span>
                <strong>{opt.value}</strong> <span className="gh-muted small">{t(opt.desc)}</span>
              </span>
            </label>
          ))}
          <label>
            <span>{t('addOgc.urlLabel')} *</span>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://server.example.com/geoserver/wms"
              onKeyDown={(e) => e.key === 'Enter' && void handleConnect()}
            />
          </label>
        </fieldset>
        {connectError && <div className="gh-alert err">{connectError}</div>}
        <div>
          <button type="button" className="gh-btn" onClick={() => void handleConnect()} disabled={connecting || saving || !url.trim()}>
            {connecting ? t('addOgc.connecting') : t('addOgc.connect')}
          </button>
        </div>
      </div>

      {caps && (
        <div className="ds-card">
          <div className="ds-card-head">
            <strong>
              {caps.serviceType} · {t('addOgc.serviceTitle', { title: caps.title })}
            </strong>
          </div>
          {caps.layers.length === 0 ? (
            <p className="gh-muted small">{t('sidebar.ogc.noneAvailable')}</p>
          ) : (
            <fieldset className="ds-form" disabled={saving}>
              <legend>{tx('Layer', 'Layer')}</legend>
              {caps.layers.map((meta) => (
                <label key={meta.name} className="ds-radio">
                  <input type="radio" name="ogc-layer" checked={selectedLayer?.name === meta.name} onChange={() => pickLayer(meta)} />
                  <span>
                    <strong>{meta.title || meta.name}</strong> <span className="gh-muted small">{meta.name}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
      )}

      {caps && selectedLayer && (
        <>
          <AssetBasicsCard basics={basics} titleLabel={tx('Judul layanan', 'Service title')} disabled={saving} />
          <div>
            <button className="gh-btn" disabled={saving || !basics.title.trim()} onClick={() => void handleSubmit()}>
              {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan layanan', 'Save service')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
