import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw, Unlink } from 'lucide-react'
import {
  detachImport,
  listImportRuns,
  refreshImport,
  SCHEDULES,
  updateImport,
  type ImportRuns,
  type ImportSchedule
} from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { tx } from '../../i18n'
import { confirmDialog, errorDialog } from '../dialogs'
import { scheduleLabel } from './ImportDialog'
import { Pager, usePages } from '../ui'
import './datasource.css'

/** Settings → Impor: source, schedule, run history, refresh and detach. */
export function ImportPanel({ asset, onChanged }: { asset: PortalAsset; onChanged: () => void }) {
  const manage = asset.permission === 'manage'
  const [data, setData] = useState<ImportRuns | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const pages = usePages(data?.runs ?? [])

  const load = useCallback(async () => {
    try {
      setData(await listImportRuns(asset.id))
    } catch (e) {
      setErr((e as Error).message)
    }
  }, [asset.id])
  useEffect(() => {
    void load()
  }, [load])
  // Poll while a run is queued or running.
  const active =
    data?.runs[0] && (data.runs[0].status === 'queued' || data.runs[0].status === 'running')
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => void load(), 2000)
    return () => clearInterval(t)
  }, [active, load])

  const refresh = async () => {
    try {
      await refreshImport(asset.id)
      await load()
    } catch (e) {
      void errorDialog(e)
    }
  }
  const setSchedule = async (s: ImportSchedule) => {
    try {
      await updateImport(asset.id, { schedule: s })
      await load()
      onChanged()
    } catch (e) {
      void errorDialog(e)
    }
  }
  const detach = async () => {
    const ok = await confirmDialog({
      title: tx('Lepaskan dari sumber?', 'Detach from the source?'),
      message: tx(
        'Dataset tidak lagi diperbarui dari sumber data dan menjadi dataset biasa yang bisa diedit. Ini tidak bisa dibatalkan.',
        'The dataset stops refreshing from the data source and becomes an ordinary editable dataset. This cannot be undone.'
      ),
      confirmLabel: tx('Lepaskan', 'Detach'),
      danger: true
    })
    if (!ok) return
    try {
      await detachImport(asset.id)
      onChanged()
    } catch (e) {
      void errorDialog(e)
    }
  }

  if (err) return <div className="gh-alert err">{err}</div>
  if (!data) return <p className="gh-muted">{tx('Memuat…', 'Loading…')}</p>
  const last = data.runs.find((r) => r.status === 'ok' || r.status === 'error')
  return (
    <>
      <h2 className="ad-h">{tx('Impor dari sumber data', 'Import from data source')}</h2>
      <p>
        {data.source === null ? (
          <span className="gh-alert err">
            {tx(
              'Sumber data dihapus. Lepaskan dataset ini agar bisa diedit.',
              'The data source was deleted. Detach this dataset to edit it.'
            )}
          </span>
        ) : data.source.id ? (
          <>
            {tx('Sumber:', 'Source:')}{' '}
            <Link to={`/catalogue/item/${data.source.id}?tab=source`}>{data.source.title}</Link>
          </>
        ) : (
          <span className="gh-muted">
            {tx('Sumber data tidak bisa Anda lihat.', 'You cannot see the data source.')}
          </span>
        )}
      </p>
      {data.schedule.paused && (
        <div className="gh-alert err">
          {tx(
            'Pembaruan terjadwal dijeda setelah {n} kegagalan. Simpan jadwal lagi untuk melanjutkan.',
            'Scheduled refresh paused after {n} failures. Save the schedule again to resume.',
            {
              n: data.schedule.failures ?? 0
            }
          )}
        </div>
      )}
      <div className="ds-row">
        <label>
          <span>{tx('Jadwal pembaruan', 'Refresh schedule')}</span>
          <select
            value={data.schedule.schedule}
            disabled={!manage}
            onChange={(e) => void setSchedule(e.target.value as ImportSchedule)}
          >
            {SCHEDULES.map((s) => (
              <option key={s} value={s}>
                {scheduleLabel(s)}
              </option>
            ))}
          </select>
        </label>
        {manage && (
          <div className="ds-actions">
            <button
              className="gh-btn"
              disabled={Boolean(active) || data.source === null}
              onClick={() => void refresh()}
            >
              <RefreshCw size={14} strokeWidth={1.75} className={active ? 'spin' : undefined} />{' '}
              {active ? tx('Memperbarui…', 'Refreshing…') : tx('Perbarui sekarang', 'Refresh now')}
            </button>
            <button className="gh-btn ghost" onClick={() => void detach()}>
              <Unlink size={14} strokeWidth={1.75} />{' '}
              {tx('Lepaskan dari sumber', 'Detach from source')}
            </button>
          </div>
        )}
      </div>
      {last && (
        <p className="gh-muted small">
          {tx('Terakhir diperbarui', 'Last refresh')}:{' '}
          {new Date(last.finished_at ?? last.created_at).toLocaleString()} ·{' '}
          {last.status === 'ok' ? tx('berhasil', 'succeeded') : tx('gagal', 'failed')}
        </p>
      )}
      <table className="ds-runs">
        <thead>
          <tr>
            <th>{tx('Waktu', 'Time')}</th>
            <th>{tx('Status', 'Status')}</th>
            <th>{tx('Baru', 'Added')}</th>
            <th>{tx('Berubah', 'Changed')}</th>
            <th>{tx('Dihapus', 'Removed')}</th>
            <th>{tx('Pesan', 'Message')}</th>
          </tr>
        </thead>
        <tbody>
          {pages.shown.map((r) => (
            <tr key={r.id} className={`run-${r.status}`}>
              <td>{new Date(r.created_at).toLocaleString()}</td>
              <td>{r.status}</td>
              <td>{r.rows_added ?? ''}</td>
              <td>{r.rows_updated ?? ''}</td>
              <td>{r.rows_deleted ?? ''}</td>
              <td>{[r.message, ...(r.warnings ?? [])].filter(Boolean).join(' · ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager {...pages.pager} />
    </>
  )
}
