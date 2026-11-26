import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronDown,
  Database,
  Eye,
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
import { createAsset, deleteAsset, searchAssets, setFavorite, uploadAssetFile, type AssetQuery } from '../../services/api';
import type { PortalAsset } from '../../types/portal';
import { can } from '../../types/portal';
import { useLanguage } from '../../i18n';
import { useAuth } from '../../auth';
import { AssetSettingsDialog } from '../../components/AssetSettingsDialog';
import { AccessBadge, AssetTypeIcon, EmptyState, PageHeader, SearchInput, Tabs, formatBytes, timeAgo } from '../../components/ui';

type TabId = 'all' | 'mine' | 'shared' | 'favorites';
const TYPES = ['map', 'dataset', 'service', 'tile', 'file', 'app', 'form'] as const;

export function WorkspacePage() {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<TabId>('all');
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
        limit: 100,
      });
      setItems(r.items);
      setTotal(r.total);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [q, type, sort, tab]);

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
    setBusy(`Mengunggah ${f.name}…`);
    try {
      const a = await createAsset({ title: f.name, type: 'file', access: 'private' });
      await uploadAssetFile(a.id, f, (p) => setBusy(`Mengunggah ${f.name}… ${p}%`));
      await load();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const canCreate = can(user, 'content:create');

  return (
    <div className="page">
      <PageHeader
        title={t('nav.workspace')}
        subtitle="Semua peta, dataset, layanan, dan file yang dapat Anda akses."
        actions={
          canCreate && (
            <div className="menu-anchor">
              <button className="gh-btn" onClick={() => setCreateOpen((v) => !v)}>
                <Plus size={16} strokeWidth={1.75} /> Buat <ChevronDown size={14} strokeWidth={1.75} />
              </button>
              {createOpen && (
                <div className="menu" onMouseLeave={() => setCreateOpen(false)}>
                  <button onClick={() => navigate('/apps/map-studio')}>
                    <MapIcon size={16} strokeWidth={1.75} /> Peta baru
                  </button>
                  <button onClick={() => navigate('/workspace/asset/add-vector')}>
                    <Database size={16} strokeWidth={1.75} /> Dataset vektor
                  </button>
                  <button onClick={() => navigate('/workspace/asset/add-ogc')}>
                    <Globe2 size={16} strokeWidth={1.75} /> Layanan OGC (WMS/WFS/WMTS)
                  </button>
                  <button onClick={() => navigate('/apps/app-builder')}>
                    <LayoutTemplate size={16} strokeWidth={1.75} /> Aplikasi (App Builder)
                  </button>
                  <button
                    onClick={() => {
                      setCreateOpen(false);
                      fileInput.current?.click();
                    }}
                  >
                    <Upload size={16} strokeWidth={1.75} /> Unggah file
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
          { id: 'all', label: 'Semua', icon: FolderOpen },
          { id: 'mine', label: t('workspace.tab.myAssets'), icon: UserRound },
          { id: 'shared', label: t('workspace.tab.shared'), icon: Users },
          { id: 'favorites', label: t('workspace.tab.favorites'), icon: Star },
        ]}
      />

      <div className="toolbar">
        <SearchInput value={q} onChange={setQ} placeholder="Cari judul, tag, atau deskripsi…" />
        <select className="select" value={type} onChange={(e) => setType(e.target.value)} aria-label="Tipe">
          <option value="">Semua tipe</option>
          {TYPES.map((x) => (
            <option key={x} value={x}>
              {t('typeLabel.' + x)}
            </option>
          ))}
        </select>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as AssetQuery['sort'])} aria-label="Urutkan">
          <option value="modified">Terakhir diubah</option>
          <option value="created">Terbaru dibuat</option>
          <option value="title">Judul A–Z</option>
          <option value="views">Paling banyak dilihat</option>
        </select>
        <span className="toolbar-count">{loading ? 'Memuat…' : `${total} aset`}</span>
        <div className="seg">
          <button className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} aria-label="Grid">
            <LayoutGrid size={15} strokeWidth={1.75} />
          </button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} aria-label="Daftar">
            <List size={15} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {!loading && items.length === 0 ? (
        <EmptyState icon={Inbox} title={q || type ? 'Tidak ada aset yang cocok' : 'Belum ada aset di sini'}>
          {(q || type) && (
            <button className="gh-btn ghost" onClick={() => (setQ(''), setType(''))}>
              Hapus filter
            </button>
          )}
        </EmptyState>
      ) : view === 'grid' ? (
        <div className="asset-grid">
          {items.map((a) => (
            <article key={a.id} className="asset-tile" onClick={() => open(a)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && open(a)}>
              <div className="asset-tile-top">
                <span className="ui-icon-box">
                  <AssetTypeIcon type={a.type} />
                </span>
                <span className="asset-tile-type">{t('typeLabel.' + a.type)}</span>
                <button
                  className={`ui-icon-btn sm fav ${a.favorited ? 'on' : ''}`}
                  title="Favorit"
                  onClick={(e) => {
                    e.stopPropagation();
                    void toggleFav(a);
                  }}
                >
                  <Star size={15} strokeWidth={1.75} />
                </button>
              </div>
              <div className="asset-tile-title">{a.title}</div>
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
                {a.shared && <Share2 size={13} strokeWidth={1.75} className="meta-dim" aria-label="Dibagikan" />}
                <span className="meta-dim">{a.owner}</span>
                <span className="meta-dim push">{timeAgo(a.modified, lang)}</span>
              </div>
              <div className="asset-tile-actions" onClick={(e) => e.stopPropagation()}>
                <button className="gh-btn ghost small" onClick={() => setManage(a)}>
                  <MoreHorizontal size={14} strokeWidth={1.75} /> Kelola
                </button>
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
                <th>Judul</th>
                <th>Tipe</th>
                <th>Akses</th>
                <th>Pemilik</th>
                <th>Diubah</th>
                <th className="num">Dilihat</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id} className="clickable" onClick={() => open(a)}>
                  <td>
                    <div className="cell-title">
                      <AssetTypeIcon type={a.type} size={16} />
                      <span>{a.title}</span>
                      {a.favorited && <Star size={13} strokeWidth={1.75} className="meta-dim" />}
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
                    <button className="ui-icon-btn sm" title="Kelola" onClick={() => setManage(a)}>
                      <MoreHorizontal size={15} strokeWidth={1.75} />
                    </button>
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

      {manage && (
        <AssetSettingsDialog
          asset={manage}
          onClose={() => {
            setManage(null);
            if (params.get('asset')) setParams({}, { replace: true });
          }}
          onChanged={load}
        />
      )}
    </div>
  );
}
