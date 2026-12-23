import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plug } from 'lucide-react'
import {
  createDataSource,
  listDataSourceKinds,
  type DataSourceKind,
  type DsConfigField
} from '../../services/api'
import {
  ConfigForm,
  fieldLabel,
  fieldText,
  initialValues,
  splitValues,
  visibleFields,
  type ConfigValues
} from '../../components/datasource/ConfigForm'
import { basicsStep, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { CreatePage, Facts, StepForm, useCancel } from '../../components/catalogue/StepForm'
import { tx } from '../../i18n'

/**
 * Catalogue → Buat Baru → Database / Layanan eksternal: a connection saved as its own item, read-only (nothing is copied).
 * `?group=database` lists the database kinds, `?group=external` the others; `?kind=arcgis` starts on one kind.
 */
export function AddDataSourcePage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const group = params.get('group')
  const wanted = params.get('kind')
  const [kinds, setKinds] = useState<DataSourceKind[]>([])
  const [kind, setKind] = useState('')
  const cancel = useCancel()
  const basics = useAssetBasics()
  const [values, setValues] = useState<ConfigValues>({})
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    listDataSourceKinds()
      .then((all) => {
        const k = all.filter((x) =>
          wanted
            ? x.kind === wanted
            : group === 'database'
              ? x.category === 'database'
              : group === 'external'
                ? x.category !== 'database'
                : true
        )
        setKinds(k)
        // One choice needs no picking: open its form straight away.
        if (k.length === 1) {
          setKind(k[0].kind)
          setValues(initialValues(k[0].config_schema))
        }
      })
      .catch((e) => setErr((e as Error).message))
  }, [group, wanted])
  const info = useMemo(() => kinds.find((k) => k.kind === kind), [kinds, kind])
  const missing = info
    ? visibleFields(info.config_schema, values).filter(
        (f) => f.required && !String(values[f.name] ?? '').trim()
      )
    : []

  const pick = (k: string) => {
    if (k === kind) return
    setKind(k)
    const i = kinds.find((x) => x.kind === k)
    setValues(i ? initialValues(i.config_schema) : {})
  }

  const save = async () => {
    if (!info) return
    setErr(null)
    setSaving(true)
    try {
      const { settings, secrets } = splitValues(info.config_schema, values)
      const a = await createDataSource({
        title: basics.title.trim(),
        description: basics.description.trim(),
        kind,
        settings,
        secrets,
        folder: basics.folder || undefined
      })
      navigate(`/catalogue/item/${a.id}?tab=source`)
    } catch (e) {
      setErr((e as Error).message)
      setSaving(false)
    }
  }

  /** Of a password or token only that it was filled in. */
  const shownValue = (f: DsConfigField) =>
    f.secret ? (values[f.name] ? tx('Sudah diisi', 'Filled in') : '') : fieldText(f, values)

  return (
    <CreatePage
      title={
        group === 'database'
          ? tx('Database baru', 'New database')
          : group === 'external' || wanted
            ? tx('Layanan eksternal baru', 'New external service')
            : tx('Sumber data baru', 'New data source')
      }
      subtitle={tx(
        'Simpan koneksi hanya-baca. Datanya dijelajahi dan dipratinjau langsung dari sumbernya; tidak ada salinan yang disimpan di GeoHub.',
        'Save a read-only connection. Its data is browsed and previewed live from the source; no copy is kept in GeoHub.'
      )}
      error={err}
    >
      <StepForm
        busy={saving}
        submitLabel={tx('Simpan sumber data', 'Save data source')}
        busyLabel={tx('Menyimpan…', 'Saving…')}
        onSubmit={() => void save()}
        onCancel={cancel}
        steps={[
          // One kind needs no choosing.
          ...(kinds.length === 1
            ? []
            : [
                {
                  id: 'kind',
                  title: tx('Jenis', 'Type'),
                  missing: info ? [] : [tx('jenis sumber', 'the type of source')],
                  body: (
                    <div className="ds-kinds">
                      {kinds.map((k) => (
                        <button
                          key={k.kind}
                          type="button"
                          aria-pressed={k.kind === kind}
                          className={`ds-kind${k.kind === kind ? ' on' : ''}`}
                          onClick={() => pick(k.kind)}
                        >
                          <Plug size={16} strokeWidth={1.75} />
                          <span>{k.label}</span>
                        </button>
                      ))}
                    </div>
                  ),
                  review: info && <Facts rows={[[tx('Jenis', 'Type'), info.label]]} />
                }
              ]),
          {
            id: 'connection',
            title: tx('Koneksi', 'Connection'),
            missing: missing.map(fieldLabel),
            body: info && (
              <>
                <ConfigForm schema={info.config_schema} values={values} onChange={setValues} />
                <p className="gh-muted small">
                  {tx(
                    'Password dan token disimpan terenkripsi dan tidak pernah ditampilkan lagi. Uji koneksi tersedia setelah disimpan.',
                    'Passwords and tokens are stored encrypted and never shown again. You can test the connection after saving.'
                  )}
                </p>
              </>
            ),
            review: info && (
              <Facts
                rows={visibleFields(info.config_schema, values).map((f) => [
                  fieldLabel(f),
                  shownValue(f)
                ])}
              />
            )
          },
          basicsStep(basics, info && info.category !== 'database' ? 'service' : 'datasource', {
            titleLabel: tx('Nama sumber data', 'Data source name'),
            placeholder: tx('mis. GIS Server PDAM', 'e.g. Utility GIS server'),
            noAccess: true
          })
        ]}
      />
      <p className="gh-muted small">
        {tx(
          'Koneksi tetap pribadi; bagikan dari halamannya setelah disimpan.',
          'The connection stays private; share it from its page after saving.'
        )}
      </p>
    </CreatePage>
  )
}
