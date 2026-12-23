import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createAsset, uploadAssetFile } from '../../services/api'
import { formatBytes } from '../../components/ui'
import { basicsStep, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { FilePicker } from '../../components/catalogue/FilePicker'
import { CreatePage, Facts, StepForm, useCancel } from '../../components/catalogue/StepForm'
import { errMsg } from '../../components/asset/AssetPanels'
import { tx } from '../../i18n'

/** Catalogue → Create → Upload file: any file kept as is (documents, reports, images). */
export function AddFilePage() {
  const navigate = useNavigate()
  const cancel = useCancel()
  const basics = useAssetBasics()
  const [file, setFile] = useState<File | null>(null)
  const [pct, setPct] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const pick = (f: File) => {
    // A title taken from the previous file goes with it.
    if (!basics.title.trim() || basics.title === file?.name) basics.setTitle(f.name)
    setFile(f)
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
    <CreatePage
      title={tx('Unggah file', 'Upload file')}
      subtitle={tx(
        'Simpan file apa adanya, misalnya dokumen, laporan atau gambar. Tidak diubah menjadi dataset.',
        'Keep a file as it is, such as a document, report or image. It is not turned into a dataset.'
      )}
      error={err}
    >
      <StepForm
        busy={pct !== null}
        progress={pct}
        submitLabel={tx('Unggah', 'Upload')}
        busyLabel={tx('Mengunggah…', 'Uploading…')}
        onSubmit={() => void save()}
        onCancel={cancel}
        steps={[
          {
            id: 'file',
            title: tx('File', 'File'),
            body: <FilePicker file={file} onPick={pick} />,
            missing: file ? [] : [tx('file', 'file')],
            review: file && (
              <Facts
                rows={[
                  [tx('Nama file', 'File name'), file.name],
                  [tx('Ukuran', 'Size'), formatBytes(file.size)]
                ]}
              />
            )
          },
          basicsStep(basics, 'file', { titleLabel: tx('Judul', 'Title') })
        ]}
      />
    </CreatePage>
  )
}
