// Export a dataset to a file: choose a format and CRS, wait for the background job, download.
import { useEffect, useRef, useState } from 'react'
import { tx } from '../i18n'
import { Modal } from './ui/Modal'
import type { PortalAsset } from '../types/portal'
import {
  downloadExport,
  getExport,
  startExport,
  XLSX_MAX_ROWS,
  type ExportFormat,
  type FileExport
} from '../services/api/fileExports'
import './datasource/datasource.css'

const POLL_MS = 1500
const PRESET_CRS = ['EPSG:4326', 'EPSG:32748'] as const

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: 'shp', label: 'Shapefile (.zip)' },
  { value: 'gpkg', label: 'GeoPackage' },
  { value: 'kml', label: 'KML' },
  { value: 'csv', label: 'CSV' },
  { value: 'xlsx', label: 'Excel' },
  { value: 'dxf', label: 'DXF' }
]

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const fmtNum = (n: number) => n.toLocaleString(tx('id-ID', 'en-US'))

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Why a format cannot be chosen for this dataset, or null. */
function disabledReason(format: ExportFormat, table: boolean, count: number | null): string | null {
  if (table && (format === 'shp' || format === 'dxf'))
    return tx('tidak untuk tabel tanpa geometri', 'not for tables without geometry')
  if (format === 'xlsx' && count != null && count > XLSX_MAX_ROWS)
    return tx('melebihi batas baris Excel', 'over the Excel row limit')
  return null
}

type Phase =
  | { kind: 'choose' }
  | { kind: 'running'; exp: FileExport | null }
  | { kind: 'done'; exp: FileExport }
  | { kind: 'error'; message: string; gone?: boolean }

