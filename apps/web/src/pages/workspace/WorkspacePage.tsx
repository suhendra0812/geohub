import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronDown,
  Database,
  Eye,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  Globe2,
  LayoutGrid,
  LayoutTemplate,
  List,
  Map as MapIcon,
  MoreHorizontal,
  Plus,
  Share2,
  Star,
  Trash2,
  Upload,
  Inbox,
  UserRound,
  Users,
} from 'lucide-react';
import {
  createAsset,
  createFolder,
  deleteAsset,
  deleteFolder,
  fetchFolders,
  moveAssets,
  renameFolder,
  searchAssets,
  setFavorite,
  uploadAssetFile,
  type AssetQuery,
  type ContentFolder
} from '../../services/api';
import type { PortalAsset } from '../../types/portal';
import { can } from '../../types/portal';
import { useLanguage, tx } from '../../i18n';
import { useAuth } from '../../auth';
import { AssetSettingsDialog } from '../../components/AssetSettingsDialog';
import { AccessBadge, AssetTypeIcon, EmptyState, PageHeader, SearchInput, Tabs, formatBytes, timeAgo } from '../../components/ui';
import { DRAG_ITEMS_MIME, FolderSidebar, MoveDialog, type FolderKey } from '../../components/workspace/Folders';
import '../../styles/workspace.css';

type TabId = 'all' | 'mine' | 'shared' | 'favorites';
const TYPES = ['map', 'dataset', 'service', 'tile', 'file', 'app', 'form'] as const;

