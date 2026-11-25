import React, { useState } from 'react';
import { Lock, Building2, Globe2, CheckCircle2, ArrowLeft, Plus, ClipboardList, Trash2, Circle, Minus, Hexagon, Waypoints, Shapes, Spline } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../../i18n';
import { TranslationKey } from '../../i18n/translations';
import { GeometryType } from '../../types/map';
import { createAsset } from '../../services/api';

type AssetAccess = 'private' | 'org' | 'public';

interface SchemaField {
  id: string;
  name: string;
  alias: string;
  dataType: string;
  nullable: boolean;
}

const GEOMETRY_OPTIONS: GeometryType[] = [
  'Point',
  'LineString',
  'Polygon',
  'MultiPoint',
  'MultiLineString',
  'MultiPolygon',
];

const GEOMETRY_ICON: Record<GeometryType, React.ReactNode> = {
  Point: <Circle size={18} strokeWidth={1.75} />,
  LineString: <Minus size={18} strokeWidth={1.75} />,
  Polygon: <Hexagon size={18} strokeWidth={1.75} />,
  MultiPoint: <Waypoints size={18} strokeWidth={1.75} />,
  MultiLineString: <Spline size={18} strokeWidth={1.75} />,
  MultiPolygon: <Shapes size={18} strokeWidth={1.75} />,
};

const DATA_TYPES = ['text', 'integer', 'decimal', 'boolean', 'date'];

const ACCESS_OPTIONS: { value: AssetAccess; icon: React.ReactNode }[] = [
  { value: 'private', icon: <Lock size={18} strokeWidth={1.75} /> },
  { value: 'org', icon: <Building2 size={18} strokeWidth={1.75} /> },
  { value: 'public', icon: <Globe2 size={18} strokeWidth={1.75} /> },
];

const STEPS = ['info', 'geometry', 'schema', 'review'] as const;
type StepId = (typeof STEPS)[number];

let fieldCounter = 0;

