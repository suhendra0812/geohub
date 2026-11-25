import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchAssets, fetchMe, deleteAsset } from "../../services/api";
import { AssetSettingsDialog } from "../../components/AssetSettingsDialog";
import { PortalAsset, UserProfile } from '../../types/portal';
import { useLanguage } from '../../i18n';

const TYPE_OPTIONS = ['Semua', 'map', 'dataset', 'service', 'tile', 'file', 'app', 'form'];
const ACCESS_OPTIONS = ['Semua', 'private', 'org', 'public'];
const typeIcon: Record<string, string> = { map: "🗺️", dataset: "📊", service: "🌐", tile: "🔲", file: "📄", app: "⚡", form: "📝" };

type TabId = 'my-assets' | 'shared' | 'favorites';

export function WorkspacePage() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<TabId>('my-assets');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('Semua');
  const [filterAccess, setFilterAccess] = useState('Semua');
  const [sortBy, setSortBy] = useState<'modified' | 'created' | 'title' | 'views'>('modified');
  const [assets, setAssets] = useState<PortalAsset[]>([]);
  const [me, setMe] = useState<UserProfile | null>(null);
  const [manageAsset, setManageAsset] = useState<PortalAsset | null>(null);

  useEffect(() => {
    loadAssets();
    fetchMe().then(setMe).catch(() => setMe(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navigate = useNavigate();

  const loadAssets = () => {
    fetchAssets().then(setAssets).catch(() => {});
  };

  const handleOpenAsset = (asset: PortalAsset) => {
    if (asset.type === 'map') {
      navigate('/apps/map-studio?asset=' + asset.id);
    }
  };

  const handleDeleteAsset = async (asset: PortalAsset) => {
    if (!window.confirm(t('workspace.confirmDelete') + '\n\n' + asset.title)) return;
    try {
      await deleteAsset(asset.id);
      setAssets((prev) => prev.filter((a) => a.id !== asset.id));
    } catch {}
  };

  const filteredAssets = assets.filter(a => {
    const matchSearch = a.title.toLowerCase().includes(search.toLowerCase()) ||
      a.description.toLowerCase().includes(search.toLowerCase()) ||
      a.tags.some(t => t.toLowerCase().includes(search.toLowerCase()));
    const matchType = filterType === 'Semua' || a.type === filterType;
    const matchAccess = filterAccess === 'Semua' || a.access === filterAccess;
    const matchTab = activeTab === 'my-assets'
      ? a.ownerId === me?.id
      : activeTab === "shared"
      ? a.ownerId !== me?.id
      : a.favorited;
    return matchSearch && matchType && matchAccess && matchTab;
  }).sort((a, b) => {
    if (sortBy === 'title') return a.title.localeCompare(b.title);
    if (sortBy === 'views') return b.viewCount - a.viewCount;
    if (sortBy === 'created') return new Date(b.created).getTime() - new Date(a.created).getTime();
    return new Date(b.modified).getTime() - new Date(a.modified).getTime();
  });

  const tabs: { id: TabId; label: string; icon: string }[] = [
    { id: 'my-assets', label: t('workspace.tab.myAssets'), icon: '📦' },
    { id: 'shared', label: t('workspace.tab.shared'), icon: '🔗' },
    { id: 'favorites', label: t('workspace.tab.favorites'), icon: '★' },
  ];

  return (
    <div className="page-workspace">
      {manageAsset && (
        <AssetSettingsDialog
          asset={manageAsset}
          onClose={() => setManageAsset(null)}
          onChanged={loadAssets}
        />
      )}
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('title.workspace')}</h1>
          <p className="page-subtitle">{t('workspace.subtitle')}</p>
        </div>
        <div className="page-header-actions">
          <button className="btn-secondary" onClick={() => navigate('/workspace/asset/add-ogc')}>🌐 {t('workspace.createOgc')}</button>
          <button className="btn-secondary">⬆ {t('workspace.upload')}</button>
          <button className="btn-primary" onClick={() => navigate('/workspace/asset/add-vector')}>＋ {t('workspace.create')}</button>
        </div>
      </div>

      {/* Tabs */}
      <div className="ws-tabs">
        {tabs.map(t => (
          <button
            key={t.id}
            className={`ws-tab ${activeTab === t.id ? 'ws-tab--active' : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            <span>{t.icon}</span> {t.label}
          </button>
        ))}
      </div>

      {/* Toolbar */}
      <div className="ws-toolbar">
        <div className="ws-search-wrap">
          <svg className="ws-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            className="ws-search"
            placeholder={t('workspace.searchPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        <div className="ws-filters">
          <select className="ws-select" value={filterType} onChange={e => setFilterType(e.target.value)}>
            {TYPE_OPTIONS.map(opt => <option key={opt} value={opt}>{opt === 'Semua' ? t('workspace.allTypes') : t('typeLabel.' + opt)}</option>)}
          </select>
          <select className="ws-select" value={filterAccess} onChange={e => setFilterAccess(e.target.value)}>
            {ACCESS_OPTIONS.map(acc => <option key={acc} value={acc}>{acc === 'Semua' ? t('workspace.allAccess') : t('access.' + acc)}</option>)}
          </select>
          <select
            className="ws-select"
            value={sortBy}
            onChange={e => setSortBy(e.target.value as 'modified' | 'created' | 'title' | 'views')}
          >
            <option value="modified">{t('workspace.sortModified')}</option>
            <option value="created">{t('workspace.sortCreated')}</option>
            <option value="title">{t('workspace.sortTitle')}</option>
            <option value="views">{t('workspace.sortViews')}</option>
          </select>
          <div className="ws-view-toggle">
            <button className={`ws-view-btn ${viewMode === 'grid' ? 'ws-view-btn--active' : ''}`} onClick={() => setViewMode('grid')} title="Grid">⊞</button>
            <button className={`ws-view-btn ${viewMode === 'list' ? 'ws-view-btn--active' : ''}`} onClick={() => setViewMode('list')} title="List">≡</button>
          </div>
        </div>
      </div>

      {/* Results Count */}
      <p className="ws-count">{t('workspace.count', { n: filteredAssets.length })}</p>

      {/* Asset Grid / List */}
      {viewMode === 'grid' ? (
        <div className="ws-asset-grid">
          {filteredAssets.map(asset => (
            <AssetCard key={asset.id} asset={asset} onOpen={handleOpenAsset} onDelete={handleDeleteAsset} onManage={setManageAsset} />
          ))}
        </div>
      ) : (
        <div className="ws-asset-list">
          {filteredAssets.map(asset => (
            <AssetListRow key={asset.id} asset={asset} onOpen={handleOpenAsset} onDelete={handleDeleteAsset} onManage={setManageAsset} />
          ))}
        </div>
      )}

      {filteredAssets.length === 0 && (
        <div className="ws-empty">
          <div className="ws-empty-icon">🔍</div>
          <p>{t('workspace.empty')}</p>
          <button className="btn-secondary" onClick={() => { setSearch(''); setFilterType('Semua'); setFilterAccess('Semua'); }}>
            {t('workspace.reset')}
          </button>
        </div>
      )}
    </div>
  );
}

function AssetCard({ asset, onOpen, onDelete, onManage }: { asset: PortalAsset; onOpen: (a: PortalAsset) => void; onDelete: (a: PortalAsset) => void; onManage: (a: PortalAsset) => void }) {
  const { t } = useLanguage();
  return (
    <div className="asset-card">
      <div className="asset-card-thumb">
        <span className="asset-card-type-icon">{typeIcon[asset.type]}</span>
        <div className="asset-card-badges">
          <span className={`asset-badge access--${asset.access}`}>{t('access.' + asset.access)}</span>
          {asset.favorited && <span className="asset-badge-fav">★</span>}
        </div>
      </div>
      <div className="asset-card-body">
        <span className="asset-type-label">{t('typeLabel.' + asset.type)}</span>
        <h3 className="asset-card-title">{asset.title}</h3>
        <p className="asset-card-desc">{asset.description}</p>
        <div className="asset-card-tags">
          {asset.tags.slice(0, 3).map(tag => <span key={tag} className="asset-tag">#{tag}</span>)}
        </div>
      </div>
      <div className="asset-card-footer">
        <span className="asset-views">👁 {asset.viewCount.toLocaleString()}</span>
        <span className="asset-modified">
          {new Date(asset.modified).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
        </span>
        <div className="asset-card-actions">
          {asset.type === 'map' && (
            <button className="asset-action-btn" title={t('workspace.open')} onClick={() => onOpen(asset)}>▶</button>
          )}
          <button className="asset-action-btn" title="Berbagi, akses &amp; file" onClick={() => onManage(asset)}>🔐</button>
          <button className="asset-action-btn" title={t('workspace.delete')} onClick={() => onDelete(asset)}>🗑</button>
        </div>
      </div>
    </div>
  );
}

function AssetListRow({ asset, onOpen, onDelete, onManage }: { asset: PortalAsset; onOpen: (a: PortalAsset) => void; onDelete: (a: PortalAsset) => void; onManage: (a: PortalAsset) => void }) {
  const { t } = useLanguage();
  return (
    <div className="asset-list-row">
      <div className="asset-list-icon">{typeIcon[asset.type]}</div>
      <div className="asset-list-main">
        <h3 className="asset-list-title">{asset.title}</h3>
        <div className="asset-list-meta">
          <span className={`asset-badge asset-badge--sm access--${asset.access}`}>{t('access.' + asset.access)}</span>
          <span className="asset-type-label">{t('typeLabel.' + asset.type)}</span>
          {asset.tags.slice(0, 2).map(tag => <span key={tag} className="asset-tag">#{tag}</span>)}
        </div>
      </div>
      <div className="asset-list-stats">
        <span>👁 {asset.viewCount.toLocaleString()}</span>
        <span>{new Date(asset.modified).toLocaleDateString('id-ID')}</span>
      </div>
      <div className="asset-list-actions">
        {asset.type === 'map' && (
          <button className="asset-action-btn" title={t('workspace.open')} onClick={() => onOpen(asset)}>▶</button>
        )}
        <button className="asset-action-btn" title="Berbagi, akses &amp; file" onClick={() => onManage(asset)}>🔐</button>
        <button className="asset-action-btn" title={t('workspace.delete')} onClick={() => onDelete(asset)}>🗑</button>
      </div>
    </div>
  );
}
