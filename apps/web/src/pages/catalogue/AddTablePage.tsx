import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createAsset } from '../../services/api'
import { basicsStep, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { fieldsStep, useFieldBuilder } from '../../components/catalogue/FieldBuilder'
import { CreatePage, StepForm, useCancel } from '../../components/catalogue/StepForm'
import { errMsg } from '../../components/asset/AssetPanels'
import { tx } from '../../i18n'

/** Catalogue → Create → New dataset → Table: data without geometry (inspection records, lookups). */
export function AddTablePage() {
  const navigate = useNavigate()
  const cancel = useCancel()
  const basics = useAssetBasics()
  const builder = useFieldBuilder()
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
        config: { kind: 'table', geometry_type: 'none', schema: builder.fields },
        folder: basics.folder || undefined
      })
      navigate(`/catalogue/item/${a.id}?tab=data`)
    } catch (e) {
      setErr(errMsg(e))
      setSaving(false)
    }
  }

  return (
    <CreatePage
      title={tx('Tabel baru', 'New table')}
      subtitle={tx(
        'Data tanpa geometri, misalnya catatan inspeksi atau tabel rujukan.',
        'Data without geometry, such as inspection records or lookup tables.'
      )}
      error={err}
    >
      <StepForm
        busy={saving}
        submitLabel={tx('Buat tabel', 'Create table')}
        busyLabel={tx('Membuat…', 'Creating…')}
        onSubmit={() => void save()}
        onCancel={cancel}
        steps={[
          fieldsStep(builder),
          basicsStep(basics, 'dataset', {
            titleLabel: tx('Nama tabel', 'Table name'),
            placeholder: tx('mis. Catatan inspeksi', 'e.g. Inspection records')
          })
        ]}
      />
    </CreatePage>
  )
}
