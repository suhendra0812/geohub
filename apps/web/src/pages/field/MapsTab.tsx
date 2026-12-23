import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  Layers2,
  Map as MapIcon,
  MoreVertical,
  PencilLine,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UploadCloud
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import type { DatasetMeta, DeploymentMeta } from '../../field/db'
import { offlineBasemapOf, type BasemapAreas } from '../../field/basemap'
import {
  availableDeployments,
  basemapOf,
  chooseFavorite,
  isFavorite,
  removeDeployment,
  removeLegacy
} from '../../field/deployments'
import { dropFormsOf } from '../../field/forms'
import { hasUnsent, type SyncState } from '../../field/sync'
import { fieldLayerMode } from '../../lib/fieldLayers'
import type { PortalAsset } from '../../types/portal'
import { PopMenu } from '../../components/PopMenu'
import { confirmDialog } from '../../components/dialogs'
import { getLocale, tx } from '../../i18n'
import { Pager, usePages } from '../../components/ui'
import { fmtMB, useBasemapJob } from './BasemapSheet'

export const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : '—'

const editableCount = (d: DeploymentMeta) =>
  d.config.layers.filter((l) => l.fieldEditable && fieldLayerMode(l) === 'dataset').length

/** The maps on this device, the ones that can be downloaded, and data left by the old version. */
export function MapsTab({
  deployments,
  legacy,
  unsent,
  areas,
  forms,
  online,
  sync,
  busy,
  onOpen,
  onDownload,
  onReload,
  onSync,
  onChanged,
  onMessage
}: {
  deployments: DeploymentMeta[]
  legacy: DatasetMeta[]
  /** Edits and attachments of a map waiting to be sent. */
  unsent: (d: DeploymentMeta) => number
  /** The basemaps on this device, by map. */
  areas: Record<string, BasemapAreas>
  /** Forms of a map that were filled in but not saved. */
  forms: (d: DeploymentMeta) => number
  online: boolean
  sync: SyncState | null
  /** The running download, if any. */
  busy: { id: string; done: number; total: number } | null
  onOpen: (id: string) => void
  onDownload: (id: string) => void
  /** Load the map and all its data again. */
  onReload: (id: string) => void
  onSync: (d: DeploymentMeta) => void
  onChanged: () => Promise<void>
  onMessage: (text: string) => void
}) {
  const [available, setAvailable] = useState<PortalAsset[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [find, setFind] = useState('')
  const [, redraw] = useState(0)
  const navigate = useNavigate()
  const job = useBasemapJob()
  useEffect(() => {
    if (!online) return
    availableDeployments()
      .then((list) => (setAvailable(list), setError(null)))
      .catch((e: Error) => setError(e.message))
  }, [online])

  const onDevice = new Set(deployments.map((d) => d.id))
  const others = (available ?? []).filter((a) => !onDevice.has(a.id))
  const match = (title: string) => title.toLowerCase().includes(find.trim().toLowerCase())
  // Favourites first; both lists come sorted by title.
  const mine = deployments
    .filter((d) => match(d.title))
    .sort((a, b) => +isFavorite(b.id, b.favorite) - +isFavorite(a.id, a.favorite))
  const offered = others
    .filter((a) => match(a.title))
    .sort((a, b) => +isFavorite(b.id, b.favorited) - +isFavorite(a.id, a.favorited))
  const minePages = usePages(mine, find)
  const offeredPages = usePages(offered, find)
  const legacyPages = usePages(legacy)
  const favorite = async (d: DeploymentMeta) => {
    const done = chooseFavorite(d.id, !isFavorite(d.id, d.favorite))
    redraw((n) => n + 1)
    await done
    await onChanged()
  }
  const progress = (id: string, idle: string) =>
    busy?.id === id
      ? `${tx('Mengunduh', 'Downloading')} ${busy.done + 1}/${Math.max(busy.total, 1)}`
      : idle

  const remove = async (d: DeploymentMeta) => {
    const lost = forms(d)
    const ok = await confirmDialog({
      title: tx('Hapus “{t}” dari perangkat?', 'Remove “{t}” from this device?', { t: d.title }),
      message:
        tx(
          'Peta ini bisa diunduh lagi. Perubahan yang belum terkirim tetap disimpan sampai tersinkron.',
          'You can download this map again. Unsent changes are kept until they are synced.'
        ) +
        (lost
          ? ' ' +
            tx(
              '{n} isian yang belum disimpan ikut dibuang.',
              '{n} unsaved forms are discarded with it.',
              { n: lost }
            )
          : ''),
      confirmLabel: tx('Hapus', 'Remove'),
      danger: lost > 0
    })
    if (!ok) return
    const kept = await removeDeployment(d.id)
    if (lost) await dropFormsOf(d.id).catch(() => {})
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
      {deployments.length + others.length > 5 && (
        <label className="field-search">
          <Search size={18} strokeWidth={1.75} />
          <input
            type="search"
            value={find}
            placeholder={tx('Cari peta', 'Search maps')}
            aria-label={tx('Cari peta', 'Search maps')}
            onChange={(e) => setFind(e.target.value)}
          />
        </label>
      )}
      <h3>{tx('Di perangkat', 'On this device')}</h3>
      {deployments.length === 0 && (
        <p className="muted">
          {tx(
            'Belum ada peta offline. Unduh dari daftar di bawah.',
            'No offline maps yet. Download one from the list below.'
          )}
        </p>
      )}
      {minePages.shown.map((d) => {
        const starred = isFavorite(d.id, d.favorite)
        const syncing = !!sync?.running && (!sync.only || sync.only === d.id)
        return (
          <div key={d.id} className="field-card column">
            <div className="field-card-row">
              <button
                className="field-card-open"
                disabled={d.status === 'partial' && (!online || !!busy)}
                onClick={() => (d.status === 'partial' ? onDownload(d.id) : onOpen(d.id))}
              >
                <span className="field-card-icon">
                  <MapIcon size={22} strokeWidth={1.5} />
                </span>
                <span className="grow">
                  <strong>
                    {d.title}
                    {starred && (
                      <Star
                        className="field-star"
                        size={14}
                        strokeWidth={1.75}
                        aria-label={tx('Favorit', 'Favorite')}
                      />
                    )}
                  </strong>
                  {d.status === 'partial' ? (
                    <span className="field-state warn">
                      <AlertTriangle size={14} strokeWidth={1.75} />
                      {progress(
                        d.id,
                        tx(
                          'Unduhan belum selesai. Ketuk untuk lanjut',
                          'Not finished. Tap to resume'
                        )
                      )}
                    </span>
                  ) : busy?.id === d.id ? (
                    <span className="field-state">{progress(d.id, '')}</span>
                  ) : syncing ? (
                    <span className="field-state">
                      <RefreshCw size={14} strokeWidth={1.75} className="spin" />
                      {tx('Menyinkronkan…', 'Syncing…')}
                    </span>
                  ) : d.status === 'unavailable' ? (
                    <span className="field-state warn">
                      <AlertTriangle size={14} strokeWidth={1.75} />
                      {tx('Tidak tersedia lagi; hanya-baca', 'No longer available; read-only')}
                    </span>
                  ) : (
                    <span className="field-state ok">
                      <CheckCircle2 size={14} strokeWidth={1.75} />
                      {tx('Siap offline', 'Ready offline')} ·{' '}
                      {tx('{n} layer bisa diedit', '{n} editable layers', { n: editableCount(d) })}
                    </span>
                  )}
                </span>
              </button>
              <PopMenu
                className="field-icon"
                menuClassName="field-menu"
                title={tx('Menu peta {t}', 'Menu of map {t}', { t: d.title })}
                items={[
                  d.status !== 'partial' && {
                    icon: <Download size={18} strokeWidth={1.75} />,
                    label: tx('Muat ulang peta', 'Reload map'),
                    disabled: !online || !!busy,
                    onClick: () => onReload(d.id)
                  },
                  d.status !== 'partial' && {
                    icon: <RefreshCw size={18} strokeWidth={1.75} />,
                    label: tx('Sinkronkan', 'Sync'),
                    disabled: !online || !!busy || sync?.running,
                    onClick: () => onSync(d)
                  },
                  d.status !== 'partial' &&
                    !!offlineBasemapOf(basemapOf(d.config.basemapId)) && {
                      icon: <Layers2 size={18} strokeWidth={1.75} />,
                      label: tx('Peta dasar offline', 'Offline basemap'),
                      onClick: () => navigate(`/field/${d.id}?view=basemap`)
                    },
                  {
                    icon: (
                      <Star size={18} strokeWidth={1.75} fill={starred ? 'currentColor' : 'none'} />
                    ),
                    label: starred
                      ? tx('Hapus dari favorit', 'Remove from favorites')
                      : tx('Jadikan favorit', 'Add to favorites'),
                    onClick: () => void favorite(d)
                  },
                  {
                    icon: <Trash2 size={18} strokeWidth={1.75} />,
                    label: tx('Hapus dari perangkat', 'Remove from device'),
                    disabled: busy?.id === d.id,
                    danger: true,
                    onClick: () => void remove(d)
                  }
                ]}
              >
                <MoreVertical size={20} strokeWidth={1.75} />
              </PopMenu>
            </div>
            {d.status !== 'partial' && (job?.deploymentId === d.id || areas[d.id]) && (
              <Link to={`/field/${d.id}?view=basemap`} className="field-card-basemap">
                <Layers2 size={16} strokeWidth={1.75} />
                <span className="grow">
                  {tx('Peta dasar offline', 'Offline basemap')} ·{' '}
                  {job?.deploymentId === d.id
                    ? job.total
                      ? `${Math.floor((job.done / job.total) * 100)}%`
                      : tx('menyiapkan…', 'preparing…')
                    : areas[d.id].partial
                      ? tx('belum selesai', 'not finished')
                      : `${fmtMB(areas[d.id].ready!.bytes)} · ${new Date(areas[d.id].ready!.at).toLocaleDateString(getLocale(), { dateStyle: 'medium' })}`}
                </span>
                <ChevronRight size={16} strokeWidth={1.75} />
              </Link>
            )}
            {forms(d) > 0 && d.status !== 'partial' && (
              <Link to={`/field/${d.id}`} className="field-card-unsent warn">
                <PencilLine size={16} strokeWidth={1.75} />
                <span className="grow">
                  {tx('{n} isian belum disimpan', '{n} unsaved forms', { n: forms(d) })}
                </span>
                <ChevronRight size={16} strokeWidth={1.75} />
              </Link>
            )}
            {unsent(d) > 0 && (
              <Link to={`/field?view=unsent&map=${d.id}`} className="field-card-unsent">
                <UploadCloud size={16} strokeWidth={1.75} />
                <span className="grow">
                  {tx('{n} perubahan belum terkirim', '{n} changes not sent', { n: unsent(d) })}
                </span>
                <ChevronRight size={16} strokeWidth={1.75} />
              </Link>
            )}
          </div>
        )
      })}
      <Pager {...minePages.pager} />

      <h3>
        {tx('Belum diunduh', 'Not downloaded')}{' '}
        {online ? '' : tx('(butuh koneksi)', '(needs a connection)')}
      </h3>
      {error && <p className="muted">{error}</p>}
      {available && others.length === 0 && (
        <p className="muted">
          {deployments.length
            ? tx('Tidak ada peta lain.', 'No other maps.')
            : tx(
                'Belum ada peta untuk Anda. Minta pengelola membuat peta Field lewat “Deploy ke Field” di Map Studio dan membagikannya.',
                'No maps for you yet. Ask a manager to create a deployment with “Deploy to Field” in Map Studio and to share it.'
              )}
        </p>
      )}
      {offeredPages.shown.map((a) => (
        <div key={a.id} className="field-card">
          <span className="field-card-icon off">
            <MapIcon size={22} strokeWidth={1.5} />
          </span>
          <span className="grow">
            <strong>{a.title}</strong>
            <span className="field-state">{a.description || a.owner}</span>
          </span>
          <button
            className="field-btn"
            disabled={!online || !!busy}
            onClick={() => onDownload(a.id)}
          >
            <Download size={16} strokeWidth={1.75} /> {progress(a.id, tx('Unduh', 'Download'))}
          </button>
        </div>
      ))}
      <Pager {...offeredPages.pager} />

      {legacy.length > 0 && (
        <>
          <h3>{tx('Data lama', 'Old data')}</h3>
          <p className="muted small">
            {tx(
              'Dataset dari versi sebelumnya, yang belum memakai peta. Perubahan yang belum terkirim tetap disinkronkan.',
              'Datasets from the previous version, which did not use maps. Unsent changes are still synced.'
            )}
          </p>
          {legacyPages.shown.map((m) => (
            <div key={m.id} className="field-card">
              <span className="grow">
                <strong>{m.title}</strong>
                <span className="field-state">{fmtTime(m.downloadedAt)}</span>
              </span>
              <button className="field-btn ghost" onClick={() => void removeOld(m)}>
                {tx('Hapus', 'Remove')}
              </button>
            </div>
          ))}
          <Pager {...legacyPages.pager} />
        </>
      )}
    </section>
  )
}
