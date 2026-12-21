import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Plug } from 'lucide-react'
import { createDataSource, listDataSourceKinds, type DataSourceKind } from '../../services/api'
import {
  ConfigForm,
  initialValues,
  splitValues,
  visibleFields,
  type ConfigValues
} from '../../components/datasource/ConfigForm'
import { PageHeader } from '../../components/ui'
import { AssetBasicsCard, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { tx } from '../../i18n'
import '../../components/datasource/datasource.css'

/**
 * Catalogue → Buat aset → Database / Layanan eksternal: a connection saved as its own item, read-only (nothing is copied).
 * `?group=database` lists the database kinds, `?group=external` the others; `?kind=arcgis` starts on one kind.
 */
export function AddDataSourcePage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const group = params.get('group')
  const wanted = params.get('kind')
  const [kinds, setKinds] = useState<DataSourceKind[]>([])
  const [kind, setKind] = useState('')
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
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page-add-asset ds-page">
      <button className="gh-btn ghost small" onClick={() => navigate(-1)}>
        <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Kembali', 'Back')}
      </button>
      <PageHeader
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
      />
      {err && <div className="gh-alert err">{err}</div>}
      <div className="ds-kinds" style={kinds.length === 1 ? { display: 'none' } : undefined}>
        {kinds.map((k) => (
          <button
            key={k.kind}
            className={`ds-kind${k.kind === kind ? ' on' : ''}`}
            onClick={() => pick(k.kind)}
          >
            <Plug size={16} strokeWidth={1.75} />
            <span>{k.label}</span>
          </button>
        ))}
      </div>
      {info && (
        <>
          <div className="ds-card">
            <ConfigForm schema={info.config_schema} values={values} onChange={setValues} />
            <p className="gh-muted small">
              {tx(
                'Password dan token disimpan terenkripsi dan tidak pernah ditampilkan lagi. Uji koneksi tersedia setelah disimpan.',
                'Passwords and tokens are stored encrypted and never shown again. You can test the connection after saving.'
              )}
            </p>
          </div>
          <AssetBasicsCard
            basics={basics}
            titleLabel={tx('Nama sumber data', 'Data source name')}
            placeholder={tx('mis. GIS Server PDAM', 'e.g. Utility GIS server')}
            noAccess
            disabled={saving}
          />
          <p className="gh-muted small">
            {tx(
              'Koneksi tetap pribadi; bagikan dari halamannya setelah disimpan.',
              'The connection stays private; share it from its page after saving.'
            )}
          </p>
          <div>
            <button
              className="gh-btn"
              disabled={saving || !basics.title.trim() || missing.length > 0}
              onClick={() => void save()}
            >
              {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan sumber data', 'Save data source')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
