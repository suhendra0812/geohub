import { useEffect, useState } from 'react'
import { AlertTriangle, Layers, Pencil, X } from 'lucide-react'
import { db, type DatasetMeta, type DeploymentMeta } from '../../field/db'
import { availableDeployments, removeDeployment, removeLegacy } from '../../field/deployments'
import { hasUnsent } from '../../field/sync'
import { fieldLayerMode } from '../../lib/fieldLayers'
import type { PortalAsset } from '../../types/portal'
import { confirmDialog } from '../../components/dialogs'
import { getLocale, tx } from '../../i18n'

export const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : '—'

const editableCount = (d: DeploymentMeta) =>
  d.config.layers.filter((l) => l.fieldEditable && fieldLayerMode(l) === 'dataset').length

/** The maps on this device, the ones that can be downloaded, and data left by the old version. */
export function MapsTab({
  deployments,
  legacy,
  online,
  busy,
  footer,
  onOpen,
  onDownload,
  onChanged,
  onMessage
}: {
  deployments: DeploymentMeta[]
  legacy: DatasetMeta[]
  online: boolean
  /** The running download, if any. */
  busy: { id: string; done: number; total: number } | null
  footer: string
  onOpen: (id: string) => void
  onDownload: (id: string) => void
  onChanged: () => Promise<void>
  onMessage: (text: string) => void
}) {
  const [available, setAvailable] = useState<PortalAsset[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!online) return
    availableDeployments()
      .then((list) => (setAvailable(list), setError(null)))
      .catch((e: Error) => setError(e.message))
  }, [online])

  const onDevice = new Set(deployments.map((d) => d.id))
  const offered = (available ?? []).filter((a) => !onDevice.has(a.id))
  const progress = (id: string, idle: string) =>
    busy?.id === id
      ? `${tx('Mengunduh', 'Downloading')} ${busy.done + 1}/${Math.max(busy.total, 1)}`
      : idle

  const remove = async (d: DeploymentMeta) => {
    const ok = await confirmDialog({
      title: tx('Hapus “{t}” dari perangkat?', 'Remove “{t}” from this device?', { t: d.title }),
      message: tx(
        'Peta ini bisa diunduh lagi. Perubahan yang belum terkirim tetap disimpan sampai tersinkron.',
        'You can download this map again. Unsent changes are kept until they are synced.'
      ),
      confirmLabel: tx('Hapus', 'Remove')
    })
    if (!ok) return
    const kept = await removeDeployment(d.id)
    if (kept.length)
      onMessage(
        tx(
          'Data {t} masih disimpan karena ada perubahan yang belum terkirim.',
          'Data of {t} is still kept because it has unsent changes.',
          { t: kept.join(', ') }
        )
      )
    await onChanged()
  }

  const removeOld = async (m: DatasetMeta) => {
    if (await hasUnsent(m.id))
      return onMessage(
        tx(
          '“{t}” masih punya perubahan yang belum terkirim. Sinkronkan dulu.',
          '“{t}” still has unsent changes. Sync first.',
          { t: m.title }
        )
      )
    await removeLegacy(m.id)
    await onChanged()
  }

  return (
    <section className="field-list">
      <h3>{tx('Di perangkat', 'On this device')}</h3>
      {deployments.length === 0 && (
        <p className="muted">
          {tx(
            'Belum ada peta offline. Unduh dari daftar di bawah.',
            'No offline maps yet. Download one from the list below.'
          )}
        </p>
      )}
      {deployments.map((d) => (
        <div key={d.id} className="field-card">
          <div className="grow" onClick={() => onOpen(d.id)}>
            <div className="title">{d.title}</div>
            <div className="meta">
              <Layers size={12} strokeWidth={1.75} /> {d.config.layers.length} layer
              <Pencil size={12} strokeWidth={1.75} /> {editableCount(d)}{' '}
              {tx('bisa diedit', 'editable')}
            </div>
            {d.status === 'unavailable' && (
              <div className="meta warn">
                <AlertTriangle size={12} strokeWidth={1.75} />{' '}
                {tx('Tidak tersedia lagi; hanya-baca', 'No longer available; read-only')}
              </div>
            )}
            {d.status === 'partial' && (
              <div className="meta warn">
                <AlertTriangle size={12} strokeWidth={1.75} />{' '}
                {tx('Unduhan belum selesai', 'Download not finished')}
              </div>
            )}
          </div>
          {d.status === 'partial' ? (
            <button
              className="field-btn"
              disabled={!online || !!busy}
              onClick={() => onDownload(d.id)}
            >
              {progress(d.id, tx('Lanjutkan', 'Resume'))}
            </button>
          ) : (
            <button className="field-btn" onClick={() => onOpen(d.id)}>
              {tx('Buka', 'Open')}
            </button>
          )}
          <button
            className="field-btn ghost"
            title={tx('Hapus dari perangkat', 'Remove from device')}
            disabled={busy?.id === d.id}
            onClick={() => void remove(d)}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
      ))}

      <h3>
        {tx('Tersedia', 'Available')} {online ? '' : tx('(butuh koneksi)', '(needs a connection)')}
      </h3>
      {error && <p className="muted">{error}</p>}
      {available && offered.length === 0 && (
        <p className="muted">
          {deployments.length
            ? tx('Tidak ada peta lain.', 'No other maps.')
            : tx(
                'Belum ada peta untuk Anda. Minta pengelola membuat deployment lewat “Deploy ke Field” di Map Studio dan membagikannya.',
                'No maps for you yet. Ask a manager to create a deployment with “Deploy to Field” in Map Studio and to share it.'
              )}
        </p>
      )}
      {offered.map((a) => (
        <div key={a.id} className="field-card">
          <div className="grow">
            <div className="title">{a.title}</div>
            <div className="muted small">{a.description || a.owner}</div>
          </div>
          <button
            className="field-btn"
            disabled={!online || !!busy}
            onClick={() => onDownload(a.id)}
          >
            {progress(a.id, tx('Unduh', 'Download'))}
          </button>
        </div>
      ))}

      {legacy.length > 0 && (
        <>
          <h3>{tx('Data lama', 'Old data')}</h3>
          <p className="muted small">
            {tx(
              'Dataset dari versi sebelumnya, yang belum memakai peta. Perubahan yang belum terkirim tetap disinkronkan.',
              'Datasets from the previous version, which did not use maps. Unsent changes are still synced.'
            )}
          </p>
          {legacy.map((m) => (
            <div key={m.id} className="field-card">
              <div className="grow">
                <div className="title">{m.title}</div>
                <div className="meta">{fmtTime(m.downloadedAt)}</div>
              </div>
              <button className="field-btn ghost" onClick={() => void removeOld(m)}>
                {tx('Hapus', 'Remove')}
              </button>
            </div>
          ))}
        </>
      )}
      <p className="muted small">{footer}</p>
    </section>
  )
}

/** Titles of the datasets on this device, for the Issues tab. */
export async function datasetTitles(): Promise<Map<string, string>> {
  return new Map((await db.all<DatasetMeta>('datasets')).map((m) => [m.id, m.title]))
}
