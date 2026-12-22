// Asset details: one page per content item with an overview (preview,
// description, layers, metadata), a data view for datasets/forms (attribute
// table and fields) and settings (general info, sharing, data security, file,
// delete). Route: /catalogue/item/:id?tab=overview|data|settings
import { Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  Folder as FolderIcon,
  GitMerge,
  Link2,
  History,
  Info,
  Layers,
  ListTree,
  Map as MapIcon,
  Pencil,
  Settings2,
  Smartphone,
  ShieldCheck,
  Share2,
  Star,
  Table2,
  Trash2,
  Plug,
  RefreshCw
} from 'lucide-react'
import {
  createPolicy,
  deleteAsset,
  deletePolicy,
  deleteShare,
  downloadUrl,
  fetchAsset,
  fetchFeatures,
  fetchFeaturesAsOf,
  fetchFolders,
  fetchMembers,
  fetchTeams,
  listConflicts,
  listPolicies,
  listShares,
  putShare,
  setFavorite,
  updateAsset,
  withToken,
  type ContentFolder,
  listRelations,
  relationCounts,
  putShareWithRelated,
  deleteShareWithRelated,
  setAccessWithRelated,
  deleteAssetWithRelated,
  type AssetRelation,
  type RelatedResult
} from '../../services/api'
import { useAuth } from '../../auth'
import { getLocale, tx, useLanguage } from '../../i18n'
import {
  can,
  type AssetPolicy,
  type AssetShare,
  type OrgMember,
  type PortalAsset,
  type PortalTeam
} from '../../types/portal'
import {
  AccessBadge,
  AssetTypeIcon,
  EmptyState,
  SearchInput,
  Tabs,
  formatBytes,
  timeAgo,
  assetFacet
} from '../../components/ui'
import { Markdown } from '../../components/Markdown'
import { SchemaEditor } from '../../components/SchemaEditor'
import { ExportDialog } from '../../components/ExportDialog'
import { FilePanel, PoliciesPanel, SharingPanel, errMsg } from '../../components/asset/AssetPanels'
import { FieldDeploymentPanel } from '../../components/asset/FieldDeploymentPanel'
import { FieldAccessCheck } from '../../components/asset/FieldAccessCheck'
import { FeatureHistoryPanel } from '../../components/asset/FeatureHistoryPanel'
import { ConflictsPanel } from '../../components/asset/ConflictsPanel'
import { RelationsPanel } from '../../components/asset/RelationsPanel'
import { RelatedRecordsPanel } from '../../components/asset/RelatedRecordsPanel'
import { RasterPanel } from '../../components/asset/RasterPanel'
import { DataSourceView } from '../../components/datasource/ResourceBrowser'
import { ImportPanel } from '../../components/datasource/ImportPanel'
import { isImported } from '../../services/api'
import { confirmDialog, errorDialog } from '../../components/dialogs'
import '../../styles/asset-details.css'

const AssetPreviewMap = lazy(() => import('../../components/asset/AssetPreviewMap'))

type TabId = 'overview' | 'data' | 'related' | 'source' | 'settings'

const isData = (a: PortalAsset) => a.type === 'dataset' || a.type === 'form'
const cfg = (a: PortalAsset) => (a.config ?? {}) as Record<string, unknown>
const fmtDate = (iso: string) =>
  iso ? new Date(iso).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : '—'
const fmtNum = (n: number) => n.toLocaleString(getLocale())

interface SchemaLite {
  name: string
  alias?: string
  dataType?: string
  nullable?: boolean
  description?: string
}
const schemaOf = (a: PortalAsset): SchemaLite[] =>
  Array.isArray(cfg(a).schema) ? (cfg(a).schema as SchemaLite[]) : []

const geomLabel = (g?: unknown) => {
  const s = String(g ?? '').replace(/^Multi/, '')
  return s === 'Point'
    ? tx('Titik', 'Point')
    : s === 'LineString'
      ? tx('Garis', 'Line')
      : s === 'Polygon'
        ? tx('Poligon', 'Polygon')
        : s || '—'
}

// ---------------------------------------------------------------- page