export function AddVectorAssetPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [step, setStep] = useState<StepId>('info');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [access, setAccess] = useState<AssetAccess>('private');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [geometryType, setGeometryType] = useState<GeometryType | null>(null);
  const [crs, setCrs] = useState('EPSG:4326');
  const [fields, setFields] = useState<SchemaField[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const stepIndex = STEPS.indexOf(step);

  const addField = () => {
    setFields((prev) => [...prev, { id: `f${++fieldCounter}`, name: '', alias: '', dataType: 'text', nullable: true }]);
  };

  const updateField = (id: string, patch: Partial<SchemaField>) => {
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const removeField = (id: string) => {
    setFields((prev) => prev.filter((f) => f.id !== id));
  };

  const addTag = () => {
    const val = tagInput.trim();
    if (val && !tags.includes(val)) setTags((prev) => [...prev, val]);
    setTagInput('');
  };

  const removeTag = (tag: string) => setTags((prev) => prev.filter((x) => x !== tag));

  const nextDisabled = () => {
    if (step === 'info') return !title.trim();
    if (step === 'geometry') return !geometryType;
    return false;
  };

  const goNext = () => {
    if (step === 'info' && !title.trim()) return;
    if (step === 'geometry' && !geometryType) return;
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
    const invalid = fields.filter((f) => !f.name.trim());
    if (invalid.length > 0) {
      setError(t('addAsset.schemaNameRequired'));
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await createAsset({
        title: title.trim(),
        description: description.trim(),
        tags,
        type: 'dataset',
        access,
        config: {
          kind: 'vector',
          geometry_type: geometryType,
          crs,
          schema: fields.map((f) => ({
            name: f.name.trim(),
            alias: f.alias.trim(),
            dataType: f.dataType,
            nullable: f.nullable,
          })),
        },
      });
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('addAsset.submitError'));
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
          <h1 className="page-title">{t('addAsset.title')}</h1>
          <p className="page-subtitle">{t('addAsset.subtitle')}</p>
        </div>
      </div>

      {/* Stepper */}
      <div className="add-asset-stepper">
        {STEPS.map((s, i) => (
          <React.Fragment key={s}>
            {i > 0 && <div className={`add-asset-stepper-line ${i <= stepIndex ? 'add-asset-stepper-line--active' : ''}`} />}
            <div className={`add-asset-stepper-step ${i <= stepIndex ? 'add-asset-stepper-step--active' : ''}`}>
              <div className="add-asset-stepper-num">{i + 1}</div>
              <span className="add-asset-stepper-label">{t(('addAsset.step.' + s) as TranslationKey)}</span>
            </div>
          </React.Fragment>
        ))}
      </div>

      {/* Step content */}
      <div className="add-asset-card">
        {step === 'info' && (
          <div className="add-asset-step">
            <h3 className="add-asset-step-title">{t('addAsset.infoTitle')}</h3>
            <p className="add-asset-step-desc">{t('addAsset.infoDesc')}</p>

            <label className="add-asset-field">
              <span>{t('addAsset.titleLabel')} *</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('addAsset.titlePlaceholder')}
                autoFocus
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

        {step === 'geometry' && (
          <div className="add-asset-step">
            <h3 className="add-asset-step-title">{t('addAsset.geometryTitle')}</h3>
            <p className="add-asset-step-desc">{t('addAsset.geometryDesc')}</p>

            <div className="add-asset-geometry-grid">
              {GEOMETRY_OPTIONS.map((g) => (
                <button
                  key={g}
                  type="button"
                  className={`add-asset-geometry-card ${geometryType === g ? 'add-asset-geometry-card--active' : ''}`}
                  onClick={() => setGeometryType(g)}
                >
                  <span className="add-asset-geometry-icon">{GEOMETRY_ICON[g]}</span>
                  <span className="add-asset-geometry-name">{g}</span>
                  <span className="add-asset-geometry-desc">{t(('addAsset.geometryDesc.' + g) as TranslationKey)}</span>
                </button>
              ))}
            </div>

            <label className="add-asset-field">
              <span>{t('addAsset.crsLabel')}</span>
              <select value={crs} onChange={(e) => setCrs(e.target.value)}>
                <option value="EPSG:4326">EPSG:4326 – WGS 84</option>
                <option value="EPSG:3857">EPSG:3857 – Web Mercator</option>
                <option value="EPSG:23800">EPSG:23800 – UTM 46S (Indonesia)</option>
              </select>
            </label>
          </div>
        )}

        {step === 'schema' && (
          <div className="add-asset-step">
            <div className="add-asset-step-head">
              <div>
                <h3 className="add-asset-step-title">{t('addAsset.schemaTitle')}</h3>
                <p className="add-asset-step-desc">{t('addAsset.schemaDesc')}</p>
              </div>
              <button type="button" className="btn-secondary btn--sm" onClick={addField}><Plus size={14} strokeWidth={1.75} /> {t('addAsset.schemaAddField')}</button>
            </div>

            {fields.length === 0 ? (
              <div className="add-asset-schema-empty">
                <div className="add-asset-schema-empty-icon"><ClipboardList size={28} strokeWidth={1.75} /></div>
                <p>{t('addAsset.schemaEmpty')}</p>
                <button type="button" className="btn-secondary" onClick={addField}>{t('addAsset.schemaAddFirst')}</button>
              </div>
            ) : (
              <div className="add-asset-schema-list">
                <div className="add-asset-schema-row add-asset-schema-row--head">
                  <span>{t('addAsset.schemaColName')}</span>
                  <span>{t('addAsset.schemaColAlias')}</span>
                  <span>{t('addAsset.schemaColType')}</span>
                  <span>{t('addAsset.schemaColNull')}</span>
                  <span />
                </div>
                {fields.map((field) => (
                  <div key={field.id} className="add-asset-schema-row">
                    <input
                      type="text"
                      value={field.name}
                      onChange={(e) => updateField(field.id, { name: e.target.value })}
                      placeholder={t('addAsset.schemaNamePlaceholder')}
                    />
                    <input
                      type="text"
                      value={field.alias}
                      onChange={(e) => updateField(field.id, { alias: e.target.value })}
                      placeholder={t('addAsset.schemaAliasPlaceholder')}
                    />
                    <select value={field.dataType} onChange={(e) => updateField(field.id, { dataType: e.target.value })}>
                      {DATA_TYPES.map((dt) => <option key={dt} value={dt}>{dt}</option>)}
                    </select>
                    <select
                      className="add-asset-schema-null"
                      value={field.nullable ? 'y' : 'n'}
                      onChange={(e) => updateField(field.id, { nullable: e.target.value === 'y' })}
                    >
                      <option value="y">{t('addAsset.schemaNullYes')}</option>
                      <option value="n">{t('addAsset.schemaNullNo')}</option>
                    </select>
                    <button type="button" className="add-asset-schema-remove" onClick={() => removeField(field.id)} title={t('addAsset.schemaRemove')}><Trash2 size={14} strokeWidth={1.75} /></button>
                  </div>
                ))}
              </div>
            )}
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
                <span className="add-asset-review-label">{t('addAsset.geometryLabel')}</span>
                <span className="add-asset-review-value">{geometryType ?? '—'}</span>
              </div>
              <div className="add-asset-review-item">
                <span className="add-asset-review-label">{t('addAsset.crsLabel')}</span>
                <span className="add-asset-review-value">{crs}</span>
              </div>
            </div>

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

            <div className="add-asset-review-block">
              <span className="add-asset-review-label">{t('addAsset.schemaTitle')} ({fields.length})</span>
              {fields.length === 0 ? (
                <p className="add-asset-review-desc">{t('addAsset.reviewNoSchema')}</p>
              ) : (
                <table className="add-asset-review-table">
                  <thead>
                    <tr>
                      <th>{t('addAsset.schemaColName')}</th>
                      <th>{t('addAsset.schemaColAlias')}</th>
                      <th>{t('addAsset.schemaColType')}</th>
                      <th>{t('addAsset.schemaColNull')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fields.map((f) => (
                      <tr key={f.id}>
                        <td>{f.name}</td>
                        <td>{f.alias || '—'}</td>
                        <td>{f.dataType}</td>
                        <td>{f.nullable ? t('addAsset.schemaNullYes') : t('addAsset.schemaNullNo')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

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