export function ExportDialog({ asset, onClose }: { asset: PortalAsset; onClose: () => void }) {
  const config = (asset.config ?? {}) as Record<string, unknown>
  const table = config.kind === 'table' || config.geometry_type === 'none'
  const count = asset.featureCount ?? null
  const [format, setFormat] = useState<ExportFormat>(table ? 'csv' : 'gpkg')
  const [crs, setCrs] = useState<string>('EPSG:4326')
  const [otherCrs, setOtherCrs] = useState('')
  const [phase, setPhase] = useState<Phase>({ kind: 'choose' })
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const pickFormat = (f: ExportFormat) => {
    setFormat(f)
    if (f === 'dxf') setCrs('EPSG:32748')
  }

  const showCrs = !table && format !== 'kml'
  const chosenCrs = crs === 'other' ? otherCrs.trim() : crs

  const run = async () => {
    setPhase({ kind: 'running', exp: null })
    try {
      const { id } = await startExport(asset.id, { format, ...(showCrs ? { crs: chosenCrs } : {}) })
      for (;;) {
        if (!alive.current) return
        const exp = await getExport(id)
        if (!alive.current) return
        if (exp.status === 'ok') return setPhase({ kind: 'done', exp })
        if (exp.status === 'error')
          return setPhase({
            kind: 'error',
            message: exp.message ?? tx('ekspor gagal', 'export failed')
          })
        setPhase({ kind: 'running', exp })
        await sleep(POLL_MS)
      }
    } catch (e) {
      if (alive.current) setPhase({ kind: 'error', message: (e as Error).message })
    }
  }

  const download = async (exp: FileExport) => {
    const refused = await downloadExport(exp.id)
    if (refused && alive.current)
      setPhase({ kind: 'error', message: refused.message, gone: refused.gone })
  }

  return (
    <Modal
      title={tx('Ekspor ke berkas', 'Export to file')}
      onClose={onClose}
      busy={phase.kind === 'running'}
    >
      {phase.kind === 'choose' && (
        <div className="ds-form">
          <fieldset className="ds-options">
            <legend>{tx('Format', 'Format')}</legend>
            {FORMATS.map((f) => {
              const reason = disabledReason(f.value, table, count)
              return (
                <label key={f.value} className="ds-radio">
                  <input
                    type="radio"
                    name="export-format"
                    value={f.value}
                    checked={format === f.value}
                    disabled={!!reason}
                    onChange={() => pickFormat(f.value)}
                  />
                  {f.label}
                  {reason && <small className="gh-muted">{reason}</small>}
                </label>
              )
            })}
          </fieldset>
          {showCrs && (
            <fieldset className="ds-options">
              <legend>{tx('Sistem koordinat', 'Coordinate system')}</legend>
              {PRESET_CRS.map((c) => (
                <label key={c} className="ds-radio">
                  <input
                    type="radio"
                    name="export-crs"
                    checked={crs === c}
                    onChange={() => setCrs(c)}
                  />
                  {c === 'EPSG:4326' ? 'EPSG:4326 (WGS 84)' : 'EPSG:32748 (UTM 48S)'}
                </label>
              ))}
              <label className="ds-radio">
                <input
                  type="radio"
                  name="export-crs"
                  checked={crs === 'other'}
                  onChange={() => setCrs('other')}
                />
                {tx('Lainnya', 'Other')}
              </label>
              {crs === 'other' && (
                <input
                  aria-label={tx('Kode EPSG', 'EPSG code')}
                  placeholder="EPSG:23830"
                  value={otherCrs}
                  onChange={(e) => setOtherCrs(e.target.value)}
                />
              )}
            </fieldset>
          )}
          {format === 'kml' && (
            <small className="gh-muted">
              {tx('KML selalu memakai EPSG:4326.', 'KML always uses EPSG:4326.')}
            </small>
          )}
          {format === 'dxf' && (
            <small className="gh-muted">
              {tx(
                'DXF hanya berisi geometri, tanpa atribut.',
                'DXF holds geometry only, without attributes.'
              )}
            </small>
          )}
        </div>
      )}

      {phase.kind === 'running' && (
        <div className="ds-form" aria-live="polite">
          <p>{tx('Menyiapkan berkas…', 'Preparing the file…')}</p>
          {phase.exp?.progress_total != null && (
            <>
              <progress
                max={Math.max(phase.exp.progress_total, 1)}
                value={phase.exp.progress_done}
                style={{ width: '100%' }}
              />
              <small className="gh-muted">
                {tx('{d} / {t} fitur', '{d} / {t} features', {
                  d: fmtNum(phase.exp.progress_done),
                  t: fmtNum(phase.exp.progress_total)
                })}
              </small>
            </>
          )}
        </div>
      )}

      {phase.kind === 'done' && (
        <div className="ds-form">
          <p>
            {tx('{n} fitur siap diunduh', '{n} features ready to download', {
              n: fmtNum(phase.exp.feature_count ?? 0)
            })}
            {phase.exp.size_bytes != null && ` (${fmtSize(phase.exp.size_bytes)})`}
          </p>
          {phase.exp.warnings.length > 0 && (
            <ul className="gh-muted small">
              {phase.exp.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {phase.kind === 'error' && <div className="gh-alert err">{phase.message}</div>}

      <div className="ds-actions">
        {phase.kind === 'choose' && (
          <button className="gh-btn" disabled={showCrs && !chosenCrs} onClick={() => void run()}>
            {tx('Ekspor', 'Export')}
          </button>
        )}
        {phase.kind === 'done' && (
          <button className="gh-btn" onClick={() => void download(phase.exp)}>
            {tx('Unduh', 'Download')}
          </button>
        )}
        {phase.kind === 'error' && (
          <button
            className="gh-btn"
            onClick={() => (phase.gone ? void run() : setPhase({ kind: 'choose' }))}
          >
            {phase.gone ? tx('Ekspor ulang', 'Export again') : tx('Coba lagi', 'Try again')}
          </button>
        )}
        <button className="gh-btn ghost" onClick={onClose}>
          {phase.kind === 'done' ? tx('Tutup', 'Close') : tx('Batal', 'Cancel')}
        </button>
      </div>
    </Modal>
  )
}
