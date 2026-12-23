import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChevronRight,
  Database,
  Folder,
  Layers,
  Pencil,
  Plug,
  PlugZap,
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
  type DsPreview
} from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { tx } from '../../i18n'
import {
  ConfigForm,
  fieldLabel,
  fieldText,
  initialValues,
  splitValues,
  visibleFields,
  type ConfigValues
} from './ConfigForm'
import { Facts } from '../catalogue/StepForm'
import { ImportDialog } from './ImportDialog'
import { DATASOURCE_COPY_ENABLED } from '../../config/features'
import { pathTo, ROOT, searchLevels, unread, type DsLevels } from '../../lib/dsLevels'
import { Pager, usePages } from '../ui'
import './datasource.css'

const ICONS: Record<string, typeof Folder> = {
  schema: Database,
  folder: Folder,
  service: Server,
  table: Table2,
  view: Table2,
  layer: Layers
}

/** Rows asked for in a preview; the API gives 100 at most. */
const PREVIEW_ROWS = 100
/** Folders one search reads by itself: the API allows 20 requests a minute per user. */
const SEARCH_BATCH = 12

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

  const cancel = () => {
    // What was typed goes away, also a password.
    if (info)
      setValues(initialValues(info.config_schema, (asset.config?.settings as ConfigValues) ?? {}))
    setMsg(null)
    setEditing(false)
  }

  return (
    <div className="ds-view">
      <section className="ds-card">
        <div className="ds-card-head">
          <h2 className="ad-h">
            {editing ? tx('Ubah koneksi', 'Edit connection') : tx('Koneksi', 'Connection')}
          </h2>
          {!editing && (
            <div className="ds-actions">
              <button className="gh-btn ghost small" disabled={busy} onClick={() => void test()}>
                <PlugZap size={14} strokeWidth={1.75} /> {tx('Uji koneksi', 'Test connection')}
              </button>
              <button
                className="gh-btn ghost small"
                disabled={busy || !info}
                onClick={() => (setMsg(null), setEditing(true))}
              >
                <Pencil size={14} strokeWidth={1.75} /> {tx('Ubah', 'Edit')}
              </button>
            </div>
          )}
        </div>
        {msg && (
          <div className={`gh-alert ${msg.ok ? 'ok' : 'err'}`} role="status">
            {msg.text}
          </div>
        )}
        {!editing && (
          <div className="ds-props">
            <Facts rows={connectionRows(info, kind, values, asset.secretsSet ?? [])} />
          </div>
        )}
        {editing && info && (
          <>
            <ConfigForm
              schema={info.config_schema}
              values={values}
              onChange={setValues}
              secretsSet={asset.secretsSet}
              disabled={busy}
            />
            <p className="gh-muted small">
              {tx(
                'Mengubah host, port, database atau URL menghapus password/token tersimpan — isi ulang di form ini.',
                'Changing the host, port, database or URL removes the stored password/token — enter it again in this form.'
              )}
            </p>
            <div className="ds-actions">
              <button className="gh-btn" disabled={busy} onClick={() => void save()}>
                {tx('Simpan', 'Save')}
              </button>
              <button className="gh-btn ghost" disabled={busy} onClick={cancel}>
                {tx('Batal', 'Cancel')}
              </button>
            </div>
          </>
        )}
      </section>

      <section className="ds-card">
        <h2 className="ad-h">{tx('Jelajahi data', 'Browse data')}</h2>
        <div className="ds-browse">
          <div className="ds-browse-list">
            {kind === 'rest' ? (
              <RestEndpoint onPick={setPicked} />
            ) : (
              <Levels
                key={asset.modified}
                assetId={asset.id}
                onPick={setPicked}
                picked={picked?.id}
              />
            )}
          </div>
          {picked ? (
            <ResourcePreview key={picked.id} asset={asset} resource={picked} />
          ) : (
            <div className="ds-browse-empty">
              <Table2 size={24} strokeWidth={1.5} aria-hidden />
              <p>
                {kind === 'rest'
                  ? tx(
                      'Isi endpoint lalu tekan Pratinjau untuk melihat datanya.',
                      'Fill in an endpoint and press Preview to see its data.'
                    )
                  : tx(
                      'Pilih tabel atau layer untuk melihat datanya.',
                      'Choose a table or layer to see its data.'
                    )}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

/** What identifies the connection: settings with a value, and whether the credentials are there. */
function connectionRows(
  info: DataSourceKind | null,
  kind: string,
  values: ConfigValues,
  stored: string[]
): [string, ReactNode][] {
  const fields = info ? visibleFields(info.config_schema, values) : []
  const secrets = fields.filter((f) => f.secret)
  const lacking = secrets.filter((f) => f.required && !stored.includes(f.name))
  return [
    [tx('Jenis', 'Type'), info?.label ?? kind],
    ...fields
      .filter((f) => !f.secret)
      .map((f): [string, ReactNode] => [
        fieldLabel(f),
        // A certificate is pages of text; that there is one says enough.
        f.kind === 'textarea'
          ? fieldText(f, values) && tx('Terpasang', 'Installed')
          : fieldText(f, values)
      ]),
    [
      tx('Kredensial', 'Credentials'),
      lacking.length > 0 ? (
        <span className="ds-lacking">
          {tx('Belum diisi: {f}', 'Not filled in: {f}', { f: lacking.map(fieldLabel).join(', ') })}
        </span>
      ) : (
        secrets.some((f) => stored.includes(f.name)) &&
        tx('Tersimpan terenkripsi', 'Stored encrypted')
      )
    ]
  ]
}

/**
 * The folders, services and tables of a source, one level at a time. One search for the whole
 * source and one pager, whatever the level.
 */
function Levels({
  assetId,
  onPick,
  picked
}: {
  assetId: string
  onPick: (r: { id: string; name: string }) => void
  picked?: string
}) {
  const [levels, setLevels] = useState<DsLevels>({})
  const [at, setAt] = useState(ROOT)
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  /** The page of each level, to come back to. */
  const pageOf = useRef<Record<string, number>>({})
  const needle = q.trim()
  const items = needle ? searchLevels(levels, needle) : levels[at]
  const pages = usePages(items ?? [])
  const left = needle ? unread(levels) : []

  const read = useCallback(
    async (ids: string[]) => {
      setErr(null)
      setReading(true)
      try {
        for (const id of ids) {
          const found = await listDsResources(assetId, id || undefined)
          setLevels((cur) => ({ ...cur, [id]: found }))
        }
      } catch (e) {
        setErr((e as Error).message)
      } finally {
        setReading(false)
      }
    },
    [assetId]
  )
  useEffect(() => void read([ROOT]), [read])

  // The first search reads the folders that were not opened yet; a further batch is a click away.
  const searchFolders = useRef(() => {})
  searchFolders.current = () => {
    if (!reading && left.length) void read(left.slice(0, SEARCH_BATCH).map((r) => r.id))
  }
  const searching = needle !== ''
  useEffect(() => {
    if (!searching) return
    const timer = setTimeout(() => searchFolders.current(), 400)
    return () => clearTimeout(timer)
  }, [searching])

  const open = (id: string) => {
    if (!needle) pageOf.current[at] = pages.pager.page
    setQ('')
    setAt(id)
    pages.pager.onPage(pageOf.current[id] ?? 0)
    if (!levels[id]) void read([id])
    list.current?.focus()
  }
  const here = Object.values(levels)
    .flat()
    .find((r) => r.id === at)
  const crumbs = here ? [...pathTo(levels, at), here] : []

  return (
    <div className="ds-levels">
      <input
        type="search"
        value={q}
        onChange={(e) => {
          if (!needle) pageOf.current[at] = pages.pager.page
          setQ(e.target.value)
          pages.pager.onPage(e.target.value.trim() ? 0 : (pageOf.current[at] ?? 0))
        }}
        placeholder={tx('Cari di sumber data ini…', 'Search this data source…')}
        aria-label={tx('Cari di sumber data ini', 'Search this data source')}
      />
      {!needle && crumbs.length > 0 && (
        <nav className="ds-crumbs" aria-label={tx('Lokasi', 'Location')}>
          <button type="button" onClick={() => open(ROOT)}>
            {tx('Semua', 'All')}
          </button>
          {crumbs.map((c, i) => (
            <Fragment key={c.id}>
              <ChevronRight size={12} strokeWidth={2} aria-hidden />
              {i < crumbs.length - 1 ? (
                <button type="button" onClick={() => open(c.id)}>
                  {c.name}
                </button>
              ) : (
                <span aria-current="location">{c.name}</span>
              )}
            </Fragment>
          ))}
        </nav>
      )}
      <ul className="ds-list" ref={list} tabIndex={-1}>
        {pages.shown.map((r) => {
          const Icon = ICONS[r.kind] ?? Layers
          const path = needle ? pathTo(levels, r.id) : []
          return (
            <li key={r.id}>
              <button
                type="button"
                className={`ds-node${picked === r.id ? ' on' : ''}`}
                disabled={!r.has_children && !r.selectable}
                aria-current={picked === r.id || undefined}
                onClick={() => (r.has_children ? open(r.id) : onPick({ id: r.id, name: r.name }))}
              >
                <Icon size={16} strokeWidth={1.75} aria-hidden />
                <span>
                  {r.name}
                  {(path.length > 0 || r.geometry_type) && (
                    <small>{path.map((p) => p.name).join(' / ') || r.geometry_type}</small>
                  )}
                </span>
                {r.has_children && <ChevronRight size={14} strokeWidth={2} aria-hidden />}
              </button>
            </li>
          )
        })}
      </ul>
      {reading && (
        <p className="gh-muted small" role="status">
          {needle
            ? tx('Mencari di folder lain…', 'Searching other folders…')
            : tx('Memuat…', 'Loading…')}
        </p>
      )}
      {!reading && !err && items?.length === 0 && (
        <p className="gh-muted small">
          {needle ? tx('Tidak ada yang cocok.', 'Nothing matches.') : tx('Kosong.', 'Empty.')}
        </p>
      )}
      {err && (
        <div className="gh-alert err" role="alert">
          {err}
        </div>
      )}
      {!reading && !needle && err && !levels[at] && (
        <button type="button" className="gh-btn ghost small" onClick={() => void read([at])}>
          {tx('Coba lagi', 'Try again')}
        </button>
      )}
      {!reading && left.length > 0 && (
        <button
          type="button"
          className="gh-btn ghost small"
          onClick={() => void read(left.slice(0, SEARCH_BATCH).map((r) => r.id))}
        >
          {tx('Cari juga di folder lainnya ({n})', 'Search the other folders too ({n})', {
            n: left.length
          })}
        </button>
      )}
      <Pager {...pages.pager} />
    </div>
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
  const pages = usePages(pv?.rows ?? [], resource.id)
  useEffect(() => {
    Promise.all([
      describeDsResource(asset.id, resource.id),
      previewDsResource(asset.id, resource.id, PREVIEW_ROWS)
    ])
      .then(([i, p]) => (setInfo(i), setPv(p)))
      .catch((e) => setErr((e as Error).message))
  }, [asset.id, resource.id])
  return (
    <section className="ds-preview" aria-label={tx('Pratinjau', 'Preview')}>
      <div className="ds-card-head">
        <div>
          <h3>{resource.name}</h3>
          {info && (
            <p className="gh-muted small">
              {info.geometry
                ? tx('Geometri: {g}', 'Geometry: {g}', { g: info.geometry.geometry_type })
                : tx('Tanpa geometri', 'No geometry')}
              , {tx('{n} kolom', '{n} fields', { n: info.fields.length })}
              {pv &&
                pv.rows.length >= PREVIEW_ROWS &&
                tx(', {n} baris pertama', ', first {n} rows', { n: PREVIEW_ROWS })}
            </p>
          )}
        </div>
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
      {!pv && !err && <p className="gh-muted small">{tx('Memuat…', 'Loading…')}</p>}
      {pv && pv.rows.length === 0 && (
        <p className="gh-muted small">{tx('Tidak ada baris.', 'No rows.')}</p>
      )}
      {pv && pv.rows.length > 0 && (
        <div className="ds-grid">
          <table className="ad-table">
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
              {pages.shown.map((r) => (
                <tr key={r.key}>
                  {pv.fields.map((f) => {
                    const text = fmt(r.properties[f.name])
                    return (
                      <td key={f.name} title={text}>
                        {text || <span className="gh-muted">—</span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager {...pages.pager} />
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
