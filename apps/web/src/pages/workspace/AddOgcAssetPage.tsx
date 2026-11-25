import React, { useState } from 'react';
import { Lock, Building2, Globe2, CheckCircle2, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../../i18n';
import { TranslationKey } from '../../i18n/translations';
import { OgcServiceType } from '../../types/map';
import {
  buildOgcAssetConfig,
  buildWfsLayer,
  defaultFormat,
  detectServiceType,
  fetchCapabilities,
  OgcCapabilities,
  OgcLayerMeta,
} from '../../services/ogc';
import { createAsset } from '../../services/api';

type AssetAccess = 'private' | 'org' | 'public';

const STEPS = ['connect', 'info', 'review'] as const;
type StepId = (typeof STEPS)[number];

const ACCESS_OPTIONS: { value: AssetAccess; icon: React.ReactNode }[] = [
  { value: 'private', icon: <Lock size={18} strokeWidth={1.75} /> },
  { value: 'org', icon: <Building2 size={18} strokeWidth={1.75} /> },
  { value: 'public', icon: <Globe2 size={18} strokeWidth={1.75} /> },
];

const SERVICE_OPTIONS: { value: OgcServiceType; desc: TranslationKey }[] = [
  { value: 'WFS', desc: 'addOgc.wfsDesc' },
  { value: 'WMS', desc: 'addOgc.wmsDesc' },
  { value: 'WMTS', desc: 'addOgc.wmtsDesc' },
];

export function AddOgcAssetPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [step, setStep] = useState<StepId>('connect');
  const [serviceType, setServiceType] = useState<OgcServiceType>('WMS');
  const [url, setUrl] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [caps, setCaps] = useState<OgcCapabilities | null>(null);
  const [selectedLayer, setSelectedLayer] = useState<OgcLayerMeta | null>(null);
  const [connectError, setConnectError] = useState('');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [access, setAccess] = useState<AssetAccess>('private');
  const [tags, setTags] = useState<string[]>(['ogc']);
  const [tagInput, setTagInput] = useState('');

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const stepIndex = STEPS.indexOf(step);

  const addTag = () => {
    const val = tagInput.trim();
    if (val && !tags.includes(val)) setTags((prev) => [...prev, val]);
    setTagInput('');
  };

  const removeTag = (tag: string) => setTags((prev) => prev.filter((x) => x !== tag));

  const handleConnect = async () => {
    setConnecting(true);
    setConnectError('');
    setCaps(null);
    setSelectedLayer(null);
    try {
      if (!/^https?:\/\//i.test(url.trim())) {
        throw new Error(t('addOgc.notConnected'));
      }
      const detected = detectServiceType(url) || serviceType;
      const result = await fetchCapabilities(url, detected);
      setCaps(result);
      setSelectedLayer(result.layers[0] || null);
      if (result.layers[0]?.title) {
        setTitle((prev) => prev || result.layers[0]!.title);
      }
    } catch (e) {
      setConnectError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  };

  const nextDisabled = () => {
    if (step === 'connect') return !caps || !selectedLayer;
    if (step === 'info') return !title.trim();
    return false;
  };

  const goNext = () => {
    setError('');
    const next = STEPS[stepIndex + 1];
    if (next) setStep(next);
  };

  const goBack = () => {
    setError('');
    const prev = STEPS[stepIndex - 1];
    if (prev) setStep(prev);
    else navigate(-1);
  };

  const handleSubmit = async () => {
    if (!caps || !selectedLayer) return;
    setError('');
    setSubmitting(true);
    try {
      const format = defaultFormat(selectedLayer.formats || caps.formats);
      const style = selectedLayer.styles?.[0];
      const srs =
        caps.serviceType === 'WFS'
          ? selectedLayer.crs?.[0] || 'EPSG:4326'
          : 'EPSG:3857';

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
        {
          service: caps,
          layer: selectedLayer,
          format,
          style,
          srs,
          tileMatrixSet: selectedLayer.tileMatrixSets?.[0],
        },
        { geometryType, featureCount }
      );

      await createAsset({
        title: title.trim(),
        description: description.trim(),
        tags: Array.from(new Set(['ogc', caps.serviceType.toLowerCase(), ...tags])),
        type: 'service',
        access,
        config,
      });
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('addOgc.submitError'));
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="page-add-asset">
        <div className="add-asset-success">
          <div className="add-asset-success-icon"><CheckCircle2 size={40} strokeWidth={1.75} /></div>
          <h2 className="add-asset-success-title">{t('addAsset.successTitle')}</h2>
          <p className="add-asset-success-desc">{t('addAsset.successDesc')}</p>
          <button className="btn-primary" onClick={() => navigate('/workspace')}>
            {t('addAsset.backToWorkspace')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-add-asset">
      <div className="page-header">
        <div>
          <button className="add-asset-back" onClick={goBack}><ArrowLeft size={14} strokeWidth={1.75} /> {t('addAsset.back')}</button>
          <h1 className="page-title">{t('addOgc.title')}</h1>
          <p className="page-subtitle">{t('addOgc.subtitle')}</p>
        </div>
      </div>

      {/* Stepper */}
      <div className="add-asset-stepper">
        {STEPS.map((s, i) => (
          <React.Fragment key={s}>
            {i > 0 && <div className={`add-asset-stepper-line ${i <= stepIndex ? 'add-asset-stepper-line--active' : ''}`} />}
            <div className={`add-asset-stepper-step ${i <= stepIndex ? 'add-asset-stepper-step--active' : ''}`}>
              <div className="add-asset-stepper-num">{i + 1}</div>
              <span className="add-asset-stepper-label">{t(('addOgc.step.' + s) as TranslationKey)}</span>
            </div>
          </React.Fragment>
        ))}
      </div>

      <div className="add-asset-card">
        {step === 'connect' && (
          <div className="add-asset-step">
            <h3 className="add-asset-step-title">{t('addOgc.connectTitle')}</h3>
            <p className="add-asset-step-desc">{t('addOgc.connectDesc')}</p>

            <div className="add-asset-field">
              <span>{t('sidebar.ogc.serviceType')}</span>
              <div className="add-asset-geometry-grid add-asset-service-grid">
                {SERVICE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`add-asset-geometry-card ${serviceType === opt.value ? 'add-asset-geometry-card--active' : ''}`}
                    onClick={() => setServiceType(opt.value)}
                  >
                    <span className="add-asset-geometry-name">{opt.value}</span>
                    <span className="add-asset-geometry-desc">{t(opt.desc)}</span>
                  </button>
                ))}
              </div>
            </div>

            <label className="add-asset-field">
              <span>{t('addOgc.urlLabel')} *</span>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://server.example.com/geoserver/wms"
                onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
                autoFocus
              />
            </label>

            {connectError && <div className="add-asset-msg err">{connectError}</div>}

            <button
              type="button"
              className="btn-secondary"
              onClick={handleConnect}
              disabled={connecting}
            >
              {connecting ? t('addOgc.connecting') : t('addOgc.connect')}
            </button>

            {caps && (
              <div className="add-ogc-caps">
                <div className="add-ogc-caps-header">
                  <span className="add-ogc-caps-service">{caps.serviceType}</span>
                  <span>{t('addOgc.serviceTitle', { title: caps.title })}</span>
                </div>

                {caps.layers.length === 0 ? (
                  <p className="add-ogc-empty">{t('sidebar.ogc.noneAvailable')}</p>
                ) : (
                  <div className="add-ogc-layer-list">
                    {caps.layers.map((meta) => (
                      <label
                        key={meta.name}
                        className={`add-ogc-layer-item ${selectedLayer?.name === meta.name ? 'selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name="ogc-layer"
                          checked={selectedLayer?.name === meta.name}
                          onChange={() => setSelectedLayer(meta)}
                        />
                        <span className="add-ogc-layer-name">{meta.title || meta.name}</span>
                        <span className="add-ogc-layer-codename">{meta.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {step === 'info' && (
          <div className="add-asset-step">
            <h3 className="add-asset-step-title">{t('addAsset.infoTitle')}</h3>
            <p className="add-asset-step-desc">{t('addOgc.infoDesc')}</p>

            {caps && (
              <div className="add-ogc-summary">
                <span className="add-ogc-caps-service">{caps.serviceType}</span>
                <span>{selectedLayer?.title || selectedLayer?.name}</span>
                <span className="add-ogc-summary-url">{url}</span>
              </div>
            )}

            <label className="add-asset-field">
              <span>{t('addAsset.titleLabel')} *</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('addAsset.titlePlaceholder')}
              />
            </label>

            <label className="add-asset-field">
              <span>{t('addAsset.descriptionLabel')}</span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('addAsset.descriptionPlaceholder')}
                rows={3}
              />
            </label>

            <div className="add-asset-field">
              <span>{t('addAsset.accessLabel')}</span>
              <div className="add-asset-access-grid">
                {ACCESS_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`add-asset-access-card ${access === opt.value ? 'add-asset-access-card--active' : ''}`}
                    onClick={() => setAccess(opt.value)}
                  >
                    <span className="add-asset-access-icon">{opt.icon}</span>
                    <span className="add-asset-access-name">{t(('access.' + opt.value) as TranslationKey)}</span>
                    <span className="add-asset-access-desc">{t(('addAsset.accessDesc.' + opt.value) as TranslationKey)}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="add-asset-field">
              <span>{t('addAsset.tagsLabel')}</span>
              <div className="add-asset-tags-input">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
                  placeholder={t('addAsset.tagsPlaceholder')}
                />
                <button type="button" className="btn-secondary btn--sm" onClick={addTag}>{t('addAsset.tagsAdd')}</button>
              </div>
              {tags.length > 0 && (
                <div className="add-asset-tag-list">
                  {tags.map((tag) => (
                    <span key={tag} className="add-asset-tag">
                      #{tag}
                      <button type="button" className="add-asset-tag-remove" onClick={() => removeTag(tag)}>&times;</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {step === 'review' && (
          <div className="add-asset-step">
            <h3 className="add-asset-step-title">{t('addAsset.reviewTitle')}</h3>
            <p className="add-asset-step-desc">{t('addAsset.reviewDesc')}</p>

            <div className="add-asset-review-grid">
              <div className="add-asset-review-item">
                <span className="add-asset-review-label">{t('addAsset.titleLabel')}</span>
                <span className="add-asset-review-value">{title || '—'}</span>
              </div>
              <div className="add-asset-review-item">
                <span className="add-asset-review-label">{t('addAsset.accessLabel')}</span>
                <span className="add-asset-review-value">{t(('access.' + access) as TranslationKey)}</span>
              </div>
              <div className="add-asset-review-item">
                <span className="add-asset-review-label">{t('addOgc.serviceLabel')}</span>
                <span className="add-asset-review-value">{caps?.serviceType ?? '—'}</span>
              </div>
              <div className="add-asset-review-item">
                <span className="add-asset-review-label">{t('addOgc.layerLabel')}</span>
                <span className="add-asset-review-value">{selectedLayer?.title || selectedLayer?.name || '—'}</span>
              </div>
            </div>

            {url && (
              <div className="add-asset-review-block">
                <span className="add-asset-review-label">{t('addOgc.urlLabel')}</span>
                <p className="add-asset-review-desc">{url}</p>
              </div>
            )}

            {description && (
              <div className="add-asset-review-block">
                <span className="add-asset-review-label">{t('addAsset.descriptionLabel')}</span>
                <p className="add-asset-review-desc">{description}</p>
              </div>
            )}

            {tags.length > 0 && (
              <div className="add-asset-review-block">
                <span className="add-asset-review-label">{t('addAsset.tagsLabel')}</span>
                <div className="add-asset-tag-list">
                  {tags.map((tag) => <span key={tag} className="add-asset-tag">#{tag}</span>)}
                </div>
              </div>
            )}

            {error && <div className="add-asset-msg err">{error}</div>}
          </div>
        )}
      </div>

      {/* Footer nav */}
      <div className="add-asset-nav">
        <button type="button" className="btn-secondary" onClick={goBack} disabled={submitting}>
          {stepIndex === 0 ? t('addAsset.cancel') : t('addAsset.prev')}
        </button>
        {stepIndex < STEPS.length - 1 ? (
          <button type="button" className="btn-primary" onClick={goNext} disabled={nextDisabled()}>
            {t('addAsset.next')}
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={handleSubmit} disabled={submitting}>
            {submitting ? t('addAsset.submitting') : t('addAsset.submit')}
          </button>
        )}
      </div>
    </div>
  );
}