// Side panel with one feature's version timeline: who changed what and when,
// with a restore action for editors.
import { useCallback, useEffect, useState } from 'react'
import { History, RotateCcw, X } from 'lucide-react'
import {
  diffVersions,
  fetchFeatureHistory,
  restoreFeature,
  type FeatureVersion
} from '../../services/api'
import { getLocale, tx } from '../../i18n'
import type { PortalAsset } from '../../types/portal'
import { confirmDialog, errorDialog } from '../dialogs'
import { Pager, usePages } from '../ui'
import { errMsg } from './AssetPanels'

const show = (v: unknown) =>
  v === undefined || v === null || v === ''
    ? '—'
    : typeof v === 'object'
      ? JSON.stringify(v)
      : String(v)
const when = (iso: string) =>
  new Date(iso).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' })

const OP_LABEL: Record<FeatureVersion['op'], () => string> = {
  create: () => tx('Dibuat', 'Created'),
  update: () => tx('Diubah', 'Updated'),
  delete: () => tx('Dihapus', 'Deleted')
}

export function FeatureHistoryPanel(props: {
  asset: PortalAsset
  featureId: string
  canEdit: boolean
  alias: (field: string) => string
  onClose: () => void
  onRestored: () => void
}) {
  const { asset, featureId, canEdit, alias, onClose, onRestored } = props
  const [versions, setVersions] = useState<FeatureVersion[] | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const pages = usePages(versions ?? [], featureId)

  const load = useCallback(
    async (before?: number) => {
      try {
        const h = await fetchFeatureHistory(asset.id, featureId, before)
        setStart(h.history_start)
        setVersions((cur) => (before && cur ? [...cur, ...h.versions] : h.versions))
        setMore(h.versions.length >= 200)
      } catch (e) {
        setErr(errMsg(e))
      }
    },
    [asset.id, featureId]
  )

  useEffect(() => {
    setVersions(null)
    setErr(null)
    void load()
  }, [load])
  // On the last page: get the next older versions, so there is a next page.
  const { atEnd } = pages
  useEffect(() => {
    if (atEnd && more && versions?.length) void load(versions[versions.length - 1].version)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atEnd, more, versions])

  const restore = async (v: FeatureVersion) => {
    const ok = await confirmDialog({
      title: tx('Kembalikan versi {n}?', 'Restore version {n}?', { n: v.version }),
      message: tx(
        'Isi versi ini disimpan sebagai versi baru. Versi sekarang tetap ada di riwayat.',
        'This version is saved as a new version. The current version stays in the history.'
      ),
      confirmLabel: tx('Kembalikan', 'Restore')
    })
    if (!ok) return
    try {
      const r = await restoreFeature(asset.id, featureId, v.version)
      if (r.status !== 'ok') throw new Error(r.message || r.status)
      await load()
      onRestored()
    } catch (e) {
      void errorDialog(errMsg(e))
    }
  }

  return (
    <aside className="ad-history" aria-label={tx('Riwayat fitur', 'Feature history')}>
      <header>
        <History size={16} strokeWidth={1.75} />
        <h3>{tx('Riwayat', 'History')}</h3>
        <code className="gh-muted">{featureId.slice(0, 8)}</code>
        <button className="ui-icon-btn sm" onClick={onClose} aria-label={tx('Tutup', 'Close')}>
          <X size={15} strokeWidth={1.75} />
        </button>
      </header>
      {err && <div className="gh-alert err">{err}</div>}
      {!versions && !err && <p className="gh-muted">{tx('Memuat riwayat…', 'Loading history…')}</p>}
      {versions && (
        <ol className="ad-history-list">
          {pages.shown.map((v, row) => {
            const i = pages.from + row
            const d = diffVersions(v, versions[i + 1])
            const first = i === versions.length - 1 && !more
            return (
              <li key={v.version} className={`op-${v.op}`}>
                <div className="ad-history-head">
                  <span className={`ad-op-badge op-${v.op}`}>{OP_LABEL[v.op]()}</span>
                  <span>{v.actor?.username ?? v.actor_label ?? tx('Sistem', 'System')}</span>
                  <time dateTime={v.at} className="gh-muted">
                    {when(v.at)}
                  </time>
                  <span className="gh-muted small">v{v.version}</span>
                </div>
                {v.op === 'update' && (d.changed.length > 0 || d.geometryChanged) && (
                  <ul className="ad-history-diff">
                    {d.changed.map((c) => (
                      <li key={c.field}>
                        <strong>{alias(c.field)}</strong>:{' '}
                        <span className="from">{show(c.from)}</span> →{' '}
                        <span className="to">{show(c.to)}</span>
                      </li>
                    ))}
                    {d.geometryChanged && (
                      <li className="gh-muted">{tx('Geometri berubah', 'Geometry changed')}</li>
                    )}
                  </ul>
                )}
                {v.op === 'create' && first && Object.keys(v.properties).length > 0 && (
                  <ul className="ad-history-diff">
                    {Object.entries(v.properties).map(([k, val]) => (
                      <li key={k}>
                        <strong>{alias(k)}</strong>: {show(val)}
                      </li>
                    ))}
                  </ul>
                )}
                {canEdit && v.op !== 'delete' && i > 0 && (
                  <button className="gh-btn ghost small" onClick={() => void restore(v)}>
                    <RotateCcw size={13} strokeWidth={1.75} />{' '}
                    {tx('Kembalikan versi ini', 'Restore this version')}
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      )}
      <Pager {...pages.pager} more={more} />
      {start && (
        <p className="gh-muted small">
          {tx('Riwayat tersedia sejak', 'History available since')} {when(start)}
        </p>
      )}
    </aside>
  )
}