export function AssetDetailsPage() {
  const { id = '' } = useParams()
  const { t, lang } = useLanguage()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [asset, setAsset] = useState<PortalAsset | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [folders, setFolders] = useState<ContentFolder[]>([])
  const [exporting, setExporting] = useState(false)

  const [relations, setRelations] = useState<AssetRelation[]>([])
  const load = useCallback(async () => {
    listRelations(id)
      .then(setRelations)
      .catch(() => setRelations([]))
    try {
      setAsset(await fetchAsset(id))
      setError(null)
    } catch (e) {
      setError(errMsg(e))
    }
  }, [id])
  useEffect(() => {
    setAsset(null)
    void load()
    fetchFolders()
      .then((r) => setFolders(r.folders))
      .catch(() => setFolders([]))
  }, [load])

  const canEdit = asset?.permission === 'edit' || asset?.permission === 'manage'
  const tabs = useMemo(() => {
    if (!asset) return []
    const list: { id: TabId; label: string; icon: typeof Info }[] = [
      { id: 'overview', label: tx('Ringkasan', 'Overview'), icon: Info }
    ]
    if (asset.type === 'datasource')
      list.push({ id: 'source', label: tx('Database', 'Database'), icon: Plug })
    if (isData(asset)) list.push({ id: 'data', label: 'Data', icon: Table2 })
    if (relations.some((r) => r.role === 'parent'))
      list.push({ id: 'related', label: tx('Tabel terkait', 'Related tables'), icon: Link2 })
    if (canEdit) list.push({ id: 'settings', label: tx('Pengaturan', 'Settings'), icon: Settings2 })
    return list
  }, [asset, canEdit, relations])
  const wanted = params.get('tab') as TabId | null
  const tab: TabId = tabs.some((x) => x.id === wanted) ? (wanted as TabId) : 'overview'
  const setTab = (next: TabId) => {
    const p = new URLSearchParams(params)
    if (next === 'overview') p.delete('tab')
    else p.set('tab', next)
    setParams(p, { replace: true })
  }

  if (error && !asset)
    return (
      <div className="page">
        <EmptyState
          icon={AlertTriangle}
          title={tx(
            'Aset tidak ditemukan atau Anda tidak punya akses',
            'Item not found or you have no access'
          )}
        >
          <button className="gh-btn ghost" onClick={() => navigate('/catalogue')}>
            <ArrowLeft size={15} strokeWidth={1.75} />{' '}
            {tx('Kembali ke Katalog', 'Back to Catalogue')}
          </button>
        </EmptyState>
      </div>
    )
  if (!asset) return <div className="page ad-loading">{tx('Memuat…', 'Loading…')}</div>

  const mine = asset.ownerId === user?.id
  const folderTitle =
    mine && asset.folderId ? folders.find((f) => f.id === asset.folderId)?.title : undefined

  const toggleFav = async () => {
    setAsset({ ...asset, favorited: !asset.favorited })
    try {
      await setFavorite(asset.id, !asset.favorited)
    } catch {
      void load()
    }
  }

  return (
    <div className="page ad">
      <nav className="ad-crumb" aria-label={tx('Navigasi', 'Breadcrumb')}>
        <Link to="/catalogue">{t('nav.catalogue')}</Link>
        {mine && (
          <>
            <span>/</span>
            <Link
              to={
                asset.folderId
                  ? `/catalogue?tab=mine&folder=${asset.folderId}`
                  : '/catalogue?tab=mine&folder=root'
              }
            >
              {folderTitle ?? user?.username}
            </Link>
          </>
        )}
      </nav>

      <header className="ad-hero">
        <span className={`ad-hero-icon t-${asset.type}`}>
          <AssetTypeIcon type={assetFacet(asset)} size={26} />
        </span>
        <div className="ad-hero-text">
          <div className="ad-hero-kicker">
            <span>{t('typeLabel.' + assetFacet(asset))}</span>
            <AccessBadge access={asset.access} label={t('access.' + asset.access)} />
            {isImported(asset) && (
              <Link
                className="ui-badge ad-import-badge"
                to={`?tab=settings&section=import`}
                title={tx(
                  'Hanya-baca; isinya mengikuti sumber data',
                  'Read-only; its content follows the data source'
                )}
              >
                <Plug size={12} strokeWidth={2} />{' '}
                {tx('Diimpor dari sumber data', 'Imported from a data source')}
              </Link>
            )}
            {asset.shared && (
              <span className="ui-badge">
                <Share2 size={12} strokeWidth={2} /> {tx('Dibagikan', 'Shared')}
              </span>
            )}
          </div>
          <h1>{asset.title}</h1>
          {relations.some((r) => r.role === 'child') && (
            <p className="ad-part-of">
              {tx('Bagian dari', 'Part of')}{' '}
              {relations
                .filter((r) => r.role === 'child')
                .map((r, i) => (
                  <span key={r.id}>
                    {i > 0 && ', '}
                    <Link to={`/catalogue/item/${r.other.id}`}>{r.other.title}</Link>
                  </span>
                ))}
            </p>
          )}
          <p>
            {tx('Oleh {o} · diperbarui {t}', 'By {o} · updated {t}', {
              o: asset.owner,
              t: timeAgo(asset.modified, lang)
            })}
          </p>
        </div>
        <div className="ad-hero-actions">
          <PrimaryAction asset={asset} />
          {user && isData(asset) && (
            <button className="gh-btn ghost" onClick={() => setExporting(true)}>
              <FileDown size={15} strokeWidth={1.75} /> {tx('Ekspor', 'Export')}
            </button>
          )}
          <button
            className={`ui-icon-btn fav ${asset.favorited ? 'on' : ''}`}
            onClick={() => void toggleFav()}
            title={tx('Favorit', 'Favorite')}
            aria-pressed={asset.favorited}
          >
            <Star size={17} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      <Tabs value={tab} onChange={setTab} items={tabs} />

      {tab === 'overview' && (
        <Overview
          asset={asset}
          folderTitle={folderTitle}
          canEdit={canEdit}
          onEdit={() => setTab('settings')}
          onChanged={() => void load()}
        />
      )}
      {tab === 'data' && isData(asset) && (
        <DataView asset={asset} relations={relations} onSchemaSaved={() => void load()} />
      )}
      {tab === 'related' && <RelatedTablesView asset={asset} relations={relations} />}
      {tab === 'source' && asset.type === 'datasource' && (
        <DataSourceView asset={asset} onChanged={() => void load()} />
      )}
      {tab === 'settings' && canEdit && (
        <SettingsView
          asset={asset}
          relations={relations}
          mine={mine}
          canPublic={can(user, 'share:public')}
          canOrg={can(user, 'share:org')}
          onChanged={load}
          onDeleted={() => navigate('/catalogue', { replace: true })}
        />
      )}
      {exporting && <ExportDialog asset={asset} onClose={() => setExporting(false)} />}
    </div>
  )
}

function PrimaryAction({ asset }: { asset: PortalAsset }) {
  const navigate = useNavigate()
  if (asset.type === 'map')
    return (
      <button className="gh-btn" onClick={() => navigate('/apps/map-studio?asset=' + asset.id)}>
        <MapIcon size={15} strokeWidth={1.75} /> {tx('Buka di Map Studio', 'Open in Map Studio')}
      </button>
    )
  if (asset.type === 'app')
    return (
      <button className="gh-btn" onClick={() => navigate('/apps/view/' + asset.id)}>
        <ExternalLink size={15} strokeWidth={1.75} /> {tx('Buka aplikasi', 'Open app')}
      </button>
    )
  if (asset.type === 'field')
    return (
      <button className="gh-btn" onClick={() => navigate('/field/' + asset.id)}>
        <Smartphone size={15} strokeWidth={1.75} /> {tx('Buka di Field', 'Open in Field')}
      </button>
    )
  if (asset.hasFile)
    return (
      <a
        className="gh-btn"
        href={withToken(downloadUrl(asset.id))}
        target="_blank"
        rel="noreferrer"
      >
        <Download size={15} strokeWidth={1.75} /> {tx('Unduh', 'Download')}
      </a>
    )
  return null
}

