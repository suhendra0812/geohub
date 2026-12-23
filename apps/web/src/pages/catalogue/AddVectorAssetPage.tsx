import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { useLanguage, tx } from '../../i18n'
import { TranslationKey } from '../../i18n/translations'
import { GeometryType } from '../../types/map'
import { createAsset } from '../../services/api'
import { PageHeader } from '../../components/ui'
import { AssetBasicsCard, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { errMsg } from '../../components/asset/AssetPanels'
import '../../components/datasource/datasource.css'

interface SchemaField {
  id: string
  name: string
  alias: string
  dataType: string
  nullable: boolean
}

const GEOMETRY_OPTIONS: GeometryType[] = [
  'Point',
  'LineString',
  'Polygon',
  'MultiPoint',
  'MultiLineString',
  'MultiPolygon'
]
const DATA_TYPES = ['text', 'integer', 'decimal', 'boolean', 'date']

let fieldCounter = 0

/** Catalogue → Buat Baru → Dataset baru → Dataset vektor: an empty vector dataset (geometry, CRS, fields), same layout as the file-import flow. */
export function AddVectorAssetPage() {
  const { t } = useLanguage()
  const navigate = useNavigate()
  const basics = useAssetBasics()
  const [geometryType, setGeometryType] = useState<GeometryType | null>(null)
  const [crs, setCrs] = useState('EPSG:4326')
  const [fields, setFields] = useState<SchemaField[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const addField = () =>
    setFields((prev) => [
      ...prev,
      { id: `f${++fieldCounter}`, name: '', alias: '', dataType: 'text', nullable: true }
    ])
  const updateField = (id: string, patch: Partial<SchemaField>) =>
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)))
  const removeField = (id: string) => setFields((prev) => prev.filter((f) => f.id !== id))

  const missing = [
    !geometryType && tx('jenis geometri', 'geometry type'),
    !basics.title.trim() && tx('judul', 'title'),
    fields.some((f) => !f.name.trim()) && tx('nama setiap kolom', 'a name for every column')
  ].filter(Boolean) as string[]

  const save = async () => {
    setErr(null)
    setSaving(true)
    try {
      const a = await createAsset({
        title: basics.title.trim(),
        description: basics.description.trim(),
        type: 'dataset',
        access: basics.access,
        folder: basics.folder || undefined,
        config: {
          kind: 'vector',
          geometry_type: geometryType,
          crs,
          schema: fields.map((f) => ({
            name: f.name.trim(),
            alias: f.alias.trim(),
            dataType: f.dataType,
            nullable: f.nullable
          }))
        }
      })
      navigate(`/catalogue/item/${a.id}`)
    } catch (e) {
      setErr(errMsg(e))
      setSaving(false)
    }
  }

  return (
    <div className="page-add-asset ds-page">
      <button className="gh-btn ghost small" onClick={() => navigate(-1)} disabled={saving}>
        <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Kembali', 'Back')}
      </button>
      <PageHeader
        title={tx('Dataset vektor baru', 'New vector dataset')}
        subtitle={tx(
          'Buat dataset kosong: pilih jenis geometri, CRS dan kolom. Fitur ditambahkan lewat Map Studio atau lapangan.',
          'Create an empty dataset: pick the geometry type, CRS and columns. Features are added in Map Studio or in the field.'
        )}
      />
      {err && <div className="gh-alert err">{err}</div>}

      <div className="ds-card">
        <fieldset className="ds-form" disabled={saving}>
          <legend>{tx('Geometri', 'Geometry')}</legend>
          {GEOMETRY_OPTIONS.map((g) => (
            <label key={g} className="ds-radio">
              <input
                type="radio"
                name="geometry"
                checked={geometryType === g}
                onChange={() => setGeometryType(g)}
              />
              <span>
                <strong>{g}</strong>{' '}
                <span className="gh-muted small">
                  {t(('addAsset.geometryDesc.' + g) as TranslationKey)}
                </span>
              </span>
            </label>
          ))}
          <label>
            <span>{t('addAsset.crsLabel')}</span>
            <select value={crs} onChange={(e) => setCrs(e.target.value)}>
              <option value="EPSG:4326">EPSG:4326 – WGS 84</option>
              <option value="EPSG:3857">EPSG:3857 – Web Mercator</option>
              <option value="EPSG:23800">EPSG:23800 – UTM 46S (Indonesia)</option>
            </select>
          </label>
        </fieldset>
      </div>

      <div className="ds-card">
        <div className="ds-card-head">
          <strong>{tx('Kolom', 'Columns')}</strong>
          <button type="button" className="gh-btn ghost small" disabled={saving} onClick={addField}>
            <Plus size={14} strokeWidth={1.75} /> {tx('Tambah kolom', 'Add column')}
          </button>
        </div>
        {fields.length === 0 ? (
          <p className="gh-muted small">
            {tx(
              'Belum ada kolom. Bisa ditambahkan nanti dari halaman dataset.',
              'No columns yet. You can add them later on the dataset page.'
            )}
          </p>
        ) : (
          fields.map((f) => (
            <div key={f.id} className="ds-row">
              <label>
                <span>{t('addAsset.schemaColName')}</span>
                <input
                  value={f.name}
                  disabled={saving}
                  onChange={(e) => updateField(f.id, { name: e.target.value })}
                  placeholder={t('addAsset.schemaNamePlaceholder')}
                />
              </label>
              <label>
                <span>{t('addAsset.schemaColAlias')}</span>
                <input
                  value={f.alias}
                  disabled={saving}
                  onChange={(e) => updateField(f.id, { alias: e.target.value })}
                  placeholder={t('addAsset.schemaAliasPlaceholder')}
                />
              </label>
              <label>
                <span>{t('addAsset.schemaColType')}</span>
                <select
                  value={f.dataType}
                  disabled={saving}
                  onChange={(e) => updateField(f.id, { dataType: e.target.value })}
                >
                  {DATA_TYPES.map((dt) => (
                    <option key={dt} value={dt}>
                      {dt}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('addAsset.schemaColNull')}</span>
                <select
                  value={f.nullable ? 'y' : 'n'}
                  disabled={saving}
                  onChange={(e) => updateField(f.id, { nullable: e.target.value === 'y' })}
                >
                  <option value="y">{t('addAsset.schemaNullYes')}</option>
                  <option value="n">{t('addAsset.schemaNullNo')}</option>
                </select>
              </label>
              <button
                type="button"
                className="gh-btn ghost small"
                disabled={saving}
                onClick={() => removeField(f.id)}
                title={t('addAsset.schemaRemove')}
                aria-label={t('addAsset.schemaRemove')}
              >
                <Trash2 size={14} strokeWidth={1.75} />
              </button>
            </div>
          ))
        )}
      </div>

      <AssetBasicsCard
        basics={basics}
        titleLabel={tx('Judul dataset', 'Dataset title')}
        disabled={saving}
      />
      {missing.length > 0 && (
        <p className="gh-muted small">
          {tx('Lengkapi: {list}', 'Still needed: {list}', { list: missing.join(', ') })}
        </p>
      )}
      <div>
        <button
          className="gh-btn"
          disabled={saving || missing.length > 0}
          onClick={() => void save()}
        >
          {saving ? tx('Membuat…', 'Creating…') : tx('Buat dataset', 'Create dataset')}
        </button>
      </div>
    </div>
  )
}
