import { useEffect, useState } from 'react'
import { AlertTriangle, ExternalLink, Pencil } from 'lucide-react'
import { fetchFolders, type ContentFolder } from '../services/api'
import { createDeployment, deploymentsOf } from '../services/api/fieldDeployments'
import { fieldLayerMode } from '../lib/fieldLayers'
import type { LayerItem } from '../types/map'
import type { PortalAsset } from '../types/portal'
import { tx } from '../i18n'

/** "Deploy to Field": offers the saved map to GeoHub Field as a deployment of its own. */
export function DeployFieldDialog({
  mapId,
  mapTitle,
  layers,
  onClose
}: {
  mapId: string
  mapTitle: string
  layers: LayerItem[]
  onClose: () => void
}) {
  const [title, setTitle] = useState(mapTitle)
  const [desc, setDesc] = useState('')
  const [folder, setFolder] = useState('')
  const [folders, setFolders] = useState<ContentFolder[]>([])
  const [existing, setExisting] = useState<PortalAsset[]>([])
  const [created, setCreated] = useState<PortalAsset | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editable = layers.filter((l) => l.fieldEditable && fieldLayerMode(l) === 'dataset')

  useEffect(() => {
    deploymentsOf(mapId)
      .then(setExisting)
      .catch(() => {})
    fetchFolders()
      .then((r) => setFolders(r.folders))
      .catch(() => {})
  }, [mapId])

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      setCreated(await createDeployment(mapId, title.trim(), desc.trim(), folder || undefined))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const link = (a: PortalAsset) => (
    <a className="lp-link" href={`/catalogue/item/${a.id}`} target="_blank" rel="noreferrer">
      {a.title} <ExternalLink size={12} strokeWidth={1.75} />
    </a>
  )

  return (
    <div className="save-map-overlay" onClick={() => !busy && onClose()}>
      <div
        className="save-map-modal"
        role="dialog"
        aria-label={tx('Deploy ke Field', 'Deploy to Field')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="save-map-header">
          <h3>{tx('Deploy ke Field', 'Deploy to Field')}</h3>
          <button
            className="save-map-close"
            onClick={onClose}
            disabled={busy}
            aria-label={tx('Tutup', 'Close')}
          >
            &times;
          </button>
        </div>
        {created ? (
          <div className="save-map-body">
            <div className="save-map-msg ok">
              {tx('Peta Field dibuat.', 'Deployment created.')} {link(created)}
            </div>
            <p className="lp-hint block">
              {tx(
                'Buka halamannya untuk membagikannya ke tim lapangan dan mengambil tautan atau kode QR.',
                'Open its page to share it with the field team and to get the link or QR code.'
              )}
            </p>
          </div>
        ) : (
          <div className="save-map-body">
            <div className="deploy-layers">
              {editable.length ? (
                <>
                  <strong>{tx('Bisa diedit di Field', 'Editable in Field')}</strong>
                  <ul>
                    {editable.map((l) => (
                      <li key={l.id}>
                        <Pencil size={12} strokeWidth={1.75} /> {l.name}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="deploy-warn">
                  <AlertTriangle size={15} strokeWidth={1.75} />
                  <span>
                    {tx(
                      'Belum ada layer yang bisa diedit, jadi petugas hanya bisa melihat. Aktifkan “Bisa diedit di Field” di tab Sumber pada layer.',
                      'No layer is editable yet, so officers can only view. Turn on “Editable in Field” in a layer’s Source tab.'
                    )}
                  </span>
                </div>
              )}
            </div>
            {existing.length > 0 && (
              <div className="deploy-layers">
                <strong>{tx('Peta Field dari peta ini', 'Deployments of this map')}</strong>
                <ul>
                  {existing.map((a) => (
                    <li key={a.id}>{link(a)}</li>
                  ))}
                </ul>
              </div>
            )}
            <label className="save-map-field">
              <span>{tx('Judul peta Field', 'Deployment title')}</span>
              <input
                type="text"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
                disabled={busy}
                autoFocus
              />
            </label>
            <label className="save-map-field">
              <span>{tx('Deskripsi (opsional)', 'Description (optional)')}</span>
              <textarea
                rows={2}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                disabled={busy}
              />
            </label>
            <label className="save-map-field">
              <span>Folder</span>
              <select value={folder} onChange={(e) => setFolder(e.target.value)} disabled={busy}>
                <option value="">{tx('(Akar konten saya)', '(My content root)')}</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </label>
            {error && <div className="save-map-msg err">{error}</div>}
          </div>
        )}
        <div className="save-map-footer">
          <button className="save-map-btn cancel" onClick={onClose} disabled={busy}>
            {created ? tx('Tutup', 'Close') : tx('Batal', 'Cancel')}
          </button>
          {!created && (
            <button
              className="save-map-btn confirm"
              onClick={() => void submit()}
              disabled={busy || !title.trim()}
            >
              {busy ? tx('Membuat…', 'Creating…') : tx('Buat peta Field', 'Create deployment')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
