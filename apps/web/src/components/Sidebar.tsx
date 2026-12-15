import { isCogLayer } from '../lib/cogUrl';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pencil, ChevronUp, ChevronDown, X, Table2, SlidersHorizontal, Filter as FilterIcon } from 'lucide-react';
import { LayerItem, GeoDataset } from '../types/map';
import { DATASET_CATALOG, assetToDataset } from '../services/datasets';
import { fetchAssets, isTable } from '../services/api';
import { useLanguage, tx } from '../i18n';
import { OgcImportPanel } from './OgcImportPanel';
import { LayerLegend, LayerSymbol } from './LayerLegend';
import { filterActive, layerFeatures } from '../lib/layerView';
import type { LayerTab } from './layer-panel/LayerPanel';
import { alertDialog } from './dialogs';
import { MOBILE_QUERY } from '../lib/breakpoints';

interface SidebarProps {
  layers: LayerItem[];
  onToggleLayerVisibility: (layerId: string) => void;
  onChangeLayerOpacity: (layerId: string, opacity: number) => void;
  onRemoveLayer: (layerId: string) => void;
  onMoveLayer: (layerId: string, direction: 'up' | 'down') => void;
  onZoomToLayer: (layerId: string) => void;
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string) => void;
  onOpenSettings: (layerId: string, tab: LayerTab) => void;
  onOpenTable: (layerId: string) => void;
  tableLayerId: string | null;
  onAddDataset: (dataset: GeoDataset) => void;
  onAddOgcLayer: (layer: LayerItem) => void;
  onImportGeoJson: (data: GeoJSON.FeatureCollection, name: string) => void;
  editingTargetLayerId: string | null;
  onToggleEditingTarget: (layer: LayerItem) => void;
}

function isEditable(layer: LayerItem): boolean {
  return (
    layer.itemType === 'vector' &&
    !layer.isLive &&
    !!layer.data &&
    Array.isArray(layer.data.features)
  );
}

