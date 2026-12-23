import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { createAsset } from '../../services/api'
import { PageHeader } from '../../components/ui'
import { AssetBasicsCard, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { errMsg } from '../../components/asset/AssetPanels'
import { tx } from '../../i18n'
import '../../components/datasource/datasource.css'

/** Catalogue → Buat Baru → Dataset baru → Tabel: data without geometry (inspection records, lookups); fields are added on its page. */
export function AddTablePage() {
  const navigate = useNavigate()
  const basics = useAssetBasics()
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
        config: { kind: 'table', geometry_type: 'none', schema: [] },
        folder: basics.folder || undefined
      })
      navigate(`/catalogue/item/${a.id}?tab=data`)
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
        title={tx('Tabel baru', 'New table')}
        subtitle={tx(
          'Data tanpa geometri, misalnya catatan inspeksi atau tabel rujukan. Kolomnya ditambahkan setelah tabel dibuat.',
          'Data without geometry, such as inspection records or lookup tables. Add its columns after the table is created.'
        )}
      />
      {err && <div className="gh-alert err">{err}</div>}
      <AssetBasicsCard
        basics={basics}
        titleLabel={tx('Nama tabel', 'Table name')}
        placeholder={tx('mis. Catatan inspeksi', 'e.g. Inspection records')}
        disabled={saving}
      />
      <div>
        <button
          className="gh-btn"
          disabled={saving || !basics.title.trim()}
          onClick={() => void save()}
        >
          {saving ? tx('Membuat…', 'Creating…') : tx('Buat tabel', 'Create table')}
        </button>
      </div>
    </div>
  )
}