// ---------------------------------------------------------------- overview

interface LayerRow {
  key: string
  title: string
  kind: string
  detail?: string
  link?: string
}

function layersOf(a: PortalAsset): LayerRow[] {
  const c = cfg(a)
  if (isData(a)) {
    const n = a.featureCount
    return [
      {
        key: a.id,
        title: a.title,
        kind: geomLabel(c.geometry_type),
        detail: [
          n != null ? tx('{n} fitur', '{n} features', { n: fmtNum(n) }) : null,
          tx('{n} field', '{n} fields', { n: schemaOf(a).length })
        ]
          .filter(Boolean)
          .join(' · ')
      }
    ]
  }
  if (a.type === 'raster') {
    const r = c.raster as
      { status?: string; width?: number; height?: number; bands?: number } | undefined
    if (r?.status !== 'ready') return []
    const detail = tx('{w} × {h} px · {b} band', '{w} × {h} px · {b} band(s)', {
      w: fmtNum(r.width ?? 0),
      h: fmtNum(r.height ?? 0),
      b: r.bands ?? 0
    })
    return [{ key: a.id, title: a.title, kind: 'Raster', detail }]
  }
  const raw = Array.isArray(c.layers) ? (c.layers as Record<string, unknown>[]) : []
  if (a.type === 'map')
    return raw
      .filter((l) => l && l.id)
      .map((l) => ({
        key: String(l.id),
        title: String(l.name ?? l.title ?? l.id),
        kind:
          l.itemType === 'raster'
            ? 'Raster'
            : l.serviceType
              ? String(l.serviceType)
              : geomLabel(l.geometryType),
        detail: l.assetId
          ? tx('Dataset terhubung', 'Linked dataset')
          : l.url
            ? tx('Sumber eksternal', 'External source')
            : tx('Tersimpan di peta', 'Stored in map'),
        link: l.assetId ? `/catalogue/item/${String(l.assetId)}` : undefined
      }))
  return raw.map((l, i) => ({
    key: String(l.name ?? i),
    title: String(l.title || l.name || `Layer ${i + 1}`),
    kind: c.service_type ? String(c.service_type) : geomLabel(l.geometry_type),
    detail: [
      l.name ? String(l.name) : null,
      l.format ? String(l.format) : null,
      l.srs ? String(l.srs) : null
    ]
      .filter(Boolean)
      .join(' · ')
  }))
}

