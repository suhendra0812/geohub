// Sync conflicts kept by the server: offline edits that lost against a newer
// version. Dataset managers compare the submitted edit with what is on the
// server now, then apply it (as a new version) or dismiss it.
import { useCallback, useEffect, useState } from 'react'
import { Check, GitMerge, X } from 'lucide-react'
import {
  applyConflict,
  dismissConflict,
  listConflicts,
  type SyncConflict
} from '../../services/api'
import { getLocale, tx } from '../../i18n'
import type { PortalAsset } from '../../types/portal'
import { confirmDialog, errorDialog } from '../dialogs'
import { EmptyState, Pager, usePages } from '../ui'
import { errMsg } from './AssetPanels'

const show = (v: unknown) =>
  v === undefined || v === null || v === ''
    ? '—'
    : typeof v === 'object'
      ? JSON.stringify(v)
      : String(v)
const when = (iso: string) =>
  new Date(iso).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' })

export function ConflictsPanel({
  asset,
  onCount
}: {
  asset: PortalAsset
  onCount?: (open: number) => void
}) {
  const [status, setStatus] = useState<'open' | 'all'>('open')
  const [items, setItems] = useState<SyncConflict[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const pages = usePages(items ?? [], status)

  const load = useCallback(async () => {
    try {
      const list = await listConflicts(asset.id, status)
      setItems(list)
      if (status === 'open') onCount?.(list.length)
    } catch (e) {
      setErr(errMsg(e))
    }
  }, [asset.id, status, onCount])

  useEffect(() => {
    setItems(null)
    void load()
  }, [load])

  const act = async (c: SyncConflict, kind: 'apply' | 'dismiss') => {
    if (kind === 'apply') {
      const ok = await confirmDialog({
        title: tx('Terapkan edit ini?', 'Apply this edit?'),
        message: tx(
          'Edit yang dikirim disimpan sebagai versi baru di atas data server sekarang.',
          'The submitted edit is saved as a new version on top of the current server data.'
        ),
        confirmLabel: tx('Terapkan', 'Apply')
      })
      if (!ok) return
    }
    setBusy(c.id)
    try {
      await (kind === 'apply' ? applyConflict(asset.id, c.id) : dismissConflict(asset.id, c.id))
      await load()
    } catch (e) {
      void errorDialog(errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="ad-conflicts">
      <div className="ad-conflicts-head">
        <h3>{tx('Konflik sinkron', 'Sync conflicts')}</h3>
        <div className="gh-seg" role="tablist">
          <button
            className={status === 'open' ? 'active' : ''}
            onClick={() => setStatus('open')}
            role="tab"
            aria-selected={status === 'open'}
          >
            {tx('Terbuka', 'Open')}
          </button>
          <button
            className={status === 'all' ? 'active' : ''}
            onClick={() => setStatus('all')}
            role="tab"
            aria-selected={status === 'all'}
          >
            {tx('Semua', 'All')}
          </button>
        </div>
      </div>
      <p className="gh-muted small">
        {tx(
          'Edit dari aplikasi Field yang kalah karena data di server sudah berubah lebih dulu.',
          'Edits from the Field app that lost because the server data changed first.'
        )}
      </p>
      {err && <div className="gh-alert err">{err}</div>}
      {!items && !err && <p className="gh-muted">{tx('Memuat…', 'Loading…')}</p>}
      {items && items.length === 0 && (
        <EmptyState
          icon={GitMerge}
          title={
            status === 'open'
              ? tx('Tidak ada konflik terbuka', 'No open conflicts')
              : tx('Belum ada konflik', 'No conflicts yet')
          }
        />
      )}
      {pages.shown.map((c) => {
        const sub = c.submitted?.properties ?? {}
        const cur = (c.current?.properties ?? {}) as Record<string, unknown>
        const keys = Object.keys(sub)
        return (
          <article key={c.id} className="ad-conflict">
            <header>
              <strong>{c.user?.username ?? tx('Pengguna terhapus', 'Deleted user')}</strong>
              <time className="gh-muted" dateTime={c.created_at}>
                {when(c.created_at)}
              </time>
              <code className="gh-muted">{c.feature_id.slice(0, 8)}</code>
              {c.resolution && (
                <span className={`ad-op-badge ${c.resolution === 'applied' ? 'op-create' : ''}`}>
                  {c.resolution === 'applied'
                    ? tx('Diterapkan', 'Applied')
                    : tx('Diabaikan', 'Dismissed')}
                </span>
              )}
            </header>
            {c.op === 'delete' ? (
              <p className="small">
                {tx(
                  'Pengirim ingin menghapus fitur ini.',
                  'The sender wanted to delete this feature.'
                )}
              </p>
            ) : (
              <table className="ad-table ad-conflict-table">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>{tx('Dikirim', 'Submitted')}</th>
                    <th>{tx('Di server', 'On server')}</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr
                      key={k}
                      className={
                        JSON.stringify(sub[k]) !== JSON.stringify(cur[k]) ? 'diff' : undefined
                      }
                    >
                      <td>
                        <code>{k}</code>
                      </td>
                      <td>{show(sub[k])}</td>
                      <td>
                        {c.current ? (
                          show(cur[k])
                        ) : (
                          <em className="gh-muted">{tx('fitur terhapus', 'feature deleted')}</em>
                        )}
                      </td>
                    </tr>
                  ))}
                  {c.submitted?.geometry && (
                    <tr className="diff">
                      <td colSpan={3} className="gh-muted">
                        {tx('Termasuk perubahan geometri', 'Includes a geometry change')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
            {!c.resolution && (
              <div className="ad-conflict-actions">
                <button
                  className="gh-btn small"
                  disabled={busy === c.id}
                  onClick={() => void act(c, 'apply')}
                >
                  <Check size={14} strokeWidth={1.75} /> {tx('Terapkan', 'Apply')}
                </button>
                <button
                  className="gh-btn ghost small"
                  disabled={busy === c.id}
                  onClick={() => void act(c, 'dismiss')}
                >
                  <X size={14} strokeWidth={1.75} /> {tx('Abaikan', 'Dismiss')}
                </button>
              </div>
            )}
          </article>
        )
      })}
      <Pager {...pages.pager} />
    </div>
  )
}
