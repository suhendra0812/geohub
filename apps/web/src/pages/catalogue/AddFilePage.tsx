import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { createAsset, uploadAssetFile } from '../../services/api'
import { PageHeader } from '../../components/ui'
import { AssetBasicsCard, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { errMsg } from '../../components/asset/AssetPanels'
import { tx } from '../../i18n'
import '../../components/datasource/datasource.css'

/** Catalogue → Buat aset → Unggah file: any file kept as is (documents, reports, images). */
export function AddFilePage() {
  const navigate = useNavigate()
  const basics = useAssetBasics()
  const [file, setFile] = useState<File | null>(null)
  const [pct, setPct] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const saving = pct !== null

  const pick = (f: File | null) => {
    setFile(f)
    if (f && !basics.title.trim()) basics.setTitle(f.name)
  }

  const save = async () => {
    if (!file) return
    setErr(null)
    setPct(0)
    try {
      const a = await createAsset({
        title: basics.title.trim(),
        description: basics.description.trim(),
        type: 'file',
        access: basics.access,
        folder: basics.folder || undefined
      })
      await uploadAssetFile(a.id, file, setPct)
      navigate(`/catalogue/item/${a.id}`)
    } catch (e) {
      setErr(errMsg(e))
      setPct(null)
    }
  }

  return (
    <div className="page-add-asset ds-page">
      <button className="gh-btn ghost small" onClick={() => navigate(-1)} disabled={saving}>
        <ArrowLeft size={14} strokeWidth={1.75} /> {tx('Kembali', 'Back')}
      </button>
      <PageHeader
        title={tx('Unggah file', 'Upload file')}
        subtitle={tx(
          'Simpan berkas apa adanya, misalnya dokumen, laporan atau gambar. Tidak diubah menjadi dataset.',
          'Keep a file as it is, such as a document, report or image. It is not turned into a dataset.'
        )}
      />
      {err && <div className="gh-alert err">{err}</div>}
      <div className="ds-card">
        <label className="ds-form">
          <span>{tx('Berkas', 'File')} *</span>
          <input
            type="file"
            disabled={saving}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
          />
        </label>
        {saving && (
          <div>
            <div className="progress">
              <div style={{ width: `${pct}%` }} />
            </div>
            <div className="progress-legend">
              <span>{tx('Mengunggah…', 'Uploading…')}</span>
              <span>{pct}%</span>
            </div>
          </div>
        )}
      </div>
      <AssetBasicsCard basics={basics} titleLabel={tx('Judul', 'Title')} disabled={saving} />
      <div>
        <button
          className="gh-btn"
          disabled={saving || !file || !basics.title.trim()}
          onClick={() => void save()}
        >
          {saving ? tx('Mengunggah…', 'Uploading…') : tx('Unggah', 'Upload')}
        </button>
      </div>
    </div>
  )
}