export const Sidebar: React.FC<SidebarProps> = ({
  layers,
  onToggleLayerVisibility,
  onChangeLayerOpacity,
  onRemoveLayer,
  onMoveLayer,
  onZoomToLayer,
  selectedLayerId,
  onSelectLayer,
  onOpenSettings,
  onOpenTable,
  tableLayerId,
  onAddDataset,
  onAddOgcLayer,
  onImportGeoJson,
  editingTargetLayerId,
  onToggleEditingTarget
}) => {
  const [activeTab, setActiveTab] = useState<'layers' | 'catalog' | 'import' | 'query'>('layers');
  const [catalogFilter, setCatalogFilter] = useState('');
  const [catalogCategory, setCatalogCategory] = useState<string>('All');
  const [userDatasets, setUserDatasets] = useState<GeoDataset[]>([]);
  const [assetsVersion, setAssetsVersion] = useState(0);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches
  );
  const { t } = useLanguage();
  const navigate = useNavigate();

  // Load user-created assets (vector, OGC service, …) into the catalog.
  useEffect(() => {
    let active = true;
    fetchAssets()
      .then((assets) => {
        if (!active) return;
        // Tables (datasets without geometry) are not map layers.
        const datasets = assets
          .filter((a) => !isTable(a))
          .map((a) => assetToDataset(a))
          .filter((d): d is GeoDataset => d !== null);
        setUserDatasets(datasets);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [assetsVersion]);

  // Merge built-in samples + user datasets into a single catalog.
  const catalog = [...DATASET_CATALOG, ...userDatasets];

  // GeoJSON file upload handling
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];
    // 10 MB guard so a huge import cannot freeze the map
    if (file.size > 10 * 1024 * 1024) {
      void alertDialog({ title: t('sidebar.parseError', { msg: 'File > 10 MB' }), danger: true });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);
        if (parsed.type === 'FeatureCollection' || parsed.type === 'Feature') {
          const fc: GeoJSON.FeatureCollection =
            parsed.type === 'FeatureCollection'
              ? parsed
              : { type: 'FeatureCollection', features: [parsed] };
          if (!Array.isArray(fc.features) || fc.features.length === 0) {
            void alertDialog({ title: t('sidebar.invalidGeoJson'), danger: true });
            return;
          }
          const layerName = file.name.replace(/\.(geojson|json)$/i, '') || file.name;
          onImportGeoJson(fc, layerName);
          // Jump to layers tab so the new editable layer + edit target is visible
          // (works on both desktop sidebar and mobile bottom sheet).
          setActiveTab('layers');
          setIsCollapsed(false);
        } else {
          void alertDialog({ title: t('sidebar.invalidGeoJson'), danger: true });
        }
      } catch (err: any) {
        void alertDialog({ title: t('sidebar.parseError', { msg: err.message }), danger: true });
      }
    };
    reader.readAsText(file);
    e.target.value = ''; // Reset input
  };

  const filteredCatalog = catalog.filter((ds) => {
    const matchesFilter =
      ds.title.toLowerCase().includes(catalogFilter.toLowerCase()) ||
      ds.description.toLowerCase().includes(catalogFilter.toLowerCase()) ||
      ds.tags.some((t) => t.toLowerCase().includes(catalogFilter.toLowerCase()));
    const matchesCat = catalogCategory === 'All' || ds.category === catalogCategory;
    return matchesFilter && matchesCat;
  });

  return (
    <>
    {/* Floating layers toggle — visible on mobile when collapsed */}
    {isCollapsed && (
      <button
        className="map-sidebar-floating-toggle"
        onClick={() => setIsCollapsed(false)}
        title={t('sidebar.expand')}
        aria-label={t('sidebar.expand')}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
          <polyline points="2 17 12 22 22 17"></polyline>
          <polyline points="2 12 12 17 22 12"></polyline>
        </svg>
        <span className="map-sidebar-fab-badge">{layers.length}</span>
      </button>
    )}

    <aside className={`map-studio-sidebar ${isCollapsed ? 'collapsed' : ''}`}>
      {/* Sidebar Header & Tab Bar */}
      <div className="sidebar-header">
        <div className="sidebar-tabs">
          <button
            className={`tab-btn ${activeTab === 'layers' ? 'active' : ''}`}
            onClick={() => setActiveTab('layers')}
            title={t('sidebar.layersTabTitle')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
              <polyline points="2 17 12 22 22 17"></polyline>
              <polyline points="2 12 12 17 22 12"></polyline>
            </svg>
            <span>{t('sidebar.layersTab', { n: layers.length })}</span>
          </button>

          <button
            className={`tab-btn ${activeTab === 'catalog' ? 'active' : ''}`}
            onClick={() => setActiveTab('catalog')}
            title={t('sidebar.catalogTabTitle')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="7" height="7"></rect>
              <rect x="14" y="3" width="7" height="7"></rect>
              <rect x="14" y="14" width="7" height="7"></rect>
              <rect x="3" y="14" width="7" height="7"></rect>
            </svg>
            <span>{t('sidebar.catalogTab')}</span>
          </button>

          <button
            className={`tab-btn ${activeTab === 'import' ? 'active' : ''}`}
            onClick={() => setActiveTab('import')}
            title={t('sidebar.importTabTitle')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="17 8 12 3 7 8"></polyline>
              <line x1="12" y1="3" x2="12" y2="15"></line>
            </svg>
            <span>{t('sidebar.importTab')}</span>
          </button>
        </div>

        <button
          className="collapse-toggle-btn"
          onClick={() => setIsCollapsed(!isCollapsed)}
          title={isCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
        >
          {isCollapsed ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="5 12 19 12"></polyline>
              <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="19 12 5 12"></polyline>
              <polyline points="12 5 5 12 12 19"></polyline>
            </svg>
          )}
        </button>
      </div>

      {!isCollapsed && (
        <div className="sidebar-content">
          {/* TAB 1: LAYERS (TOC) */}
          {activeTab === 'layers' && (
            <div className="tab-pane layers-pane">
              <div className="pane-header">
                <h3>{t('sidebar.layersTitle')}</h3>
                <span className="pane-count">{t('sidebar.activeCount', { n: layers.length })}</span>
              </div>

              {layers.length === 0 ? (
                <div className="empty-state">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="1.5">
                    <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
                    <polyline points="2 17 12 22 22 17"></polyline>
                    <polyline points="2 12 12 17 22 12"></polyline>
                  </svg>
                  <p className="empty-title">{t('sidebar.emptyTitle')}</p>
                  <p className="empty-desc">{t('sidebar.emptyDesc')}</p>
                  <button className="primary-action-btn" onClick={() => setActiveTab('catalog')}>
                    {t('sidebar.exploreCatalog')}
                  </button>
                </div>
              ) : (
                <div className="layers-list">
                  {layers.map((layer, index) => {
                    const isCog = isCogLayer(layer);
                    const featureCount = layer.data?.features?.length || 0;
                    const filtered = filterActive(layer.filter);
                    const shownCount = filtered ? layerFeatures(layer).shown.length : featureCount;
                    const selected = selectedLayerId === layer.id;
                    return (
                      <div
                        key={layer.id}
                        className={`layer-card ${layer.visible ? '' : 'layer-hidden'} ${editingTargetLayerId === layer.id ? 'editing-target-card' : ''} ${selected ? 'layer-selected' : ''}`}
                        onClick={() => onSelectLayer(layer.id)}
                        aria-current={selected || undefined}
                      >
                        {/* Card Top Row */}
                        <div className="layer-card-top">
                          <button
                            className={`visibility-toggle ${layer.visible ? 'visible' : 'hidden'}`}
                            onClick={() => onToggleLayerVisibility(layer.id)}
                            title={layer.visible ? t('sidebar.hideLayer') : t('sidebar.showLayer')}
                          >
                            {layer.visible ? (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                                <circle cx="12" cy="12" r="3"></circle>
                              </svg>
                            ) : (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
                                <line x1="1" y1="1" x2="23" y2="23"></line>
                              </svg>
                            )}
                          </button>
                          <LayerSymbol layer={layer} />

                          <div className="layer-title-info" onDoubleClick={() => onZoomToLayer(layer.id)} title={tx('Klik untuk memilih, klik dua kali untuk zoom', 'Click to select, double-click to zoom')}>
                            <div className="layer-name">{layer.name}</div>
                            <div className="layer-meta">
                              <span className={`geom-badge badge-${layer.geometryType.toLowerCase()}`}>
                                {isCog ? 'RASTER' : layer.geometryType}
                              </span>
                              {!isCog && <span className="feat-count">{filtered ? tx('{a}/{b} fitur', '{a}/{b} features', { a: shownCount, b: featureCount }) : t('sidebar.featureCount', { n: featureCount })}</span>}
                              {filtered && (
                                <button className="layer-flag" title={tx('Filter aktif — klik untuk mengatur', 'Filter active — click to adjust')} onClick={(e) => { e.stopPropagation(); onOpenSettings(layer.id, 'filter'); }}>
                                  <FilterIcon size={11} strokeWidth={2} />
                                </button>
                              )}
                              {layer.isLive && <span className="live-pulse">LIVE</span>}
                            </div>
                          </div>

                          
                        </div>

                        {/* Opacity Control */}
                        <div className="layer-card-opacity">
                          <label>{t('sidebar.opacity', { n: Math.round(layer.opacity * 100) })}</label>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={layer.opacity}
                            onChange={(e) => onChangeLayerOpacity(layer.id, parseFloat(e.target.value))}
                          />
                        </div>

                        <LayerLegend layer={layer} compact />

                        {/* Layer Actions Toolbar */}
                        <div className="layer-card-actions">
                          <button
                            className="card-action-btn"
                            onClick={() => onZoomToLayer(layer.id)}
                            title={t('sidebar.actionZoomTitle')}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="11" cy="11" r="8"></circle>
                              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                              <line x1="11" y1="8" x2="11" y2="14"></line>
                              <line x1="8" y1="11" x2="14" y2="11"></line>
                            </svg>
                            <span>{t('sidebar.actionZoom')}</span>
                          </button>

                          <button
                            className="card-action-btn"
                            onClick={() => onOpenSettings(layer.id, 'style')}
                            title={tx('Properti layer: filter, style, pop-up, label, fields, ekspresi, sumber', 'Layer properties: filter, style, pop-up, labels, fields, expressions, source')}
                          >
                            <SlidersHorizontal size={13} strokeWidth={1.75} />
                            <span>{tx('Properti', 'Properties')}</span>
                          </button>

                          {layer.data && (
                            <button
                              className={`card-action-btn ${tableLayerId === layer.id ? 'editing-target-active' : ''}`}
                              onClick={() => onOpenTable(layer.id)}
                              title={tx('Buka tabel atribut layer ini', 'Open this layer\'s attribute table')}
                            >
                              <Table2 size={13} strokeWidth={1.75} />
                              <span>{tx('Tabel', 'Table')}</span>
                            </button>
                          )}

                          {isEditable(layer) && (
                            <button
                              className={`card-action-btn ${editingTargetLayerId === layer.id ? 'editing-target-active' : ''}`}
                              onClick={() => onToggleEditingTarget(layer)}
                              title={t('sidebar.drawTargetTitle', { name: layer.name })}
                            >
                              <Pencil size={14} strokeWidth={1.75} />
                              <span>{t('sidebar.drawTarget')}</span>
                            </button>
                          )}

                          <button
                            className="card-action-btn"
                            disabled={index === 0}
                            onClick={() => onMoveLayer(layer.id, 'up')}
                            title={t('sidebar.actionUpTitle')}
                          >
                            <ChevronUp size={14} strokeWidth={1.75} />
                          </button>

                          <button
                            className="card-action-btn"
                            disabled={index === layers.length - 1}
                            onClick={() => onMoveLayer(layer.id, 'down')}
                            title={t('sidebar.actionDownTitle')}
                          >
                            <ChevronDown size={14} strokeWidth={1.75} />
                          </button>

                          <button
                            className="card-action-btn delete-btn"
                            onClick={() => onRemoveLayer(layer.id)}
                            title={t('sidebar.actionDeleteTitle')}
                          >
                            <X size={14} strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: DATA CATALOG */}
          {activeTab === 'catalog' && (
            <div className="tab-pane catalog-pane">
              <div className="pane-header">
                <h3>{t('sidebar.catalogTitle')}</h3>
                <span className="pane-count">{t('sidebar.datasetCount', { n: DATASET_CATALOG.length })}</span>
              </div>

              {/* Search & Filter Bar */}
              <div className="catalog-filters">
                <input
                  type="text"
                  placeholder={t('sidebar.catalogSearch')}
                  value={catalogFilter}
                  onChange={(e) => setCatalogFilter(e.target.value)}
                  className="search-input"
                />
                <select
                  value={catalogCategory}
                  onChange={(e) => setCatalogCategory(e.target.value)}
                  className="category-select"
                >
                  <option value="All">{t('sidebar.catAll')}</option>
                  <option value="dataset saya">{t('sidebar.cat.mine')}</option>
                  <option value="dataset sample">{t('sidebar.cat.sample')}</option>
                </select>
              </div>

              {/* Datasets Grid */}
              <div className="catalog-list">
                {filteredCatalog.map((ds) => {
                  const isAdded = layers.some((l) => l.id === ds.id);
                  return (
                    <div key={ds.id} className={`catalog-card ${isAdded ? 'already-added' : ''}`}>
                      <div className="catalog-card-header">
                        <div className="catalog-badge-row">
                          <span className="cat-badge">{ds.category}</span>
                          <span className={`geom-badge badge-${ds.geometryType.toLowerCase()}`}>
                            {ds.itemType === 'raster' && ds.url ? 'RASTER' : ds.geometryType}
                          </span>
                          {ds.itemType === 'live' && <span className="live-pulse">LIVE</span>}
                        </div>
                        <h4 className="catalog-title">{ds.title}</h4>
                      </div>

                      <p className="catalog-desc">{ds.description}</p>

                      <div className="catalog-tags">
                        {ds.tags.map((t) => (
                          <span key={t} className="tag-pill">#{t}</span>
                        ))}
                      </div>

                      <div className="catalog-card-footer">
                        <span className="feat-info">{t('sidebar.featureInfo', { n: ds.featureCount })}</span>
                        <button
                          className={`add-dataset-btn ${isAdded ? 'added' : ''}`}
                          onClick={() => onAddDataset(ds)}
                        >
                          {isAdded ? t('sidebar.addedToMap') : t('sidebar.addLayer')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: INGEST & DRAW */}
          {activeTab === 'import' && (
            <div className="tab-pane ingest-pane">
              <div className="pane-header">
                <h3>{t('sidebar.importTitle')}</h3>
              </div>

              {/* GeoJSON File Upload Dropzone */}
              <div className="ingest-section">
                <h4>{t('sidebar.uploadGeoJson')}</h4>
                <p className="section-tip">{t('sidebar.uploadTip')}</p>
                <div className="upload-dropzone">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                    <polyline points="17 8 12 3 7 8"></polyline>
                    <line x1="12" y1="3" x2="12" y2="15"></line>
                  </svg>
                  <p className="upload-prompt">{t('sidebar.uploadPrompt')}</p>
                  <input type="file" accept=".geojson,.json" onChange={handleFileUpload} className="file-input" />
                </div>
                <button
                  type="button"
                  className="add-dataset-btn"
                  style={{ marginTop: 8 }}
                  title={tx('Shapefile (zip), GeoPackage, KML/KMZ, CSV, XLSX, DXF atau GeoJSON menjadi dataset baru, lalu ditambahkan ke peta', 'A Shapefile (zip), GeoPackage, KML/KMZ, CSV, XLSX, DXF or GeoJSON file as a new dataset, then added to the map')}
                  onClick={() => navigate('/workspace/asset/import-file?return=map-studio')}
                >
                  {tx('Impor dari berkas…', 'Import from file…')}
                </button>
              </div>

              {/* Interactive feature editing via the geo-editor toolbar */}
              <div className="ingest-section">
                <h4>{t('sidebar.drawTipTitle')}</h4>
                <p className="section-tip">{t('sidebar.drawTip')}</p>
              </div>

              {/* OGC Service Import (WFS / WMS / WMTS) */}
              <OgcImportPanel
                onAddLayer={onAddOgcLayer}
                onAssetSaved={() => setAssetsVersion((v) => v + 1)}
              />
            </div>
          )}
        </div>
      )}
    </aside>
    </>
  );
};
