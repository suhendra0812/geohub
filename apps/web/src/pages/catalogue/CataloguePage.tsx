import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  Eye,
  FileUp,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  List,
  Plus,
  Share2,
  SquareCheck,
  Star,
  Table2,
  Upload,
  Inbox,
  UserRound,
  Users
} from 'lucide-react'
import {
  createFolder,
  deleteAsset,
  deleteFolder,
  fetchFolders,
  moveAssets,
  renameFolder,
  searchAssets,
  setFavorite,
  type AssetQuery,
  type ContentFolder
} from '../../services/api'
import type { PortalAsset } from '../../types/portal'
import { can } from '../../types/portal'
import { useLanguage, tx } from '../../i18n'
import { useAuth } from '../../auth'
import {
  AccessBadge,
  AssetTypeIcon,
  EmptyState,
  PageHeader,
  Pager,
  SearchInput,
  Tabs,
  formatBytes,
  timeAgo,
  assetFacet,
  typeColor,
  usePaging
} from '../../components/ui'
import {
  DRAG_ITEMS_MIME,
  FolderSidebar,
  MoveDialog,
  type FolderKey
} from '../../components/catalogue/Folders'
import { AssetDrawer } from '../../components/catalogue/AssetDrawer'
import { assetRoute } from '../../lib/assetRoute'
import { ItemMenu } from '../../components/catalogue/ItemMenu'
import '../../styles/catalogue.css'
import { confirmDialog, errorDialog } from '../../components/dialogs'

type TabId = 'all' | 'mine' | 'shared' | 'favorites'
const TYPES = [
  'map',
  'dataset',
  'service',
  'tile',
  'file',
  'app',
  'form',
  'datasource',
  'raster',
  'field'
] as const

