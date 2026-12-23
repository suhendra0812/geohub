import { useCallback, useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Database,
  Folder,
  Layers,
  Plug,
  Server,
  Table2
} from 'lucide-react'
import {
  describeDsResource,
  listDataSourceKinds,
  listDsResources,
  previewDsResource,
  putDataSourceSecrets,
  testDataSource,
  updateDataSourceSettings,
  type DataSourceKind,
  type DsInfo,
  type DsPreview,
  type DsResource
} from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { tx } from '../../i18n'
import { ConfigForm, initialValues, splitValues, type ConfigValues } from './ConfigForm'
import { ImportDialog } from './ImportDialog'
import { DATASOURCE_COPY_ENABLED } from '../../config/features'
import './datasource.css'

const ICONS: Record<string, typeof Folder> = {
  schema: Database,
  folder: Folder,
  service: Server,
  table: Table2,
  view: Table2,
  layer: Layers
}

/** Data source detail: connection (managers), test, browse and preview. Read-only: nothing is copied (see `DATASOURCE_COPY_ENABLED`). */
export function DataSourceView({
  asset,
  onChanged
}: {
  asset: PortalAsset
  onChanged: () => void
}) {
  const manage = asset.permission === 'manage'
  const kind = String(asset.config?.kind ?? '')
  const [info, setInfo] = useState<DataSourceKind | null>(null)
  const [values, setValues] = useState<ConfigValues>({})
  const [editing, setEditing] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null)

  useEffect(() => {
    listDataSourceKinds()
      .then((ks) => {
        const k = ks.find((x) => x.kind === kind) ?? null
        setInfo(k)
        if (k)
          setValues(initialValues(k.config_schema, (asset.config?.settings as ConfigValues) ?? {}))
      })
      .catch(() => setInfo(null))
  }, [kind, asset.config])

  const run = async (f: () => Promise<string>) => {
    setBusy(true)
    setMsg(null)
    try {
      setMsg({ ok: true, text: await f() })
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const test = () => run(async () => (await testDataSource(asset.id)).message)
  const save = () =>
    run(async () => {
      if (!info) return ''
      const { settings, secrets } = splitValues(info.config_schema, values)
      await updateDataSourceSettings(asset.id, kind, settings)
      if (Object.keys(secrets).length) await putDataSourceSecrets(asset.id, secrets)
      setEditing(false)
      onChanged()
      return tx('Tersimpan.', 'Saved.')
    })

  if (!manage) {
    return (
      <div className="ds-card">
        <p>
          <Plug size={15} strokeWidth={1.75} /> {info?.label ?? kind} ·{' '}
          <code>{String(asset.config?.host ?? '')}</code>
        </p>
        <p className="gh-muted small">
          {tx(
            'Hanya pengelola sumber data yang bisa menjelajah datanya.',
            'Only managers of this data source can browse its data.'
          )}
        </p>
      </div>
    )
  }

  return (
    <div className="ds-view">
      <section className="ds-card">
        <div className="ds-card-head">
          <h2 className="ad-h">
            {tx('Koneksi', 'Connection')} · {info?.label ?? kind}
          </h2>
          <div className="ds-actions">
            <button className="gh-btn ghost small" disabled={busy} onClick={() => void test()}>
              {tx('Uji koneksi', 'Test connection')}
            </button>
            {!editing && (
              <button className="gh-btn ghost small" onClick={() => setEditing(true)}>
                {tx('Ubah', 'Edit')}
              </button>
            )}
          </div>
        </div>
        {msg && <div className={`gh-alert ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
        {info && (
          <ConfigForm
            schema={info.config_schema}
            values={values}
            onChange={setValues}
            secretsSet={asset.secretsSet}
            disabled={!editing}
          />
        )}
        {editing && (
          <p className="gh-muted small">
            {tx(
              'Mengubah host, port, database atau URL menghapus password/token tersimpan — isi ulang di form ini.',
              'Changing the host, port, database or URL removes the stored password/token — enter it again in this form.'
            )}
          </p>
        )}
        {editing && (
          <div className="ds-actions">
            <button className="gh-btn" disabled={busy} onClick={() => void save()}>
              {tx('Simpan', 'Save')}
            </button>
            <button className="gh-btn ghost" onClick={() => setEditing(false)}>
              {tx('Batal', 'Cancel')}
            </button>
          </div>
        )}
      </section>

      <section className="ds-card">
        <h2 className="ad-h">{tx('Jelajahi data', 'Browse data')}</h2>
        {kind === 'rest' ? (
          <RestEndpoint onPick={setPicked} />
        ) : (
          <Tree assetId={asset.id} parent={undefined} onPick={setPicked} picked={picked?.id} />
        )}
      </section>

      {picked && <ResourcePreview key={picked.id} asset={asset} resource={picked} />}
    </div>
  )
}

function Tree({
  assetId,
  parent,
  onPick,
  picked
}: {
  assetId: string
  parent?: string
  onPick: (r: { id: string; name: string }) => void
  picked?: string
}) {
  const [items, setItems] = useState<DsResource[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  useEffect(() => {
    listDsResources(assetId, parent)
      .then(setItems)
      .catch((e) => setErr((e as Error).message))
  }, [assetId, parent])
  if (err) return <div className="gh-alert err">{err}</div>
  if (!items) return <p className="gh-muted small">{tx('Memuat…', 'Loading…')}</p>
  if (!items.length) return <p className="gh-muted small">{tx('Kosong.', 'Empty.')}</p>
  return (
    <ul className="ds-tree">
      {items.map((r) => {
        const Icon = ICONS[r.kind] ?? Layers
        return (
          <li key={r.id}>
            <button
              className={`ds-node${picked === r.id ? ' on' : ''}`}
              onClick={() =>
                r.has_children
                  ? setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))
                  : r.selectable && onPick({ id: r.id, name: r.name })
              }
            >
              {r.has_children ? (
                open[r.id] ? (
                  <ChevronDown size={14} />
                ) : (
                  <ChevronRight size={14} />
                )
              ) : (
                <span className="ds-pad" />
              )}
              <Icon size={14} strokeWidth={1.75} />
              <span>{r.name}</span>
              {r.geometry_type && <em className="gh-muted small">{r.geometry_type}</em>}
            </button>
            {r.has_children && open[r.id] && (
              <Tree assetId={assetId} parent={r.id} onPick={onPick} picked={picked} />
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** REST sources have no catalogue: the endpoint is described by hand. */
function RestEndpoint({ onPick }: { onPick: (r: { id: string; name: string }) => void }) {
  const [path, setPath] = useState('')
  const [recordsPath, setRecordsPath] = useState('')
  const [lon, setLon] = useState('')
  const [lat, setLat] = useState('')
  const [paging, setPaging] = useState('none')
  const [param, setParam] = useState('')
  const [nextPath, setNextPath] = useState('')
  const build = useCallback(() => {
    const r: Record<string, unknown> = { path: path.trim() }
    if (recordsPath.trim()) r.records_path = recordsPath.trim()
    if (lon.trim() && lat.trim()) Object.assign(r, { lon_field: lon.trim(), lat_field: lat.trim() })
    if (paging !== 'none')
      r.paging = {
        type: paging,
        ...(param.trim() ? { param: param.trim() } : {}),
        ...(nextPath.trim() ? { next_path: nextPath.trim() } : {})
      }
    return JSON.stringify(r)
  }, [path, recordsPath, lon, lat, paging, param, nextPath])
  return (
    <div className="ds-form">
      <label>
        <span>{tx('Path endpoint', 'Endpoint path')} *</span>
        <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/hydrants" />
      </label>
      <label>
        <span>
          {tx(
            'Lokasi daftar record (JSON path, opsional)',
            'Record list location (JSON path, optional)'
          )}
        </span>
        <input
          value={recordsPath}
          onChange={(e) => setRecordsPath(e.target.value)}
          placeholder="data.items"
        />
      </label>
      <div className="ds-row">
        <label>
          <span>{tx('Kolom bujur (opsional)', 'Longitude field (optional)')}</span>
          <input value={lon} onChange={(e) => setLon(e.target.value)} placeholder="lon" />
        </label>
        <label>
          <span>{tx('Kolom lintang', 'Latitude field')}</span>
          <input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="lat" />
        </label>
      </div>
      <div className="ds-row">
        <label>
          <span>{tx('Halaman', 'Paging')}</span>
          <select value={paging} onChange={(e) => setPaging(e.target.value)}>
            <option value="none">{tx('Tanpa halaman', 'None')}</option>
            <option value="page">page=1,2,…</option>
            <option value="offset">offset/limit</option>
            <option value="next_link">{tx('Tautan berikutnya', 'Next link')}</option>
          </select>
        </label>
        {(paging === 'page' || paging === 'offset') && (
          <label>
            <span>{tx('Nama parameter', 'Parameter name')}</span>
            <input
              value={param}
              onChange={(e) => setParam(e.target.value)}
              placeholder={paging === 'page' ? 'page' : 'offset'}
            />
          </label>
        )}
        {paging === 'next_link' && (
          <label>
            <span>{tx('Lokasi tautan berikutnya', 'Next link location')}</span>
            <input
              value={nextPath}
              onChange={(e) => setNextPath(e.target.value)}
              placeholder="links.next"
            />
          </label>
        )}
      </div>
      <button
        className="gh-btn ghost"
        disabled={!path.trim()}
        onClick={() => onPick({ id: build(), name: path.trim() })}
      >
        {tx('Pratinjau', 'Preview')}
      </button>
    </div>
  )
}

function ResourcePreview({
  asset,
  resource
}: {
  asset: PortalAsset
  resource: { id: string; name: string }
}) {
  const [info, setInfo] = useState<DsInfo | null>(null)
  const [pv, setPv] = useState<DsPreview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  useEffect(() => {
    Promise.all([
      describeDsResource(asset.id, resource.id),
      previewDsResource(asset.id, resource.id, 20)
    ])
      .then(([i, p]) => (setInfo(i), setPv(p)))
      .catch((e) => setErr((e as Error).message))
  }, [asset.id, resource.id])
  return (
    <section className="ds-card">
      <div className="ds-card-head">
        <h2 className="ad-h">
          {tx('Pratinjau', 'Preview')} · {resource.name}
        </h2>
        {info && DATASOURCE_COPY_ENABLED && (
          <button
            className="gh-btn"
            disabled={!info.key_candidates.length && !info.fields.length}
            onClick={() => setImporting(true)}
          >
            {tx('Impor sebagai dataset', 'Import as dataset')}
          </button>
        )}
      </div>
      {err && <div className="gh-alert err">{err}</div>}
      {info && (
        <p className="gh-muted small">
          {info.geometry
            ? tx('Geometri: {g}', 'Geometry: {g}', { g: info.geometry.geometry_type })
            : tx('Tanpa geometri — data tabel', 'No geometry — table data')}{' '}
          · {tx('{n} kolom', '{n} fields', { n: info.fields.length })}
        </p>
      )}
      {pv && (
        <div className="ds-grid">
          <table>
            <thead>
              <tr>
                {pv.fields.map((f) => (
                  <th key={f.name} title={`${f.source_type} → ${f.data_type}`}>
                    {f.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pv.rows.map((r) => (
                <tr key={r.key}>
                  {pv.fields.map((f) => (
                    <td key={f.name}>{fmt(r.properties[f.name])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {importing && info && (
        <ImportDialog
          source={asset}
          resource={resource}
          info={info}
          onClose={() => setImporting(false)}
        />
      )}
    </section>
  )
}

function fmt(v: unknown): string {
  if (v === null || v === undefined) return ''
  return typeof v === 'object' ? JSON.stringify(v) : String(v)
}
