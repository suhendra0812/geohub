import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLanguage, tx } from '../../i18n'
import { TranslationKey } from '../../i18n/translations'
import { GeometryType } from '../../types/map'
import { createAsset } from '../../services/api'
import { basicsStep, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { fieldsStep, useFieldBuilder } from '../../components/catalogue/FieldBuilder'
import { CreatePage, Facts, StepForm, useCancel } from '../../components/catalogue/StepForm'
import { errMsg } from '../../components/asset/AssetPanels'

const GEOMETRY_OPTIONS: GeometryType[] = [
  'Point',
  'LineString',
  'Polygon',
  'MultiPoint',
  'MultiLineString',
  'MultiPolygon'
]
const CRS_OPTIONS = [
  ['EPSG:4326', 'EPSG:4326 – WGS 84'],
  ['EPSG:3857', 'EPSG:3857 – Web Mercator'],
  ['EPSG:23800', 'EPSG:23800 – UTM 46S (Indonesia)']
]

/** Catalogue → Create → New dataset → Vector dataset: an empty dataset (geometry, CRS, fields). */
export function AddVectorAssetPage() {
  const { t } = useLanguage()
  const navigate = useNavigate()
  const cancel = useCancel()
  const basics = useAssetBasics()
  const builder = useFieldBuilder()
  const [geometryType, setGeometryType] = useState<GeometryType | null>(null)
  const [crs, setCrs] = useState('EPSG:4326')
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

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
        config: { kind: 'vector', geometry_type: geometryType, crs, schema: builder.fields }
      })
      navigate(`/catalogue/item/${a.id}`)
    } catch (e) {
      setErr(errMsg(e))
      setSaving(false)
    }
  }

  return (
    <CreatePage
      title={tx('Dataset vektor baru', 'New vector dataset')}
      subtitle={tx(
        'Buat dataset kosong. Fiturnya ditambahkan lewat Map Studio atau di lapangan.',
        'Create an empty dataset. Its features are added in Map Studio or in the field.'
      )}
      error={err}
    >
      <StepForm
        busy={saving}
        submitLabel={tx('Buat dataset', 'Create dataset')}
        busyLabel={tx('Membuat…', 'Creating…')}
        onSubmit={() => void save()}
        onCancel={cancel}
        steps={[
          {
            id: 'geometry',
            title: tx('Geometri', 'Geometry'),
            missing: geometryType ? [] : [tx('jenis geometri', 'geometry type')],
            review: (
              <Facts
                rows={[
                  [tx('Jenis', 'Type'), geometryType],
                  ['CRS', CRS_OPTIONS.find(([v]) => v === crs)?.[1]]
                ]}
              />
            ),
            body: (
              <div className="ds-form">
                <div
                  className="ds-options"
                  role="radiogroup"
                  aria-label={tx('Jenis geometri', 'Geometry type')}
                >
                  {GEOMETRY_OPTIONS.map((g) => (
                    <label key={g} className="ds-radio">
                      <input
                        type="radio"
                        name="geometry"
                        checked={geometryType === g}
                        onChange={() => setGeometryType(g)}
                      />
                      <strong>{g}</strong>
                      <small className="gh-muted">
                        {t(('addAsset.geometryDesc.' + g) as TranslationKey)}
                      </small>
                    </label>
                  ))}
                </div>
                <label>
                  <span>{t('addAsset.crsLabel')}</span>
                  <select value={crs} onChange={(e) => setCrs(e.target.value)}>
                    {CRS_OPTIONS.map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )
          },
          fieldsStep(builder),
          basicsStep(basics, 'dataset', { titleLabel: tx('Judul dataset', 'Dataset title') })
        ]}
      />
    </CreatePage>
  )
}
