// Hosted raster: processing status, what the COG holds, and a retry for a file that needs a CRS.

import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { tx } from '../../i18n'
import type { PortalAsset } from '../../types/portal'
import { processRaster, type RasterInfo } from '../../services/api/assets'
import { errMsg } from './AssetPanels'
import '../datasource/datasource.css'

export function rasterOf(a: PortalAsset): RasterInfo | null {
  const r = (a.config as { raster?: RasterInfo } | undefined)?.raster
  return r ?? null
}

export function RasterPanel({
  asset,
  canEdit,
  onChanged
}: {
  asset: PortalAsset
  canEdit: boolean
  onChanged: () => void
}) {
  const info = rasterOf(asset)
  const [crs, setCrs] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const processing = info?.status === 'processing'

  useEffect(() => {
    if (!processing) return
    const t = setInterval(onChanged, 3000)
    return () => clearInterval(t)
  }, [processing, onChanged])

  async function run() {
    setBusy(true)
    setError(null)
    try {
      await processRaster(asset.id, crs)
      onChanged()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="ad-section">
      <div className="ad-section-head">
        <h2>Raster</h2>
      </div>
      {processing && (
        <p className="gh-muted">
          <Loader2 size={14} className="spin" />{' '}
          {tx('Raster sedang diproses menjadi COG…', 'Converting the raster to a COG…')}
        </p>
      )}
      {info?.status === 'ready' && (
        <dl className="ad-facts-list">
          <dt>{tx('Ukuran', 'Size')}</dt>
          <dd>
            {info.width} × {info.height} px · {info.bands} {tx('band', 'band(s)')} ·{' '}
            {info.data_type}
          </dd>
          {info.source_epsg != null && (
            <>
              <dt>{tx('CRS asal', 'Source CRS')}</dt>
              <dd>EPSG:{info.source_epsg}</dd>
            </>
          )}
          <dt>{tx('Disimpan sebagai', 'Stored as')}</dt>
          <dd>COG · EPSG:3857</dd>
        </dl>
      )}
      {info?.status === 'error' && <div className="gh-alert err">{info.message}</div>}
      {!info && (
        <p className="gh-muted">
          {tx('Berkas belum diproses.', 'The file has not been processed yet.')}
        </p>
      )}
      {canEdit && !processing && info?.status !== 'ready' && (
        <div className="ds-form">
          <label>
            {tx(
              'CRS sumber (jika berkas tidak menyebutkannya)',
              'Source CRS (when the file declares none)'
            )}
            <input value={crs} onChange={(e) => setCrs(e.target.value)} placeholder="EPSG:32748" />
          </label>
          <button className="gh-btn" disabled={busy} onClick={() => void run()}>
            <RefreshCw size={16} strokeWidth={1.75} /> {tx('Proses', 'Process')}
          </button>
        </div>
      )}
      {error && <div className="gh-alert err">{error}</div>}
    </section>
  )
}
