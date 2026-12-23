import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy, Layers, Map as MapIcon, QrCode } from 'lucide-react'
import { fetchAsset } from '../../services/api'
import { deploymentMapId, fieldUrl } from '../../services/api/fieldDeployments'
import { fieldLayerMode } from '../../lib/fieldLayers'
import type { LayerItem } from '../../types/map'
import type { PortalAsset } from '../../types/portal'
import { tx } from '../../i18n'

const roleOf = (l: LayerItem): string => {
  const mode = fieldLayerMode(l)
  if (mode === 'online') return tx('hanya online', 'online only')
  return mode === 'dataset' && l.fieldEditable
    ? tx('bisa diedit', 'editable')
    : tx('hanya-baca', 'read-only')
}

/** What a field deployment offers: its map, the role of each layer, and the link officers open. */
export function FieldDeploymentPanel({ asset }: { asset: PortalAsset }) {
  const mapId = deploymentMapId(asset)
  const [map, setMap] = useState<PortalAsset | null | undefined>(undefined)
  const [qr, setQr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const url = fieldUrl(asset.id)

  useEffect(() => {
    setMap(undefined)
    fetchAsset(mapId)
      .then(setMap)
      .catch(() => setMap(null))
  }, [mapId])
  useEffect(() => {
    let alive = true
    void import('qrcode-generator').then(({ default: qrcode }) => {
      const q = qrcode(0, 'M')
      q.addData(url)
      q.make()
      if (alive) setQr(q.createDataURL(5, 2))
    })
    return () => {
      alive = false
    }
  }, [url])

  const layers = (Array.isArray(map?.config?.layers) ? map.config.layers : []) as LayerItem[]
  return (
    <>
      <section className="ad-section">
        <div className="ad-section-head">
          <h2>
            <QrCode size={16} strokeWidth={1.75} /> {tx('Buka di ponsel', 'Open on a phone')}
          </h2>
        </div>
        <div className="ad-handoff">
          {qr && <img src={qr} alt={tx('Kode QR tautan Field', 'QR code of the Field link')} />}
          <div>
            <p className="gh-muted">
              {tx(
                'Pindai kode atau kirim tautannya. Petugas masuk dengan akunnya sendiri, dan membutuhkan akses ke peta Field ini, peta sumbernya, dan dataset di dalamnya.',
                'Scan the code or send the link. Officers sign in with their own account, and need access to this deployment, its map and the datasets in it.'
              )}
            </p>
            <span className="ad-inline">
              <code>{url}</code>
              <button
                className="ui-icon-btn sm"
                title={tx('Salin tautan', 'Copy link')}
                onClick={() => {
                  void navigator.clipboard?.writeText(url).then(() => {
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1500)
                  })
                }}
              >
                {copied ? (
                  <Check size={14} strokeWidth={2} />
                ) : (
                  <Copy size={14} strokeWidth={1.75} />
                )}
              </button>
            </span>
          </div>
        </div>
      </section>
      <section className="ad-section">
        <div className="ad-section-head">
          <h2>
            <Layers size={16} strokeWidth={1.75} /> {tx('Peta dan layer', 'Map and layers')}
          </h2>
        </div>
        {map === null && (
          <div className="gh-alert err">
            {tx(
              'Petanya sudah dihapus atau Anda tidak punya akses. Petugas tanpa akses ke peta juga tidak bisa membukanya di Field.',
              'The map was deleted or you have no access to it. Officers without access to the map cannot open it in Field either.'
            )}
          </div>
        )}
        {map && (
          <>
            <p>
              <Link to={`/catalogue/item/${map.id}`} className="ad-inline">
                <MapIcon size={14} strokeWidth={1.75} /> {map.title}
              </Link>
            </p>
            {layers.length === 0 ? (
              <p className="gh-muted">{tx('Belum ada layer.', 'No layers yet.')}</p>
            ) : (
              <ol className="ad-layers">
                {layers.map((l, i) => (
                  <li key={l.id}>
                    <span className="ad-layer-idx">{i + 1}</span>
                    <div className="ad-layer-main">
                      <span className="ad-layer-title">{l.name}</span>
                    </div>
                    <span className="ad-chip">{roleOf(l)}</span>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </section>
    </>
  )
}