export function CataloguePage() {
  const { t, lang } = useLanguage()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [tab, setTabState] = useState<TabId>(
    () => (params.get('tab') as TabId) || (params.get('folder') ? 'mine' : 'all')
  )
  // My Content folder (ArcGIS-style): all my content, my root folder, or one folder.
  const folderKey: FolderKey = tab === 'mine' ? params.get('folder') || 'all' : 'all'
  const [folders, setFolders] = useState<ContentFolder[]>([])
  const [rootCount, setRootCount] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [moveIds, setMoveIds] = useState<string[] | null>(null)
  const [view, setView] = useState<'grid' | 'list'>(
    () => (localStorage.getItem('geohub_ws_view') as 'grid' | 'list') || 'grid'
  )
  const [q, setQ] = useState('')
  // In the URL, so the home page can link to one type.
  const type = TYPES.find((x) => x === params.get('type')) ?? ''
  const [sort, setSort] = useState<AssetQuery['sort']>('modified')
  const [items, setItems] = useState<PortalAsset[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const details = (a: PortalAsset) => navigate('/catalogue/item/' + a.id)
  const [createOpen, setCreateOpen] = useState(false)
  /** Check boxes to move several items at once; off until asked for. */
  const [selecting, setSelecting] = useState(false)
  const [addingFolder, setAddingFolder] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const active = items.find((a) => a.id === activeId)
  const [busy, setBusy] = useState<string | null>(null)
  /** The folder being viewed, offered as the default on the new-asset pages. */
  const currentFolder =
    tab === 'mine' && folderKey !== 'all' && folderKey !== 'root' ? folderKey : null
  const go = (path: string, inFolder = true) => {
    setCreateOpen(false)
    navigate(
      inFolder && currentFolder
        ? `${path}${path.includes('?') ? '&' : '?'}folder=${encodeURIComponent(currentFolder)}`
        : path
    )
  }

  const setTab = (next: TabId) => {
    setAddingFolder(false)
    setSelecting(false)
    setTabState(next)
    setSelected(new Set())
    const p = new URLSearchParams(params)
    p.delete('folder')
    if (next === 'all') p.delete('tab')
    else p.set('tab', next)
    setParams(p, { replace: true })
  }
  const newFolder = () => {
    setCreateOpen(false)
    if (tab !== 'mine') setTab('mine')
    setAddingFolder(true)
  }
  const setType = (next: string) => {
    const p = new URLSearchParams(params)
    if (next) p.set('type', next)
    else p.delete('type')
    setParams(p, { replace: true })
  }
  const selectFolder = (k: FolderKey) => {
    setSelected(new Set())
    const p = new URLSearchParams(params)
    p.set('tab', 'mine')
    if (k === 'all') p.delete('folder')
    else p.set('folder', k)
    setParams(p)
  }

  const loadFolders = useCallback(async () => {
    try {
      const r = await fetchFolders()
      setFolders(r.folders)
      setRootCount(r.rootCount)
    } catch {
      setFolders([])
    }
  }, [])
  useEffect(() => {
    void loadFolders()
  }, [loadFolders])
  const folderName = (id?: string | null) =>
    id ? folders.find((f) => f.id === id)?.title : undefined

  const paging = usePaging([q, type, sort, tab, folderKey].join('\n'))
  const { page, size, onPage } = paging
  const run = useRef(0)
  const load = useCallback(async () => {
    const id = ++run.current
    setLoading(true)
    try {
      const r = await searchAssets({
        q: q.trim() || undefined,
        facet: (type || undefined) as AssetQuery['facet'],
        sort,
        owner: tab === 'mine' ? 'me' : undefined,
        shared_with_me: tab === 'shared' || undefined,
        favorites: tab === 'favorites' || undefined,
        folder: tab === 'mine' && folderKey !== 'all' ? folderKey : undefined,
        limit: size,
        offset: page * size
      })
      if (id !== run.current) return // a newer request is on its way
      // The last items of the last page were moved or deleted.
      if (!r.items.length && r.total) return onPage(Math.ceil(r.total / size) - 1)
      setItems(r.items)
      setTotal(r.total)
    } catch {
      if (id === run.current) setItems([])
    } finally {
      if (id === run.current) setLoading(false)
    }
  }, [q, type, sort, tab, folderKey, page, size, onPage])

  useEffect(() => {
    const h = window.setTimeout(load, q ? 200 : 0) // debounce typing
    return () => window.clearTimeout(h)
  }, [load, q])

  // Deep link: /catalogue?asset=<id> → the asset details page.
  useEffect(() => {
    const id = params.get('asset')
    if (id) navigate('/catalogue/item/' + id, { replace: true })
  }, [params, navigate])

  useEffect(() => localStorage.setItem('geohub_ws_view', view), [view])

  const open = (a: PortalAsset) => navigate(assetRoute(a))
  const typeName = (x: string) => t('typeLabel.' + x)
  const scopes: { id: TabId; label: string; icon: typeof Star }[] = [
    { id: 'all', label: tx('Semua aset', 'All assets'), icon: FolderOpen },
    { id: 'mine', label: t('catalogue.tab.myAssets'), icon: UserRound },
    { id: 'shared', label: t('catalogue.tab.shared'), icon: Users },
    { id: 'favorites', label: t('catalogue.tab.favorites'), icon: Star }
  ]

  const toggleFav = async (a: PortalAsset) => {
    setItems((list) => list.map((x) => (x.id === a.id ? { ...x, favorited: !x.favorited } : x)))
    try {
      await setFavorite(a.id, !a.favorited)
    } catch {
      void load()
    }
  }

  const remove = async (a: PortalAsset) => {
    const ok = await confirmDialog({
      title: tx('Hapus “{t}”?', 'Delete “{t}”?', { t: a.title }),
      message: t('catalogue.confirmDelete'),
      confirmLabel: tx('Hapus', 'Delete'),
      danger: true
    })
    if (!ok) return
    try {
      await deleteAsset(a.id)
      await load()
    } catch (e) {
      void errorDialog(e)
    }
  }

  // Package view: a table related to a dataset on this page is folded under it.
  // With a search or type filter there is no grouping; tables show a hint instead.
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const grouping = !q && !type
  const titleById = new Map(items.map((a) => [a.id, a.title]))
  const childrenOf = new Map<string, PortalAsset[]>()
  for (const a of items) {
    for (const pid of a.relatedParents ?? []) {
      if (titleById.has(pid)) childrenOf.set(pid, [...(childrenOf.get(pid) ?? []), a])
    }
  }
  const folded = (a: PortalAsset) =>
    grouping && (a.relatedParents ?? []).some((pid) => titleById.has(pid))
  const display: { a: PortalAsset; parent: string | null }[] = []
  for (const a of items) {
    if (folded(a)) continue
    display.push({ a, parent: null })
    if (grouping && expanded.has(a.id))
      for (const c of childrenOf.get(a.id) ?? []) display.push({ a: c, parent: a.id })
  }
  const toggleExpanded = (id: string) =>
    setExpanded((cur) => {
      const n = new Set(cur)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const relatedBits = (a: PortalAsset, parent: string | null) => {
    const kids = grouping && !parent ? (childrenOf.get(a.id) ?? []) : []
    const hintParent = !grouping
      ? (a.relatedParents ?? []).map((pid) => titleById.get(pid)).find(Boolean)
      : undefined
    return (
      <>
        {(parent || (!hintParent && (a.relatedParents ?? []).length > 0)) && (
          <span className="ws-related-chip">{tx('Tabel terkait', 'Related table')}</span>
        )}
        {hintParent && (
          <span className="ws-related-hint">
            {tx('Terkait dengan', 'Related to')} {hintParent}
          </span>
        )}
        {kids.length > 0 && (
          <button
            className="ws-related-toggle"
            onClick={(e) => {
              e.stopPropagation()
              toggleExpanded(a.id)
            }}
            aria-expanded={expanded.has(a.id)}
          >
            {expanded.has(a.id) ? (
              <ChevronDown size={13} strokeWidth={1.75} />
            ) : (
              <ChevronRight size={13} strokeWidth={1.75} />
            )}
            {tx('Tabel terkait', 'Related tables')} ({kids.length})
          </button>
        )}
      </>
    )
  }

  const canCreate = can(user, 'content:create')
  const mine = (a: PortalAsset) => a.ownerId === user?.id
  const selectable = tab === 'mine' && canCreate
  const picking = selectable && selecting
  const stopPicking = () => {
    setSelecting(false)
    setSelected(new Set())
  }
  /** While picking, a click on an item checks it; otherwise it shows its summary. */
  const pick = (a: PortalAsset) => (picking && mine(a) ? toggleSel(a.id) : setActiveId(a.id))
  const toggleSel = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const allSelected = items.length > 0 && items.every((a) => selected.has(a.id))

  const doMove = async (folder: string | null, ids: string[]) => {
    const r = await moveAssets(ids, folder)
    stopPicking()
    const where = folder ? (folderName(folder) ?? '') : tx('Tanpa folder', 'No folder')
    setBusy(
      r.skipped.length
        ? tx(
            '{n} aset dipindahkan ke “{f}”; {s} dilewati (bukan milik Anda).',
            '{n} assets moved to “{f}”; {s} skipped (not yours).',
            { n: r.moved.length, f: where, s: r.skipped.length }
          )
        : tx('{n} aset dipindahkan ke “{f}”.', '{n} assets moved to “{f}”.', {
            n: r.moved.length,
            f: where
          })
    )
    window.setTimeout(() => setBusy(null), 3500)
    await Promise.all([load(), loadFolders()])
  }
  const onDropItems = (folder: string | null, ids: string[]) =>
    void doMove(folder, ids).catch((e) => void errorDialog(e))
  const onCreateFolder = async (title: string) => {
    try {
      const f = await createFolder(title)
      await loadFolders()
      return f
    } catch (e) {
      void errorDialog(e)
      return undefined
    }
  }
  const onRenameFolder = async (f: ContentFolder, title: string) => {
    try {
      await renameFolder(f.id, title)
      await loadFolders()
    } catch (e) {
      void errorDialog(e)
    }
  }
  const onDeleteFolder = async (f: ContentFolder) => {
    const ok = await confirmDialog({
      title: tx('Hapus folder “{f}”?', 'Delete folder “{f}”?', { f: f.title }),
      message: tx(
        '{n} aset di dalamnya dikeluarkan dari folder, tidak dihapus.',
        'Its {n} assets are taken out of the folder; nothing is deleted.',
        { n: f.itemCount }
      ),
      confirmLabel: tx('Hapus folder', 'Delete folder'),
      danger: true
    })
    if (!ok) return
    try {
      await deleteFolder(f.id)
      if (folderKey === f.id) selectFolder('all')
      await Promise.all([load(), loadFolders()])
    } catch (e) {
      void errorDialog(e)
    }
  }
  // Drag one item (or the whole selection when the item is part of it) onto a folder.
  const dragProps = (a: PortalAsset) =>
    canCreate && mine(a)
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            const ids = selected.has(a.id) ? [...selected] : [a.id]
            e.dataTransfer.setData(DRAG_ITEMS_MIME, JSON.stringify(ids))
            e.dataTransfer.effectAllowed = 'move'
          }
        }
      : {}
  const currentFolderTitle =
    folderKey === 'all'
      ? null
      : folderKey === 'root'
        ? (user?.username ?? '')
        : (folderName(folderKey) ?? '…')

  return (
    <div className="page ws-page">
      <PageHeader
        title={t('nav.catalogue')}
        subtitle={tx(
          'Semua peta, dataset, layanan, dan file yang dapat Anda akses.',
          'All maps, datasets, services and files you can access.'
        )}
        actions={
          canCreate && (
            <>
              <div className="menu-anchor">
                <button
                  className="gh-btn large"
                  aria-expanded={createOpen}
                  onClick={() => setCreateOpen((v) => !v)}
                >
                  <Plus size={16} strokeWidth={1.75} /> {tx('Buat Baru', 'Create')}{' '}
                  <ChevronDown size={14} strokeWidth={1.75} />
                </button>
                {createOpen && (
                  <div className="menu ws-create" onMouseLeave={() => setCreateOpen(false)}>
                    <button onClick={newFolder}>
                      <FolderPlus size={16} strokeWidth={1.75} /> {tx('Folder baru', 'New folder')}
                    </button>
                    <div className="menu-label">{tx('Peta & aplikasi', 'Maps & apps')}</div>
                    <button onClick={() => go('/apps/map-studio', false)}>
                      <AssetTypeIcon type="map" size={16} />{' '}
                      {tx('Peta baru (Map Studio)', 'New map (Map Studio)')}
                    </button>
                    <button onClick={() => go('/apps/app-builder', false)}>
                      <AssetTypeIcon type="app" size={16} />{' '}
                      {tx('Aplikasi (App Builder)', 'App (App Builder)')}
                    </button>
                    <div className="menu-label">{tx('Dataset baru', 'New dataset')}</div>
                    <button onClick={() => go('/catalogue/asset/add-vector')}>
                      <AssetTypeIcon type="dataset" size={16} />{' '}
                      {tx('Dataset vektor', 'Vector dataset')}
                    </button>
                    <button
                      onClick={() => go('/catalogue/asset/add-table')}
                      title={tx(
                        'Data tanpa geometri, misalnya catatan inspeksi',
                        'Data without geometry, e.g. inspection records'
                      )}
                    >
                      <Table2
                        size={16}
                        strokeWidth={1.75}
                        style={{ color: typeColor('dataset') }}
                      />{' '}
                      {tx('Tabel', 'Table')}
                    </button>
                    <div className="menu-label">{tx('Impor file', 'Import file')}</div>
                    <button
                      onClick={() => go('/catalogue/asset/import-file')}
                      title={tx(
                        'Shapefile (zip), GeoPackage, KML/KMZ, CSV, XLSX, DXF atau GeoJSON menjadi dataset baru',
                        'A Shapefile (zip), GeoPackage, KML/KMZ, CSV, XLSX, DXF or GeoJSON file as a new dataset'
                      )}
                    >
                      <FileUp
                        size={16}
                        strokeWidth={1.75}
                        style={{ color: typeColor('dataset') }}
                      />{' '}
                      {tx('Impor dari file', 'Import from file')}
                    </button>
                    <div className="menu-label">Raster</div>
                    <button
                      onClick={() => go('/catalogue/asset/add-raster')}
                      title={tx(
                        'GeoTIFF (orthophoto, DEM) menjadi layer raster',
                        'A GeoTIFF (orthophoto, DEM) as a raster layer'
                      )}
                    >
                      <AssetTypeIcon type="raster" size={16} />{' '}
                      {tx('Raster (GeoTIFF)', 'Raster (GeoTIFF)')}
                    </button>
                    {can(user, 'content:publish') && (
                      <>
                        <div className="menu-label">Database</div>
                        <button
                          onClick={() => go('/catalogue/asset/add-datasource?group=database')}
                          title={tx(
                            'PostgreSQL, MySQL, SQL Server; hanya-baca, tanpa menyalin data',
                            'PostgreSQL, MySQL, SQL Server; read-only, no data copied'
                          )}
                        >
                          <AssetTypeIcon type="datasource" size={16} />{' '}
                          {tx('Koneksi database', 'Database connection')}
                        </button>
                      </>
                    )}
                    <div className="menu-label">{tx('Layanan eksternal', 'External services')}</div>
                    {can(user, 'content:publish') && (
                      <button
                        onClick={() => go('/catalogue/asset/add-datasource?kind=arcgis')}
                        title={tx('Hanya-baca, tanpa menyalin data', 'Read-only, no data copied')}
                      >
                        <AssetTypeIcon type="service" size={16} />{' '}
                        {tx('Layanan ArcGIS REST', 'ArcGIS REST service')}
                      </button>
                    )}
                    <button
                      onClick={() => go('/catalogue/asset/add-ogc')}
                      title={tx('WMS dan WFS; hanya-baca', 'WMS and WFS; read-only')}
                    >
                      <AssetTypeIcon type="service" size={16} /> {tx('Layanan OGC', 'OGC service')}
                    </button>
                    {can(user, 'content:publish') && (
                      <button
                        onClick={() => go('/catalogue/asset/add-datasource?kind=rest')}
                        title={tx(
                          'REST/JSON; hanya-baca, tanpa menyalin data',
                          'REST/JSON; read-only, no data copied'
                        )}
                      >
                        <AssetTypeIcon type="service" size={16} />{' '}
                        {tx('Layanan API', 'API service')}
                      </button>
                    )}
                    <div className="menu-label">{tx('Layanan tile', 'Tile service')}</div>
                    <button
                      onClick={() => go('/catalogue/asset/add-ogc?service=wmts')}
                      title={tx(
                        'Tile dari server WMTS; hanya-baca',
                        'Tiles from a WMTS server; read-only'
                      )}
                    >
                      <AssetTypeIcon type="tile" size={16} /> {tx('Layanan WMTS', 'WMTS service')}
                    </button>
                    <button
                      onClick={() => go('/catalogue/asset/add-tile?kind=xyz')}
                      title={tx(
                        'Tile raster dari URL {z}/{x}/{y}',
                        'Raster tiles from a {z}/{x}/{y} URL'
                      )}
                    >
                      <AssetTypeIcon type="tile" size={16} /> XYZ Tiles
                    </button>
                    <button
                      onClick={() => go('/catalogue/asset/add-tile?kind=tms')}
                      title={tx(
                        'Tile raster dengan sumbu Y dari bawah',
                        'Raster tiles with a bottom-origin Y axis'
                      )}
                    >
                      <AssetTypeIcon type="tile" size={16} /> TMS
                    </button>
                    <div className="menu-label">{tx('Unggah file', 'Upload file')}</div>
                    <button onClick={() => go('/catalogue/asset/add-file')}>
                      <Upload size={16} strokeWidth={1.75} style={{ color: typeColor('file') }} />{' '}
                      {tx('Unggah file', 'Upload file')}
                    </button>
                  </div>
                )}
              </div>
            </>
          )
        }
      />

      {busy && <div className="gh-alert">{busy}</div>}

      <Tabs value={tab} onChange={setTab} items={scopes} />

      <div
        className={`ws-layout ${tab === 'mine' ? 'has-folders' : ''} ${active ? 'has-drawer' : ''}`}
      >
        <div className="ws-side">
          <nav className="ws-nav" aria-label={tx('Aset', 'Assets')}>
            <div className="ws-nav-head">{tx('Aset', 'Assets')}</div>
            {scopes.map(({ id, label, icon: I }) => (
              <button
                key={id}
                className={tab === id ? 'active' : ''}
                aria-current={tab === id || undefined}
                onClick={() => setTab(id)}
              >
                <I size={16} strokeWidth={1.75} /> {label}
              </button>
            ))}
          </nav>
          {tab === 'mine' && (
            <FolderSidebar
              folders={folders}
              rootCount={rootCount}
              current={folderKey}
              canCreate={canCreate}
              adding={addingFolder}
              onAdding={setAddingFolder}
              onSelect={selectFolder}
              onCreate={async (t) => void (await onCreateFolder(t))}
              onRename={onRenameFolder}
              onDelete={(f) => void onDeleteFolder(f)}
              onDropItems={onDropItems}
            />
          )}
          <nav className="ws-nav" aria-label={tx('Jenis aset', 'Asset type')}>
            <div className="ws-nav-head">{tx('Jenis aset', 'Asset type')}</div>
            {TYPES.map((x) => (
              <button
                key={x}
                className={type === x ? 'active' : ''}
                aria-pressed={type === x}
                onClick={() => setType(type === x ? '' : x)}
              >
                <AssetTypeIcon type={x} size={16} /> {typeName(x)}
              </button>
            ))}
          </nav>
        </div>
        <div className="ws-main">
          {tab === 'mine' && (
            <div className="ws-crumb">
              <button
                className="ws-crumb-link"
                onClick={() => selectFolder('all')}
                disabled={folderKey === 'all'}
              >
                {tx('Aset saya', 'My assets')}
              </button>
              {currentFolderTitle !== null && (
                <>
                  <span className="ws-crumb-sep">/</span>
                  <strong>{currentFolderTitle}</strong>
                </>
              )}
            </div>
          )}
          <div className="toolbar">
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder={tx(
                'Cari judul, tag, atau deskripsi…',
                'Search title, tag or description…'
              )}
            />
            <select
              className="select ws-type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              aria-label={tx('Jenis', 'Type')}
            >
              <option value="">{tx('Semua jenis', 'All types')}</option>
              {TYPES.map((x) => (
                <option key={x} value={x}>
                  {typeName(x)}
                </option>
              ))}
            </select>
            <select
              className="select"
              value={sort}
              onChange={(e) => setSort(e.target.value as AssetQuery['sort'])}
              aria-label={tx('Urutkan', 'Sort')}
            >
              <option value="modified">{tx('Terakhir diubah', 'Last modified')}</option>
              <option value="created">{tx('Terbaru dibuat', 'Newest')}</option>
              <option value="title">{tx('Judul A–Z', 'Title A–Z')}</option>
              <option value="views">{tx('Paling banyak dilihat', 'Most viewed')}</option>
            </select>
            <span className="toolbar-count">
              {loading ? tx('Memuat…', 'Loading…') : tx('{n} aset', '{n} assets', { n: total })}
            </span>
            <div className="seg">
              <button
                className={view === 'grid' ? 'active' : ''}
                onClick={() => setView('grid')}
                aria-label="Grid"
              >
                <LayoutGrid size={15} strokeWidth={1.75} />
              </button>
              <button
                className={view === 'list' ? 'active' : ''}
                onClick={() => setView('list')}
                aria-label={tx('Daftar', 'List')}
              >
                <List size={15} strokeWidth={1.75} />
              </button>
            </div>
            {selectable && items.length > 0 && !picking && (
              <button
                className="gh-btn ghost"
                onClick={() => setSelecting(true)}
                title={tx(
                  'Pilih beberapa aset untuk dipindahkan ke folder',
                  'Select several assets to move them to a folder'
                )}
              >
                <SquareCheck size={16} strokeWidth={1.75} /> {tx('Pilih', 'Select')}
              </button>
            )}
          </div>

          {picking && items.length > 0 && (
            <div className={`ws-selbar ${selected.size ? 'on' : ''}`}>
              <label className="ws-check">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() =>
                    setSelected((cur) => {
                      const n = new Set(cur)
                      for (const a of items.filter(mine))
                        if (allSelected) n.delete(a.id)
                        else n.add(a.id)
                      return n
                    })
                  }
                  aria-label={tx('Pilih semua di halaman ini', 'Select all on this page')}
                />
                {selected.size
                  ? tx('{n} dipilih', '{n} selected', { n: selected.size })
                  : tx('Pilih semua di halaman ini', 'Select all on this page')}
              </label>
              {selected.size > 0 && (
                <button className="gh-btn small" onClick={() => setMoveIds([...selected])}>
                  <FolderInput size={14} strokeWidth={1.75} />{' '}
                  {tx('Pindahkan ke folder…', 'Move to folder…')}
                </button>
              )}
              <button className="gh-btn ghost small push" onClick={stopPicking}>
                {tx('Selesai', 'Done')}
              </button>
            </div>
          )}

          {!loading && items.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title={
                q || type
                  ? tx('Tidak ada aset yang cocok', 'No matching assets')
                  : tx('Belum ada aset di sini', 'No assets here yet')
              }
            >
              {(q || type) && (
                <button className="gh-btn ghost" onClick={() => (setQ(''), setType(''))}>
                  {tx('Hapus filter', 'Clear filters')}
                </button>
              )}
            </EmptyState>
          ) : view === 'grid' ? (
            <div className="asset-grid">
              {display.map(({ a, parent }) => (
                <article
                  key={`${parent ?? ''}${a.id}`}
                  className={`asset-tile ${selected.has(a.id) || a.id === activeId ? 'selected' : ''} ${parent ? 'ws-related' : ''}`}
                  onClick={() => pick(a)}
                  onDoubleClick={() => !picking && open(a)}
                  tabIndex={0}
                  onKeyDown={(e) =>
                    e.key === 'Enter' && e.target === e.currentTarget && setActiveId(a.id)
                  }
                  {...dragProps(a)}
                >
                  <div className="asset-tile-top">
                    {picking && mine(a) && (
                      <input
                        type="checkbox"
                        className="ws-tile-check"
                        checked={selected.has(a.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSel(a.id)}
                        aria-label={tx('Pilih {t}', 'Select {t}', { t: a.title })}
                      />
                    )}
                    <AssetTypeIcon box type={assetFacet(a)} />
                    <span className="asset-tile-type">{t('typeLabel.' + assetFacet(a))}</span>
                    <button
                      className={`ui-icon-btn sm fav ${a.favorited ? 'on' : ''}`}
                      title={tx('Favorit', 'Favorite')}
                      onClick={(e) => {
                        e.stopPropagation()
                        void toggleFav(a)
                      }}
                    >
                      <Star size={15} strokeWidth={1.75} />
                    </button>
                  </div>
                  <div className="asset-tile-title">{a.title}</div>
                  {relatedBits(a, parent)}
                  {mine(a) && folderKey === 'all' && folderName(a.folderId) && (
                    <div className="ws-in-folder">
                      <FolderIcon size={12} strokeWidth={1.75} /> {folderName(a.folderId)}
                    </div>
                  )}
                  {a.description && <div className="asset-tile-desc">{a.description}</div>}
                  {a.tags.length > 0 && (
                    <div className="tag-row">
                      {a.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="asset-tile-meta">
                    <AccessBadge access={a.access} label={t('access.' + a.access)} />
                    {a.shared && (
                      <Share2
                        size={13}
                        strokeWidth={1.75}
                        className="meta-dim"
                        aria-label={tx('Dibagikan', 'Shared')}
                      />
                    )}
                    <span className="meta-dim">{a.owner}</span>
                    <span className="meta-dim push">{timeAgo(a.modified, lang)}</span>
                  </div>
                  <div className="asset-tile-actions" onClick={(e) => e.stopPropagation()}>
                    <ItemMenu
                      variant="button"
                      onDetails={() => details(a)}
                      onMove={canCreate && mine(a) ? () => setMoveIds([a.id]) : undefined}
                      onDelete={mine(a) ? () => void remove(a) : undefined}
                    />
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="table-card">
              <table className="gh-table">
                <thead>
                  <tr>
                    {picking && <th className="ws-col-check" />}
                    <th>{tx('Judul', 'Title')}</th>
                    <th>{tx('Jenis', 'Type')}</th>
                    <th>{tx('Akses', 'Access')}</th>
                    <th>{tx('Pemilik', 'Owner')}</th>
                    <th>{tx('Diubah', 'Modified')}</th>
                    <th className="num">{tx('Dilihat', 'Views')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {display.map(({ a, parent }) => (
                    <tr
                      key={`${parent ?? ''}${a.id}`}
                      className={`clickable ${selected.has(a.id) || a.id === activeId ? 'selected' : ''} ${parent ? 'ws-related' : ''}`}
                      onClick={() => pick(a)}
                      onDoubleClick={() => !picking && open(a)}
                      {...dragProps(a)}
                    >
                      {picking && (
                        <td className="ws-col-check" onClick={(e) => e.stopPropagation()}>
                          {mine(a) && (
                            <input
                              type="checkbox"
                              checked={selected.has(a.id)}
                              onChange={() => toggleSel(a.id)}
                              aria-label={tx('Pilih {t}', 'Select {t}', { t: a.title })}
                            />
                          )}
                        </td>
                      )}
                      <td>
                        <div className="cell-title">
                          <AssetTypeIcon box type={assetFacet(a)} size={16} />
                          <button className="ws-title" aria-pressed={a.id === activeId}>
                            {a.title}
                          </button>
                          {a.favorited && (
                            <Star size={13} strokeWidth={1.75} className="meta-dim" />
                          )}
                          {relatedBits(a, parent)}
                          {mine(a) && folderKey === 'all' && folderName(a.folderId) && (
                            <span className="ws-in-folder">
                              <FolderIcon size={12} strokeWidth={1.75} /> {folderName(a.folderId)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className="ui-badge">{t('typeLabel.' + assetFacet(a))}</span>
                      </td>
                      <td>
                        <AccessBadge access={a.access} label={t('access.' + a.access)} />
                      </td>
                      <td className="meta-dim">{a.owner}</td>
                      <td className="meta-dim">{timeAgo(a.modified, lang)}</td>
                      <td className="num meta-dim">
                        <Eye size={13} strokeWidth={1.75} /> {a.viewCount}
                        {a.sizeBytes ? ` · ${formatBytes(a.sizeBytes)}` : ''}
                      </td>
                      <td onClick={(e) => e.stopPropagation()} className="row-actions">
                        <ItemMenu
                          variant="icon"
                          onDetails={() => details(a)}
                          onMove={canCreate && mine(a) ? () => setMoveIds([a.id]) : undefined}
                          onDelete={mine(a) ? () => void remove(a) : undefined}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager {...paging} total={total} />
        </div>
        {active && (
          <AssetDrawer
            asset={active}
            onOpen={() => open(active)}
            onDetails={() => details(active)}
            onShare={
              active.permission === 'manage' || mine(active)
                ? () => navigate(`/catalogue/item/${active.id}?tab=settings&section=sharing`)
                : undefined
            }
            onClose={() => setActiveId(null)}
          />
        )}
      </div>

      {moveIds && (
        <MoveDialog
          count={moveIds.length}
          folders={folders}
          currentFolder={(() => {
            // Items picked on another page: their folder is not known here.
            if (!moveIds.every((id) => items.some((a) => a.id === id))) return undefined
            const fs = new Set(
              items.filter((a) => moveIds.includes(a.id)).map((a) => a.folderId ?? null)
            )
            return fs.size === 1 ? [...fs][0] : undefined
          })()}
          onMove={(f) => doMove(f, moveIds)}
          onCreate={onCreateFolder}
          onClose={() => setMoveIds(null)}
        />
      )}
    </div>
  )
}
