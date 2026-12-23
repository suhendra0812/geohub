// Upload a GeoTIFF as a hosted raster. The API converts it to a COG in EPSG:3857 in the background.

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createAsset, processRaster, uploadAssetFile } from '../../services/api/assets'
import { formatBytes } from '../../components/ui'
import { errMsg } from '../../components/asset/AssetPanels'
import { basicsStep, useAssetBasics } from '../../components/catalogue/AssetBasics'
import { FilePicker } from '../../components/catalogue/FilePicker'
import { CreatePage, Facts, StepForm, useCancel } from '../../components/catalogue/StepForm'
import { tx } from '../../i18n'

const stem = (name: string) => name.replace(/\.[^.]+$/, '')

export function AddRasterAssetPage() {
  const navigate = useNavigate()
  const cancel = useCancel()
  const basics = useAssetBasics()
  const [file, setFile] = useState<File | null>(null)
  const [crs, setCrs] = useState('')
  const [pct, setPct] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const pick = (f: File) => {
    // Dropping a file goes past the filter of the file dialog.
    if (!/\.tiff?$/i.test(f.name))
      return setErr(
        tx('Pilih file GeoTIFF (.tif atau .tiff).', 'Choose a GeoTIFF file (.tif or .tiff).')
      )
    setErr(null)
    // A name taken from the previous file goes with it.
    if (!basics.title.trim() || (file && basics.title === stem(file.name)))
      basics.setTitle(stem(f.name))
    setFile(f)
  }

  async function save() {
    if (!file) return
    setErr(null)
    setPct(0)
    try {
      const asset = await createAsset({
        title: basics.title.trim(),
        description: basics.description.trim(),
        type: 'raster',
        access: basics.access,
        folder: basics.folder || undefined
      })
      await uploadAssetFile(asset.id, file, setPct)
      await processRaster(asset.id, crs.trim())
      navigate(`/catalogue/item/${asset.id}`)
    } catch (e) {
      setErr(errMsg(e))
      setPct(null)
    }
  }

  return (
    <CreatePage
      title={tx('Raster baru', 'New raster')}
      subtitle={tx(
        'Unggah GeoTIFF (orthophoto, DEM). File diubah menjadi Cloud Optimized GeoTIFF dalam EPSG:3857 dan bisa dipakai sebagai layer di Map Studio.',
        'Upload a GeoTIFF (orthophoto, DEM). It is converted to a Cloud Optimized GeoTIFF in EPSG:3857 and can be used as a layer in Map Studio.'
      )}
      error={err}
    >
      <StepForm
        busy={pct !== null}
        progress={pct}
        submitLabel={tx('Unggah dan proses', 'Upload and process')}
        busyLabel={tx('Mengunggah…', 'Uploading…')}
        onSubmit={() => void save()}
        onCancel={cancel}
        steps={[
          {
            id: 'file',
            title: tx('File', 'File'),
            missing: file ? [] : [tx('file GeoTIFF', 'a GeoTIFF file')],
            body: (
              <>
                <FilePicker
                  file={file}
                  accept=".tif,.tiff,image/tiff"
                  hint="GeoTIFF (.tif, .tiff)"
                  onPick={pick}
                />
                {file && (
                  <div className="ds-form">
                    <label>
                      <span>
                        {tx(
                          'CRS sumber (jika file tidak menyebutkannya)',
                          'Source CRS (when the file declares none)'
                        )}
                      </span>
                      <input
                        value={crs}
                        onChange={(e) => setCrs(e.target.value)}
                        placeholder="EPSG:32748"
                      />
                    </label>
                  </div>
                )}
              </>
            ),
            review: file && (
              <Facts
                rows={[
                  [tx('Nama file', 'File name'), file.name],
                  [tx('Ukuran', 'Size'), formatBytes(file.size)],
                  [tx('CRS sumber', 'Source CRS'), crs.trim() || tx('Dari file', 'From the file')]
                ]}
              />
            )
          },
          basicsStep(basics, 'raster', { titleLabel: tx('Nama raster', 'Raster name') })
        ]}
      />
    </CreatePage>
  )
}