function Overview({
  asset,
  folderTitle,
  canEdit,
  onEdit,
  onChanged
}: {
  asset: PortalAsset
  folderTitle?: string
  canEdit: boolean
  onEdit: () => void
  onChanged: () => void
}) {
  const { t } = useLanguage()
  const c = cfg(asset)
  const layers = layersOf(asset)
  const hosted = isData(asset)
  const showMap = hosted || !!asset.extent
  const [copied, setCopied] = useState(false)
  const [ogcCopied, setOgcCopied] = useState(false)
  const ogcUrl = `${window.location.origin}/ogc/collections/${asset.id}`

  const facts: [string, ReactNode][] = [
    [tx('Tipe', 'Type'), t('typeLabel.' + assetFacet(asset))],
    [tx('Pemilik', 'Owner'), asset.owner],
    ...(folderTitle
      ? ([
          [
            tx('Folder', 'Folder'),
            <span className="ad-inline" key="f">
              <FolderIcon size={13} strokeWidth={1.75} /> {folderTitle}
            </span>
          ]
        ] as [string, ReactNode][])
      : []),
    [tx('Dibuat', 'Created'), fmtDate(asset.created)],
    [tx('Diubah', 'Modified'), fmtDate(asset.modified)],
    [tx('Dilihat', 'Views'), fmtNum(asset.viewCount)],
    ...(hosted && asset.featureCount != null
      ? ([[tx('Jumlah fitur', 'Features'), fmtNum(asset.featureCount)]] as [string, ReactNode][])
      : []),
    ...(hosted
      ? ([[tx('Geometri', 'Geometry'), geomLabel(c.geometry_type)]] as [string, ReactNode][])
      : []),
    ...(c.crs ? ([['CRS', String(c.crs)]] as [string, ReactNode][]) : []),
    ...(c.service_type
      ? ([
          [
            tx('Layanan', 'Service'),
            `${String(c.service_type)}${c.version ? ' ' + String(c.version) : ''}`
          ]
        ] as [string, ReactNode][])
      : []),
    ...(asset.hasFile
      ? ([[tx('Ukuran file', 'File size'), formatBytes(asset.sizeBytes ?? 0)]] as [
          string,
          ReactNode
        ][])
      : []),
    ...(asset.type === 'dataset' && c.kind !== 'table'
      ? ([
          [
            tx('URL OGC API Features', 'OGC API Features URL'),
            <span className="ad-inline" key="ogc">
              <code>{ogcUrl}</code>
              <button
                className="ui-icon-btn sm"
                title={tx('Salin URL', 'Copy URL')}
                onClick={() => {
                  void navigator.clipboard?.writeText(ogcUrl).then(() => {
                    setOgcCopied(true)
                    window.setTimeout(() => setOgcCopied(false), 1500)
                  })
                }}
              >
                {ogcCopied ? (
                  <Check size={14} strokeWidth={2} />
                ) : (
                  <Copy size={14} strokeWidth={1.75} />
                )}
              </button>
            </span>
          ]
        ] as [string, ReactNode][])
      : []),
    [
      tx('Izin Anda', 'Your permission'),
      <span className="ad-perm" key="p">
        {permLabel(asset.permission)}
      </span>
    ]
  ]

  return (
    <div className="ad-overview">
      <div className="ad-main">
        <section className="ad-card ad-preview">
          {showMap ? (
            <Suspense fallback={<div className="ad-map ad-map-wait" />}>
              <AssetPreviewMap asset={asset} hosted={hosted} />
            </Suspense>
          ) : (
            <div className={`ad-placeholder t-${asset.type}`}>
              <AssetTypeIcon type={assetFacet(asset)} size={40} />
            </div>
          )}
        </section>

        <section className="ad-section">
          <div className="ad-section-head">
            <h2>{tx('Deskripsi', 'Description')}</h2>
            {canEdit && (
              <button className="gh-btn ghost small" onClick={onEdit}>
                <Pencil size={13} strokeWidth={1.75} /> {tx('Ubah', 'Edit')}
              </button>
            )}
          </div>
          {asset.description ? (
            <div className="ad-prose">
              <Markdown text={asset.description} breaks />
            </div>
          ) : (
            <p className="gh-muted">
              {tx('Belum ada deskripsi untuk aset ini.', 'This item has no description yet.')}
            </p>
          )}
        </section>

        {asset.type === 'field' && <FieldDeploymentPanel asset={asset} />}

        {asset.type === 'raster' && (
          <RasterPanel asset={asset} canEdit={canEdit} onChanged={onChanged} />
        )}

        {(layers.length > 0 ||
          ['map', 'service', 'tile', 'dataset', 'form', 'raster'].includes(asset.type)) && (
          <section className="ad-section">
            <div className="ad-section-head">
              <h2>
                <Layers size={16} strokeWidth={1.75} /> {tx('Layer', 'Layers')}{' '}
                <span className="ad-count">{layers.length}</span>
              </h2>
            </div>
            {layers.length === 0 ? (
              <p className="gh-muted">{tx('Belum ada layer.', 'No layers yet.')}</p>
            ) : (
              <ol className="ad-layers">
                {layers.map((l, i) => (
                  <li key={l.key}>
                    <span className="ad-layer-idx">{i + 1}</span>
                    <div className="ad-layer-main">
                      {l.link ? (
                        <Link to={l.link} className="ad-layer-title">
                          {l.title}
                        </Link>
                      ) : (
                        <span className="ad-layer-title">{l.title}</span>
                      )}
                      {l.detail && <span className="ad-layer-sub">{l.detail}</span>}
                    </div>
                    <span className="ad-chip">{l.kind}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>

      <aside className="ad-side">
        <section className="ad-card ad-facts">
          <h3>{tx('Informasi aset', 'Item information')}</h3>
          <dl>
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="ad-id">
            <code>{asset.id}</code>
            <button
              className="ui-icon-btn sm"
              title={tx('Salin ID', 'Copy ID')}
              onClick={() => {
                void navigator.clipboard?.writeText(asset.id).then(() => {
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1500)
                })
              }}
            >
              {copied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.75} />}
            </button>
          </div>
        </section>

        <section className="ad-card">
          <h3>{tx('Tag', 'Tags')}</h3>
          {asset.tags.length ? (
            <div className="tag-row">
              {asset.tags.map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
            </div>
          ) : (
            <p className="gh-muted small">{tx('Tanpa tag.', 'No tags.')}</p>
          )}
        </section>
      </aside>
    </div>
  )
}

const permLabel = (p?: string) =>
  p === 'manage'
    ? tx('Kelola', 'Manage')
    : p === 'edit'
      ? 'Edit'
      : p === 'view'
        ? tx('Lihat', 'View')
        : '—'

// ---------------------------------------------------------------- data

/** Parent dataset: its related tables, each with the number of records the caller can read. */
function RelatedTablesView({
  asset,
  relations
}: {
  asset: PortalAsset
  relations: AssetRelation[]
}) {
  const parents = relations.filter((r) => r.role === 'parent')
  const [counts, setCounts] = useState<Record<string, number | null>>({})
  useEffect(() => {
    for (const r of parents)
      relationCounts(asset.id, r.id)
        .then((c) =>
          setCounts((cur) => ({ ...cur, [r.id]: Object.values(c).reduce((a, b) => a + b, 0) }))
        )
        .catch(() => setCounts((cur) => ({ ...cur, [r.id]: null })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, relations])
  return (
    <section className="ad-card ad-pad">
      <h2 className="ad-h">{tx('Tabel terkait', 'Related tables')}</h2>
      <ul className="ad-rel-list">
        {parents.map((r) => (
          <li key={r.id}>
            <Table2 size={15} strokeWidth={1.75} />
            <div>
              <strong>{r.name}</strong>
              <span className="gh-muted small">
                {r.other.title} ·{' '}
                {counts[r.id] == null
                  ? '—'
                  : tx('{n} catatan', '{n} records', { n: fmtNum(counts[r.id] ?? 0) })}
              </span>
            </div>
            <Link className="gh-btn ghost small" to={`/catalogue/item/${r.other.id}?tab=data`}>
              {tx('Buka', 'Open')}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DataView({
  asset,
  relations,
  onSchemaSaved
}: {
  asset: PortalAsset
  relations: AssetRelation[]
  onSchemaSaved: () => void
}) {
  const [view, setView] = useState<'table' | 'fields'>('table')
  const manage = asset.permission === 'manage'
  return (
    <div className="ad-data">
      <div className="ad-data-bar">
        <div className="gh-seg" role="tablist">
          <button
            className={view === 'table' ? 'active' : ''}
            onClick={() => setView('table')}
            role="tab"
            aria-selected={view === 'table'}
          >
            <Table2 size={14} strokeWidth={1.75} /> {tx('Tabel', 'Table')}
          </button>
          <button
            className={view === 'fields' ? 'active' : ''}
            onClick={() => setView('fields')}
            role="tab"
            aria-selected={view === 'fields'}
          >
            <ListTree size={14} strokeWidth={1.75} /> {tx('Field', 'Fields')}
          </button>
        </div>
      </div>
      {view === 'table' ? (
        <FeatureTable
          asset={asset}
          relations={relations}
          canEdit={(asset.permission === 'edit' || manage) && !isImported(asset)}
        />
      ) : manage ? (
        <section className="ad-card ad-pad">
          {isImported(asset) && (
            <p className="gh-muted small">
              {tx(
                'Nama dan tipe field mengikuti sumber data; hanya alias, urutan, deskripsi dan domain yang bisa diubah.',
                'Field names and types follow the data source; only aliases, order, descriptions and domains can change.'
              )}
            </p>
          )}
          <SchemaEditor assetId={asset.id} onSaved={onSchemaSaved} />
        </section>
      ) : (
        <FieldList asset={asset} />
      )}
    </div>
  )
}

const TABLE_LIMIT = 5000
const PAGE = 50

function cellText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function FeatureTable({
  asset,
  relations,
  canEdit
}: {
  asset: PortalAsset
  relations: AssetRelation[]
  canEdit: boolean
}) {
  const parentRels = relations.filter((r) => r.role === 'parent')
  const childKeys = new Map(
    relations.filter((r) => r.role === 'child').map((r) => [r.child_key, r])
  )
  const [relCounts, setRelCounts] = useState<Record<string, Record<string, number>>>({})
  const [relatedFor, setRelatedFor] = useState<{ rel: AssetRelation; fid: string } | null>(null)
  useEffect(() => {
    for (const r of parentRels)
      relationCounts(asset.id, r.id)
        .then((c) => setRelCounts((cur) => ({ ...cur, [r.id]: c })))
        .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, relations])
  const [rows, setRows] = useState<GeoJSON.Feature[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  // "View as of": a datetime-local value; empty = live data.
  const [asOf, setAsOf] = useState('')
  const [historyStart, setHistoryStart] = useState<string | null>(null)
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const asOfIso = asOf ? new Date(asOf).toISOString() : ''

  useEffect(() => {
    setRows(null)
    setErr(null)
    const load = asOfIso
      ? fetchFeaturesAsOf(asset.id, asOfIso, TABLE_LIMIT).then((fc) => {
          setHistoryStart(fc.history_start ?? null)
          return fc
        })
      : fetchFeatures(asset.id, TABLE_LIMIT)
    load.then((fc) => setRows(fc.features)).catch((e) => setErr(errMsg(e)))
  }, [asset.id, asOfIso, reload])

  const schema = schemaOf(asset)
  const cols = useMemo(() => {
    const names = schema.map((f) => f.name)
    const seen = new Set(names)
    for (const f of rows ?? [])
      for (const k of Object.keys(f.properties ?? {}))
        if (!seen.has(k)) (seen.add(k), names.push(k))
    return names
  }, [rows, schema])
  const alias = (c: string) => schema.find((f) => f.name === c)?.alias || c

  const shown = useMemo(() => {
    let list = rows ?? []
    const needle = q.trim().toLowerCase()
    if (needle)
      list = list.filter((f) =>
        Object.values(f.properties ?? {}).some((v) => cellText(v).toLowerCase().includes(needle))
      )
    if (sort) {
      const { col, dir } = sort
      list = [...list].sort((a, b) => {
        const x = a.properties?.[col]
        const y = b.properties?.[col]
        if (x == null) return 1
        if (y == null) return -1
        return (
          (typeof x === 'number' && typeof y === 'number'
            ? x - y
            : cellText(x).localeCompare(cellText(y), getLocale(), { numeric: true })) * dir
        )
      })
    }
    return list
  }, [rows, q, sort])

  useEffect(() => setPage(0), [q, sort])
  const pages = Math.max(1, Math.ceil(shown.length / PAGE))
  const slice = shown.slice(page * PAGE, page * PAGE + PAGE)

  const asOfBar = (
    <label className="ad-asof">
      <History size={14} strokeWidth={1.75} />
      <span>{tx('Lihat per tanggal', 'View as of')}</span>
      <input
        type="datetime-local"
        value={asOf}
        max={new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16)}
        onChange={(e) => setAsOf(e.target.value)}
      />
    </label>
  )
  const asOfBanner = asOfIso && (
    <div className="ad-asof-banner">
      <span>
        {tx('Menampilkan data per', 'Showing data as of')}{' '}
        <strong>
          {new Date(asOfIso).toLocaleString(getLocale(), {
            dateStyle: 'medium',
            timeStyle: 'short'
          })}
        </strong>
        {historyStart && asOfIso < historyStart && (
          <>
            {' '}
            ·{' '}
            {tx(
              'Perkiraan: riwayat baru dicatat sejak',
              'Approximate: history recorded only since'
            )}{' '}
            {new Date(historyStart).toLocaleString(getLocale(), {
              dateStyle: 'medium',
              timeStyle: 'short'
            })}
          </>
        )}
      </span>
      <button className="gh-btn ghost small" onClick={() => setAsOf('')}>
        {tx('Kembali ke sekarang', 'Back to now')}
      </button>
    </div>
  )
  const historyPanel = historyFor && (
    <FeatureHistoryPanel
      asset={asset}
      featureId={historyFor}
      canEdit={canEdit && !asOfIso}
      alias={(c) => schemaOf(asset).find((f) => f.name === c)?.alias || c}
      onClose={() => setHistoryFor(null)}
      onRestored={() => setReload((n) => n + 1)}
    />
  )

  if (err) return <div className="gh-alert err">{err}</div>
  if (!rows)
    return <div className="ad-card ad-pad gh-muted">{tx('Memuat data…', 'Loading data…')}</div>
  if (rows.length === 0)
    return (
      <>
        {asOfBanner}
        {asOfIso ? (
          <EmptyState
            icon={History}
            title={tx('Tidak ada fitur pada waktu itu', 'No features at that time')}
          >
            {asOfBar}
          </EmptyState>
        ) : (
          <EmptyState icon={Table2} title={tx('Belum ada fitur', 'No features yet')}>
            <span className="gh-muted small">
              {tx(
                'Tambah data lewat Map Studio atau aplikasi Field.',
                'Add data from Map Studio or the Field app.'
              )}
            </span>
          </EmptyState>
        )}
      </>
    )

  return (
    <div className={`ad-table-wrap${historyFor || relatedFor ? ' with-history' : ''}`}>
      <section className="ad-card ad-table-card">
        {asOfBanner}
        <div className="ad-table-tools">
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder={tx('Cari nilai…', 'Search values…')}
          />
          {asOfBar}
          <span className="toolbar-count">
            {q
              ? tx('{a} dari {b} fitur', '{a} of {b} features', {
                  a: fmtNum(shown.length),
                  b: fmtNum(rows.length)
                })
              : tx('{n} fitur', '{n} features', { n: fmtNum(rows.length) })}
            {rows.length >= TABLE_LIMIT &&
              ` · ${tx('menampilkan {n} pertama', 'showing first {n}', { n: fmtNum(TABLE_LIMIT) })}`}
          </span>
        </div>
        <div className="ad-table-scroll">
          <table className="ad-table">
            <thead>
              <tr>
                <th className="ad-rownum">#</th>
                <th className="ad-rowact" aria-label={tx('Riwayat', 'History')} />
                {cols.map((c) => (
                  <th key={c}>
                    <button
                      onClick={() =>
                        setSort((s) =>
                          s?.col === c
                            ? s.dir === 1
                              ? { col: c, dir: -1 }
                              : null
                            : { col: c, dir: 1 }
                        )
                      }
                      title={c}
                    >
                      {alias(c)}
                      <ArrowUpDown
                        size={12}
                        strokeWidth={1.75}
                        className={sort?.col === c ? 'on' : ''}
                      />
                    </button>
                  </th>
                ))}
                {!asOfIso && parentRels.map((r) => <th key={r.id}>{r.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {slice.map((f, i) => (
                <tr
                  key={String(f.id ?? i)}
                  className={historyFor && historyFor === f.id ? 'selected' : undefined}
                >
                  <td className="ad-rownum">{page * PAGE + i + 1}</td>
                  <td className="ad-rowact">
                    {f.id != null && (
                      <button
                        className="ui-icon-btn sm"
                        onClick={() => (setRelatedFor(null), setHistoryFor(String(f.id)))}
                        title={tx('Riwayat', 'History')}
                        aria-label={tx('Riwayat', 'History')}
                      >
                        <History size={14} strokeWidth={1.75} />
                      </button>
                    )}
                  </td>
                  {cols.map((c) => {
                    const v = f.properties?.[c]
                    const rel = childKeys.get(c)
                    if (rel && typeof v === 'string' && v)
                      return (
                        <td key={c}>
                          <Link
                            to={`/catalogue/item/${rel.other.id}?tab=data`}
                            title={`${rel.other.title} · ${v}`}
                          >
                            <code>{v.slice(0, 8)}</code>
                          </Link>
                        </td>
                      )
                    return (
                      <td
                        key={c}
                        className={typeof v === 'number' ? 'num' : v == null ? 'nil' : undefined}
                      >
                        {v == null
                          ? '—'
                          : typeof v === 'boolean'
                            ? v
                              ? tx('Ya', 'Yes')
                              : tx('Tidak', 'No')
                            : cellText(v)}
                      </td>
                    )
                  })}
                  {!asOfIso &&
                    parentRels.map((r) => (
                      <td key={r.id}>
                        {f.id != null && (
                          <button
                            className="gh-btn ghost small"
                            onClick={() => (
                              setHistoryFor(null),
                              setRelatedFor({ rel: r, fid: String(f.id) })
                            )}
                          >
                            {r.name} ({relCounts[r.id]?.[String(f.id)] ?? 0})
                          </button>
                        )}
                      </td>
                    ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="ad-pager">
            <button
              className="ui-icon-btn sm"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
              aria-label={tx('Sebelumnya', 'Previous')}
            >
              <ChevronLeft size={15} strokeWidth={1.75} />
            </button>
            <span>{tx('Halaman {a} dari {b}', 'Page {a} of {b}', { a: page + 1, b: pages })}</span>
            <button
              className="ui-icon-btn sm"
              disabled={page >= pages - 1}
              onClick={() => setPage((p) => p + 1)}
              aria-label={tx('Berikutnya', 'Next')}
            >
              <ChevronRight size={15} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </section>
      {historyPanel}
      {relatedFor && (
        <RelatedRecordsPanel
          child={relatedFor.rel.other.id}
          relation={relatedFor.rel}
          parentFid={relatedFor.fid}
          onClose={() => setRelatedFor(null)}
        />
      )}
    </div>
  )
}

function FieldList({ asset }: { asset: PortalAsset }) {
  const schema = schemaOf(asset)
  if (!schema.length)
    return (
      <p className="gh-muted">
        {tx('Skema field belum didefinisikan.', 'No field schema defined yet.')}
      </p>
    )
  return (
    <section className="ad-card ad-table-card">
      <div className="ad-table-scroll">
        <table className="ad-table">
          <thead>
            <tr>
              <th>{tx('Nama', 'Name')}</th>
              <th>Alias</th>
              <th>{tx('Tipe', 'Type')}</th>
              <th>{tx('Wajib', 'Required')}</th>
              <th>{tx('Keterangan', 'Description')}</th>
            </tr>
          </thead>
          <tbody>
            {schema.map((f) => (
              <tr key={f.name}>
                <td>
                  <code>{f.name}</code>
                </td>
                <td>{f.alias || '—'}</td>
                <td>{f.dataType || 'text'}</td>
                <td>{f.nullable === false ? tx('Ya', 'Yes') : tx('Tidak', 'No')}</td>
                <td className="gh-muted">{f.description || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="gh-muted small ad-pad-x">
        {tx(
          'Hanya pengelola dataset yang dapat mengubah field.',
          'Only dataset managers can change fields.'
        )}
      </p>
    </section>
  )
}

// ---------------------------------------------------------------- settings

type Section =
  'general' | 'import' | 'sharing' | 'security' | 'relations' | 'conflicts' | 'file' | 'danger'

function SettingsView(props: {
  asset: PortalAsset
  relations: AssetRelation[]
  mine: boolean
  canPublic: boolean
  canOrg: boolean
  onChanged: () => Promise<void>
  onDeleted: () => void
}) {
  const { asset, mine } = props
  const childTables = props.relations.filter((r) => r.role === 'parent')
  // Package actions: also apply sharing to related tables (ticked by default).
  const [withRelated, setWithRelated] = useState(true)
  const packaged = childTables.length > 0 && withRelated
  const skippedText = (r?: RelatedResult) =>
    r && r.skipped.length > 0
      ? ` ${tx('Dilewati (tidak punya akses kelola):', 'Skipped (no manage access):')} ${r.skipped.map((x) => x.title ?? x.id.slice(0, 8)).join(', ')}`
      : ''
  const manage = asset.permission === 'manage'
  const [shares, setShares] = useState<AssetShare[]>([])
  const [policies, setPolicies] = useState<AssetPolicy[]>([])
  const [members, setMembers] = useState<OrgMember[]>([])
  const [teams, setTeams] = useState<PortalTeam[]>([])
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  const reload = useCallback(async () => {
    if (!manage) return
    setShares(await listShares(asset.id))
    if (isData(asset)) setPolicies(await listPolicies(asset.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, manage])
  useEffect(() => {
    void reload().catch(() => {})
    fetchMembers()
      .then(setMembers)
      .catch(() => {})
    fetchTeams()
      .then(setTeams)
      .catch(() => {})
  }, [reload])

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setNotice(null)
    try {
      const res = (await fn()) as { related?: RelatedResult } | undefined
      await Promise.all([reload(), props.onChanged()])
      setNotice({ ok: true, text: ok + skippedText(res?.related) })
    } catch (e) {
      setNotice({ ok: false, text: errMsg(e) })
    }
  }

  const sections: { id: Section; label: string; icon: typeof Info; show: boolean }[] = [
    { id: 'general', label: tx('Umum', 'General'), icon: FileText, show: true },
    { id: 'import', label: tx('Impor', 'Import'), icon: RefreshCw, show: isImported(asset) },
    { id: 'sharing', label: tx('Berbagi', 'Sharing'), icon: Share2, show: manage },
    {
      id: 'security',
      label: tx('Keamanan data', 'Data security'),
      icon: ShieldCheck,
      show: manage && isData(asset)
    },
    {
      id: 'relations',
      label: tx('Relasi', 'Relations'),
      icon: Link2,
      show: manage && asset.type === 'dataset'
    },
    {
      id: 'conflicts',
      label: tx('Konflik sinkron', 'Sync conflicts'),
      icon: GitMerge,
      show: manage && isData(asset)
    },
    { id: 'file', label: 'File', icon: Download, show: true },
    { id: 'danger', label: tx('Hapus aset', 'Delete item'), icon: Trash2, show: mine }
  ]
  const visible = sections.filter((s) => s.show)
  const [params] = useSearchParams()
  const [current, setCurrent] = useState<Section>((params.get('section') as Section) || 'general')
  const [openConflicts, setOpenConflicts] = useState(0)
  useEffect(() => {
    if (!manage || !isData(asset)) return
    listConflicts(asset.id)
      .then((l) => setOpenConflicts(l.length))
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, manage])
  const active = visible.some((s) => s.id === current) ? current : 'general'

  const remove = async () => {
    const ok = await confirmDialog({
      title: tx('Hapus “{t}”?', 'Delete “{t}”?', { t: asset.title }),
      message: tx(
        'Aset beserta data, file, dan pengaturan berbaginya dihapus permanen.',
        'The item and its data, file and sharing settings are permanently deleted.'
      ),
      confirmLabel: tx('Hapus', 'Delete'),
      danger: true
    })
    if (!ok) return
    // Related tables are kept unless the user opts in (default: keep).
    const alsoTables =
      childTables.length > 0 &&
      (await confirmDialog({
        title: tx('Hapus juga tabel terkait ({n})?', 'Also delete related tables ({n})?', {
          n: childTables.length
        }),
        message: `${childTables.map((r) => r.other.title).join(', ')}. ${tx('Pilih “Simpan tabel” untuk menyimpan datanya.', 'Choose “Keep tables” to keep their data.')}`,
        confirmLabel: tx('Hapus juga', 'Delete them too'),
        cancelLabel: tx('Simpan tabel', 'Keep tables'),
        danger: true
      }))
    try {
      if (alsoTables) await deleteAssetWithRelated(asset.id)
      else await deleteAsset(asset.id)
      props.onDeleted()
    } catch (e) {
      void errorDialog(e)
    }
  }

  return (
    <div className="ad-settings">
      <nav className="ad-subnav" aria-label={tx('Bagian pengaturan', 'Settings sections')}>
        {visible.map(({ id, label, icon: I }) => (
          <button
            key={id}
            className={`${active === id ? 'active' : ''} ${id === 'danger' ? 'danger' : ''}`}
            onClick={() => (setCurrent(id), setNotice(null))}
          >
            <I size={15} strokeWidth={1.75} /> {label}
            {id === 'conflicts' && openConflicts > 0 && (
              <span className="ad-count-badge">{openConflicts}</span>
            )}
          </button>
        ))}
      </nav>
      <div className="ad-settings-body">
        {notice && <div className={`gh-alert ${notice.ok ? '' : 'err'}`}>{notice.text}</div>}
        <section className="ad-card ad-pad">
          {active === 'general' && (
            <GeneralForm
              asset={asset}
              onSave={(p) =>
                run(
                  () => updateAsset(asset.id, p),
                  tx('Informasi aset disimpan.', 'Item details saved.')
                )
              }
            />
          )}
          {active === 'sharing' && (
            <>
              <h2 className="ad-h">{tx('Berbagi', 'Sharing')}</h2>
              {childTables.length > 0 && (
                <label className="gh-check ad-package-check">
                  <input
                    type="checkbox"
                    checked={withRelated}
                    onChange={(e) => setWithRelated(e.target.checked)}
                  />{' '}
                  {tx('Terapkan juga ke tabel terkait', 'Also apply to related tables')} (
                  {childTables.length})
                </label>
              )}
              <SharingPanel
                asset={asset}
                manage={manage}
                canPublic={props.canPublic}
                canOrg={props.canOrg}
                shares={shares}
                members={members.filter((m) => m.id !== asset.ownerId && m.status === 'active')}
                teams={teams}
                nameOf={(s) => s.principal_name ?? s.principal_id.slice(0, 8)}
                onVisibility={(v) =>
                  run(
                    () =>
                      packaged
                        ? setAccessWithRelated(asset.id, v)
                        : updateAsset(asset.id, { access: v }),
                    tx('Visibilitas diperbarui.', 'Visibility updated.')
                  )
                }
                onShare={(s) =>
                  run(
                    () => (packaged ? putShareWithRelated(asset.id, s) : putShare(asset.id, s)),
                    tx('Akses dibagikan.', 'Access shared.')
                  )
                }
                onUnshare={(s) =>
                  run(
                    () =>
                      packaged
                        ? deleteShareWithRelated(asset.id, s.principal_type, s.principal_id)
                        : deleteShare(asset.id, s.principal_type, s.principal_id),
                    tx('Akses dicabut.', 'Access revoked.')
                  )
                }
              />
              {asset.type === 'field' && <FieldAccessCheck asset={asset} shares={shares} />}
            </>
          )}
          {active === 'relations' && (
            <RelationsPanel asset={asset} onChanged={() => void props.onChanged()} />
          )}
          {active === 'import' && (
            <ImportPanel asset={asset} onChanged={() => void props.onChanged()} />
          )}
          {active === 'conflicts' && <ConflictsPanel asset={asset} onCount={setOpenConflicts} />}
          {active === 'security' && (
            <>
              <h2 className="ad-h">{tx('Keamanan data', 'Data security')}</h2>
              <PoliciesPanel
                asset={asset}
                manage={manage}
                policies={policies}
                members={members}
                teams={teams}
                onCreate={(name, rule) =>
                  run(
                    () => createPolicy(asset.id, name, rule),
                    tx('Kebijakan ditambahkan.', 'Policy added.')
                  )
                }
                onDelete={(p) =>
                  run(
                    () => deletePolicy(asset.id, p.id),
                    tx('Kebijakan dihapus.', 'Policy deleted.')
                  )
                }
              />
            </>
          )}
          {active === 'file' && (
            <>
              <h2 className="ad-h">File</h2>
              <FilePanel
                asset={asset}
                onUploaded={() =>
                  void run(
                    async () => {},
                    tx('File tersimpan di object storage.', 'File saved to object storage.')
                  )
                }
              />
            </>
          )}
          {active === 'danger' && (
            <div className="ad-danger">
              <h2 className="ad-h">{tx('Hapus aset', 'Delete item')}</h2>
              <p className="gh-muted">
                {tx(
                  'Menghapus aset juga menghapus fitur, file, kebijakan, dan pengaturan berbaginya. Peta atau aplikasi yang memakainya akan kehilangan layer ini. Tindakan ini tidak dapat dibatalkan.',
                  'Deleting the item also removes its features, file, policies and sharing. Maps or apps that use it lose this layer. This cannot be undone.'
                )}
              </p>
              <button className="gh-btn danger" onClick={() => void remove()}>
                <Trash2 size={15} strokeWidth={1.75} /> {tx('Hapus aset ini', 'Delete this item')}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

function GeneralForm({
  asset,
  onSave
}: {
  asset: PortalAsset
  onSave: (p: { title: string; description: string; tags: string[] }) => Promise<void>
}) {
  const [title, setTitle] = useState(asset.title)
  const [description, setDescription] = useState(asset.description)
  const [tags, setTags] = useState(asset.tags.join(', '))
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    setTitle(asset.title)
    setDescription(asset.description)
    setTags(asset.tags.join(', '))
  }, [asset.title, asset.description, asset.tags])

  const tagList = tags
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const dirty =
    title !== asset.title ||
    description !== asset.description ||
    tagList.join('\u0000') !== asset.tags.join('\u0000')

  return (
    <form
      className="ad-form"
      onSubmit={async (e) => {
        e.preventDefault()
        setSaving(true)
        await onSave({ title: title.trim(), description, tags: tagList })
        setSaving(false)
      }}
    >
      <h2 className="ad-h">{tx('Informasi umum', 'General information')}</h2>
      <label>
        <span>{tx('Judul', 'Title')}</span>
        <input
          className="input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          maxLength={200}
        />
      </label>
      <label>
        <span>{tx('Deskripsi', 'Description')}</span>
        <textarea
          className="input"
          rows={7}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <small>
          {tx(
            'Mendukung Markdown sederhana: **tebal**, *miring*, daftar, dan tautan.',
            'Supports basic Markdown: **bold**, *italic*, lists and links.'
          )}
        </small>
      </label>
      <label>
        <span>{tx('Tag', 'Tags')}</span>
        <input
          className="input"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder={tx('pisahkan dengan koma', 'comma separated')}
        />
      </label>
      <div className="ad-form-actions">
        <button
          type="button"
          className="gh-btn ghost"
          disabled={!dirty || saving}
          onClick={() => {
            setTitle(asset.title)
            setDescription(asset.description)
            setTags(asset.tags.join(', '))
          }}
        >
          {tx('Batal', 'Cancel')}
        </button>
        <button type="submit" className="gh-btn" disabled={!dirty || saving || !title.trim()}>
          {saving ? tx('Menyimpan…', 'Saving…') : tx('Simpan', 'Save')}
        </button>
      </div>
    </form>
  )
}