export function WorkspacePage() {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tab, setTabState] = useState<TabId>(() => (params.get('tab') as TabId) || (params.get('folder') ? 'mine' : 'all'));
  // My Content folder (ArcGIS-style): all my content, my root folder, or one folder.
  const folderKey: FolderKey = tab === 'mine' ? params.get('folder') || 'all' : 'all';
  const [folders, setFolders] = useState<ContentFolder[]>([]);
  const [rootCount, setRootCount] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveIds, setMoveIds] = useState<string[] | null>(null);
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('geohub_ws_view') as 'grid' | 'list') || 'grid');
  const [q, setQ] = useState('');
  const [type, setType] = useState<string>('');
  const [sort, setSort] = useState<AssetQuery['sort']>('modified');
  const [items, setItems] = useState<PortalAsset[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [manage, setManage] = useState<PortalAsset | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const setTab = (next: TabId) => {
    setTabState(next);
    setSelected(new Set());
    const p = new URLSearchParams(params);
    p.delete('folder');
    if (next === 'all') p.delete('tab');
    else p.set('tab', next);
    setParams(p, { replace: true });
  };
  const selectFolder = (k: FolderKey) => {
    setSelected(new Set());
    const p = new URLSearchParams(params);
    p.set('tab', 'mine');
    if (k === 'all') p.delete('folder');
    else p.set('folder', k);
    setParams(p);
  };

  const loadFolders = useCallback(async () => {
    try {
      const r = await fetchFolders();
      setFolders(r.folders);
      setRootCount(r.rootCount);
    } catch {
      setFolders([]);
    }
  }, []);
  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);
  const folderName = (id?: string | null) => (id ? folders.find((f) => f.id === id)?.title : undefined);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await searchAssets({
        q: q.trim() || undefined,
        type: (type || undefined) as AssetQuery['type'],
        sort,
        owner: tab === 'mine' ? 'me' : undefined,
        shared_with_me: tab === 'shared' || undefined,
        favorites: tab === 'favorites' || undefined,
        folder: tab === 'mine' && folderKey !== 'all' ? folderKey : undefined,
        limit: 100,
      });
      setItems(r.items);
      setTotal(r.total);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [q, type, sort, tab, folderKey]);

  useEffect(() => {
    const h = window.setTimeout(load, 200); // debounce typing
    return () => window.clearTimeout(h);
  }, [load]);

  // Deep link: /workspace?asset=<id> opens its settings.
  useEffect(() => {
    const id = params.get('asset');
    if (id && items.length) {
      const a = items.find((x) => x.id === id);
      if (a) setManage(a);
    }
  }, [params, items]);

  useEffect(() => localStorage.setItem('geohub_ws_view', view), [view]);

  const open = (a: PortalAsset) => {
    if (a.type === 'map') navigate('/apps/map-studio?asset=' + a.id);
    else if (a.type === 'app') navigate('/apps/view/' + a.id);
    else setManage(a);
  };

  const toggleFav = async (a: PortalAsset) => {
    setItems((list) => list.map((x) => (x.id === a.id ? { ...x, favorited: !x.favorited } : x)));
    try {
      await setFavorite(a.id, !a.favorited);
    } catch {
      void load();
    }
  };

  const remove = async (a: PortalAsset) => {
    if (!window.confirm(`${t('workspace.confirmDelete')}\n\n${a.title}`)) return;
    try {
      await deleteAsset(a.id);
      setItems((list) => list.filter((x) => x.id !== a.id));
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const uploadFile = async (f: File) => {
    setBusy(tx('Mengunggah {f}…', 'Uploading {f}…', { f: f.name }));
    try {
      const a = await createAsset({ title: f.name, type: 'file', access: 'private', folder: tab === 'mine' && folderKey !== 'all' && folderKey !== 'root' ? folderKey : undefined });
      await uploadAssetFile(a.id, f, (p) => setBusy(tx('Mengunggah {f}… {p}%', 'Uploading {f}… {p}%', { f: f.name, p })));
      await Promise.all([load(), loadFolders()]);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const canCreate = can(user, 'content:create');
  const mine = (a: PortalAsset) => a.ownerId === user?.id;
  const selectable = tab === 'mine' && canCreate;
  const toggleSel = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allSelected = items.length > 0 && items.every((a) => selected.has(a.id));

  const doMove = async (folder: string | null, ids: string[]) => {
    const r = await moveAssets(ids, folder);
    setSelected(new Set());
    const where = folder ? folderName(folder) ?? '' : user?.username ?? '';
    setBusy(
      r.skipped.length
        ? tx('{n} item dipindahkan ke “{f}”; {s} dilewati (bukan milik Anda).', '{n} items moved to “{f}”; {s} skipped (not yours).', { n: r.moved.length, f: where, s: r.skipped.length })
        : tx('{n} item dipindahkan ke “{f}”.', '{n} items moved to “{f}”.', { n: r.moved.length, f: where })
    );
    window.setTimeout(() => setBusy(null), 3500);
    await Promise.all([load(), loadFolders()]);
  };
  const onDropItems = (folder: string | null, ids: string[]) => void doMove(folder, ids).catch((e) => alert((e as Error).message));
  const onCreateFolder = async (title: string) => {
    try {
      const f = await createFolder(title);
      await loadFolders();
      return f;
    } catch (e) {
      alert((e as Error).message);
      return undefined;
    }
  };
  const onRenameFolder = async (f: ContentFolder, title: string) => {
    try {
      await renameFolder(f.id, title);
      await loadFolders();
    } catch (e) {
      alert((e as Error).message);
    }
  };
  const onDeleteFolder = async (f: ContentFolder) => {
    if (!window.confirm(tx('Hapus folder “{f}”? {n} item di dalamnya dipindahkan ke folder utama, tidak dihapus.', 'Delete folder “{f}”? Its {n} items move to your root folder; nothing is deleted.', { f: f.title, n: f.itemCount }))) return;
    try {
      await deleteFolder(f.id);
      if (folderKey === f.id) selectFolder('all');
      await Promise.all([load(), loadFolders()]);
    } catch (e) {
      alert((e as Error).message);
    }
  };
  // Drag one item (or the whole selection when the item is part of it) onto a folder.
  const dragProps = (a: PortalAsset) =>
    canCreate && mine(a)
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            const ids = selected.has(a.id) ? [...selected] : [a.id];
            e.dataTransfer.setData(DRAG_ITEMS_MIME, JSON.stringify(ids));
            e.dataTransfer.effectAllowed = 'move';
          }
        }
      : {};
  const currentFolderTitle = folderKey === 'all' ? null : folderKey === 'root' ? user?.username ?? '' : folderName(folderKey) ?? '…';

  return (
    <div className="page">
      <PageHeader
        title={t('nav.workspace')}
        subtitle={tx('Semua peta, dataset, layanan, dan file yang dapat Anda akses.', 'All maps, datasets, services and files you can access.')}
        actions={
          canCreate && (
            <div className="menu-anchor">
              <button className="gh-btn" onClick={() => setCreateOpen((v) => !v)}>
                <Plus size={16} strokeWidth={1.75} /> {tx('Buat', 'Create')} <ChevronDown size={14} strokeWidth={1.75} />
              </button>
              {createOpen && (
                <div className="menu" onMouseLeave={() => setCreateOpen(false)}>
                  <button onClick={() => navigate('/apps/map-studio')}>
                    <MapIcon size={16} strokeWidth={1.75} /> {tx('Peta baru', 'New map')}
                  </button>
                  <button onClick={() => navigate('/workspace/asset/add-vector')}>
                    <Database size={16} strokeWidth={1.75} /> {tx('Dataset vektor', 'Vector dataset')}
                  </button>
                  <button onClick={() => navigate('/workspace/asset/add-ogc')}>
                    <Globe2 size={16} strokeWidth={1.75} /> {tx('Layanan OGC (WMS/WFS/WMTS)', 'OGC service (WMS/WFS/WMTS)')}
                  </button>
                  <button onClick={() => navigate('/apps/app-builder')}>
                    <LayoutTemplate size={16} strokeWidth={1.75} /> {tx('Aplikasi (App Builder)', 'App (App Builder)')}
                  </button>
                  <button
                    onClick={() => {
                      setCreateOpen(false);
                      fileInput.current?.click();
                    }}
                  >
                    <Upload size={16} strokeWidth={1.75} /> {tx('Unggah file', 'Upload file')}
                  </button>
                </div>
              )}
              <input ref={fileInput} type="file" hidden onChange={(e) => e.target.files?.[0] && void uploadFile(e.target.files[0])} />
            </div>
          )
        }
      />

      {busy && <div className="gh-alert">{busy}</div>}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'all', label: tx('Semua', 'All'), icon: FolderOpen },
          { id: 'mine', label: t('workspace.tab.myAssets'), icon: UserRound },
          { id: 'shared', label: t('workspace.tab.shared'), icon: Users },
          { id: 'favorites', label: t('workspace.tab.favorites'), icon: Star },
        ]}
      />

      <div className={tab === 'mine' ? 'ws-layout' : undefined}>
      {tab === 'mine' && (
        <FolderSidebar
          username={user?.username ?? ''}
          folders={folders}
          rootCount={rootCount}
          current={folderKey}
          canCreate={canCreate}
          onSelect={selectFolder}
          onCreate={async (t) => void (await onCreateFolder(t))}
          onRename={onRenameFolder}
          onDelete={(f) => void onDeleteFolder(f)}
          onDropItems={onDropItems}
        />
      )}
      <div className="ws-main">
      {tab === 'mine' && (
        <div className="ws-crumb">
          <button className="ws-crumb-link" onClick={() => selectFolder('all')} disabled={folderKey === 'all'}>
            {tx('Konten saya', 'My content')}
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
        <SearchInput value={q} onChange={setQ} placeholder={tx('Cari judul, tag, atau deskripsi…', 'Search title, tag or description…')} />
        <select className="select" value={type} onChange={(e) => setType(e.target.value)} aria-label={tx('Tipe', 'Type')}>
          <option value="">{tx('Semua tipe', 'All types')}</option>
          {TYPES.map((x) => (
            <option key={x} value={x}>
              {t('typeLabel.' + x)}
            </option>
          ))}
        </select>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as AssetQuery['sort'])} aria-label={tx('Urutkan', 'Sort')}>
          <option value="modified">{tx('Terakhir diubah', 'Last modified')}</option>
          <option value="created">{tx('Terbaru dibuat', 'Newest')}</option>
          <option value="title">{tx('Judul A–Z', 'Title A–Z')}</option>
          <option value="views">{tx('Paling banyak dilihat', 'Most viewed')}</option>
        </select>
        <span className="toolbar-count">{loading ? tx('Memuat…', 'Loading…') : tx('{n} aset', '{n} items', { n: total })}</span>
        <div className="seg">
          <button className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} aria-label="Grid">
            <LayoutGrid size={15} strokeWidth={1.75} />
          </button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} aria-label={tx('Daftar', 'List')}>
            <List size={15} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {selectable && items.length > 0 && (
        <div className={`ws-selbar ${selected.size ? 'on' : ''}`}>
          <label className="ws-check">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={() => setSelected(allSelected ? new Set() : new Set(items.filter(mine).map((a) => a.id)))}
              aria-label={tx('Pilih semua', 'Select all')}
            />
            {selected.size ? tx('{n} dipilih', '{n} selected', { n: selected.size }) : tx('Pilih semua', 'Select all')}
          </label>
          {selected.size > 0 && (
            <>
              <button className="gh-btn small" onClick={() => setMoveIds([...selected])}>
                <FolderInput size={14} strokeWidth={1.75} /> {tx('Pindahkan ke folder…', 'Move to folder…')}
              </button>
              <button className="gh-btn ghost small" onClick={() => setSelected(new Set())}>
                {tx('Batal pilih', 'Clear selection')}
              </button>
            </>
          )}
          {!selected.size && <span className="gh-muted small">{tx('Centang item atau seret ke folder di samping.', 'Check items or drag them onto a folder.')}</span>}
        </div>
      )}

      {!loading && items.length === 0 ? (
        <EmptyState icon={Inbox} title={q || type ? tx('Tidak ada aset yang cocok', 'No matching items') : tx('Belum ada aset di sini', 'No items here yet')}>
          {(q || type) && (
            <button className="gh-btn ghost" onClick={() => (setQ(''), setType(''))}>
              {tx('Hapus filter', 'Clear filters')}
            </button>
          )}
        </EmptyState>
      ) : view === 'grid' ? (
        <div className="asset-grid">
          {items.map((a) => (
            <article
              key={a.id}
              className={`asset-tile ${selected.has(a.id) ? 'selected' : ''}`}
              onClick={() => open(a)}
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && open(a)}
              {...dragProps(a)}
            >
              <div className="asset-tile-top">
                {selectable && mine(a) && (
                  <input
                    type="checkbox"
                    className="ws-tile-check"
                    checked={selected.has(a.id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSel(a.id)}
                    aria-label={tx('Pilih {t}', 'Select {t}', { t: a.title })}
                  />
                )}
                <span className="ui-icon-box">
                  <AssetTypeIcon type={a.type} />
                </span>
                <span className="asset-tile-type">{t('typeLabel.' + a.type)}</span>
                <button
                  className={`ui-icon-btn sm fav ${a.favorited ? 'on' : ''}`}
                  title={tx('Favorit', 'Favorite')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void toggleFav(a);
                  }}
                >
                  <Star size={15} strokeWidth={1.75} />
                </button>
              </div>
              <div className="asset-tile-title">{a.title}</div>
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
                {a.shared && <Share2 size={13} strokeWidth={1.75} className="meta-dim" aria-label={tx('Dibagikan', 'Shared')} />}
                <span className="meta-dim">{a.owner}</span>
                <span className="meta-dim push">{timeAgo(a.modified, lang)}</span>
              </div>
              <div className="asset-tile-actions" onClick={(e) => e.stopPropagation()}>
                <button className="gh-btn ghost small" onClick={() => setManage(a)}>
                  <MoreHorizontal size={14} strokeWidth={1.75} /> {tx('Kelola', 'Manage')}
                </button>
                {canCreate && mine(a) && (
                  <button className="ui-icon-btn sm" title={tx('Pindahkan ke folder', 'Move to folder')} onClick={() => setMoveIds([a.id])}>
                    <FolderInput size={15} strokeWidth={1.75} />
                  </button>
                )}
                {a.ownerId === user?.id && (
                  <button className="ui-icon-btn sm" title={t('workspace.delete')} onClick={() => void remove(a)}>
                    <Trash2 size={15} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="table-card">
          <table className="gh-table">
            <thead>
              <tr>
                {selectable && <th className="ws-col-check" />}
                <th>{tx('Judul', 'Title')}</th>
                <th>{tx('Tipe', 'Type')}</th>
                <th>{tx('Akses', 'Access')}</th>
                <th>{tx('Pemilik', 'Owner')}</th>
                <th>{tx('Diubah', 'Modified')}</th>
                <th className="num">{tx('Dilihat', 'Views')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id} className={`clickable ${selected.has(a.id) ? 'selected' : ''}`} onClick={() => open(a)} {...dragProps(a)}>
                  {selectable && (
                    <td className="ws-col-check" onClick={(e) => e.stopPropagation()}>
                      {mine(a) && <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggleSel(a.id)} aria-label={tx('Pilih {t}', 'Select {t}', { t: a.title })} />}
                    </td>
                  )}
                  <td>
                    <div className="cell-title">
                      <AssetTypeIcon type={a.type} size={16} />
                      <span>{a.title}</span>
                      {a.favorited && <Star size={13} strokeWidth={1.75} className="meta-dim" />}
                      {mine(a) && folderKey === 'all' && folderName(a.folderId) && (
                        <span className="ws-in-folder">
                          <FolderIcon size={12} strokeWidth={1.75} /> {folderName(a.folderId)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="meta-dim">{t('typeLabel.' + a.type)}</td>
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
                    <button className="ui-icon-btn sm" title={tx('Kelola', 'Manage')} onClick={() => setManage(a)}>
                      <MoreHorizontal size={15} strokeWidth={1.75} />
                    </button>
                    {canCreate && mine(a) && (
                      <button className="ui-icon-btn sm" title={tx('Pindahkan ke folder', 'Move to folder')} onClick={() => setMoveIds([a.id])}>
                        <FolderInput size={15} strokeWidth={1.75} />
                      </button>
                    )}
                    {a.ownerId === user?.id && (
                      <button className="ui-icon-btn sm" title={t('workspace.delete')} onClick={() => void remove(a)}>
                        <Trash2 size={15} strokeWidth={1.75} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      </div>
      </div>

      {moveIds && (
        <MoveDialog
          count={moveIds.length}
          username={user?.username ?? ''}
          folders={folders}
          currentFolder={(() => {
            const fs = new Set(items.filter((a) => moveIds.includes(a.id)).map((a) => a.folderId ?? null));
            return fs.size === 1 ? [...fs][0] : undefined;
          })()}
          onMove={(f) => doMove(f, moveIds)}
          onCreate={onCreateFolder}
          onClose={() => setMoveIds(null)}
        />
      )}

      {manage && (
        <AssetSettingsDialog
          asset={manage}
          onClose={() => {
            setManage(null);
            if (params.get('asset')) setParams({}, { replace: true });
          }}
          onChanged={() => void Promise.all([load(), loadFolders()])}
        />
      )}
    </div>
  );
}
