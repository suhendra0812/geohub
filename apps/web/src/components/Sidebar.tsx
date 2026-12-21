import React, { useState, useEffect } from 'react'
import {
  Layers,
  Pencil,
  ChevronUp,
  ChevronDown,
  X,
  Table2,
  SlidersHorizontal,
  Filter as FilterIcon
} from 'lucide-react'
import { LayerItem, GeoDataset } from '../types/map'
import { assetToDataset } from '../services/datasets'
import { searchAssets, isTable, type AssetQuery } from '../services/api'
import { useLanguage, tx } from '../i18n'
import { LayerLegend, LayerSymbol } from './LayerLegend'
import { filterActive, layerFeatures } from '../lib/layerView'
import type { LayerTab } from './layer-panel/LayerPanel'

interface SidebarProps {
  layers: LayerItem[]
  onToggleLayerVisibility: (layerId: string) => void
  onChangeLayerOpacity: (layerId: string, opacity: number) => void
  onRemoveLayer: (layerId: string) => void
  onMoveLayer: (layerId: string, direction: 'up' | 'down') => void
  onZoomToLayer: (layerId: string) => void
  selectedLayerId: string | null
  onSelectLayer: (layerId: string) => void
  onOpenSettings: (layerId: string, tab: LayerTab) => void
  onOpenTable: (layerId: string) => void
  tableLayerId: string | null
  onAddDataset: (dataset: GeoDataset) => void
  editingTargetLayerId: string | null
  onToggleEditingTarget: (layer: LayerItem) => void
  /** Whether the panel is open (a bottom sheet on mobile, the side panel on desktop). */
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** What a catalogue entry is, by the asset type it came from. */
type CatalogKind = 'dataset' | 'raster' | 'service' | 'tile'
const CATALOG_KINDS: CatalogKind[] = ['dataset', 'raster', 'service', 'tile']

function catalogKindOf(ds: GeoDataset): CatalogKind {
  if (ds.serviceType === 'WMS' || ds.serviceType === 'WFS') return 'service'
  if (ds.serviceType === 'WMTS' || ds.serviceType === 'XYZ' || ds.serviceType === 'TMS')
    return 'tile'
  if (ds.itemType === 'raster') return 'raster'
  return 'dataset'
}

function catalogKindLabel(k: CatalogKind): string {
  switch (k) {
    case 'dataset':
      return tx('Dataset', 'Dataset')
    case 'raster':
      return 'Raster'
    case 'service':
      return tx('Layanan Eksternal', 'External Service')
    case 'tile':
      return 'Tile Service'
  }
}

/** Only layers with features have an attribute table: not rasters or tile services. */
function supportsTable(layer: LayerItem): boolean {
  return layer.itemType !== 'raster' && !!layer.data
}

function isEditable(layer: LayerItem): boolean {
  return (
    layer.itemType === 'vector' &&
    !layer.isLive &&
    !!layer.data &&
    Array.isArray(layer.data.features)
  )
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
  editingTargetLayerId,
  onToggleEditingTarget,
  open,
  onOpenChange
}) => {
  const [activeTab, setActiveTab] = useState<'layers' | 'catalog'>('layers')
  const [catalogFilter, setCatalogFilter] = useState('')
  const [catalogKind, setCatalogKind] = useState<CatalogKind | 'all'>('all')
  // Pick the scope first (all, my assets or shared with me), then the type, then search; sorting applies throughout.
  const [catalogScope, setCatalogScope] = useState<'all' | 'mine' | 'shared'>('all')
  const [catalogSort, setCatalogSort] = useState<NonNullable<AssetQuery['sort']>>('modified')
  const [catalog, setCatalog] = useState<GeoDataset[]>([])
  const [catalogLoading, setCatalogLoading] = useState(true)
  const isCollapsed = !open
  const { t } = useLanguage()

  // The catalogue is the list of assets the user can see that a map can draw:
  // vector datasets, hosted rasters, external services and tile services.
  // It is read again each time the tab opens, so a new asset shows up.
  useEffect(() => {
    if (activeTab !== 'catalog') return
    let active = true
    setCatalogLoading(true)
    searchAssets({
      owner: catalogScope === 'mine' ? 'me' : undefined,
      shared_with_me: catalogScope === 'shared' || undefined,
      sort: catalogSort,
      limit: 200
    })
      .then(({ items: assets }) => {
        if (!active) return
        // Tables (datasets without geometry) are not map layers.
        setCatalog(
          assets
            .filter((a) => !isTable(a))
            .map((a) => assetToDataset(a))
            .filter((d): d is GeoDataset => d !== null)
        )
      })
      .catch(() => {})
      .finally(() => active && setCatalogLoading(false))
    return () => {
      active = false
    }
  }, [activeTab, catalogScope, catalogSort])

  const filteredCatalog = catalog.filter((ds) => {
    const matchesFilter =
      ds.title.toLowerCase().includes(catalogFilter.toLowerCase()) ||
      ds.description.toLowerCase().includes(catalogFilter.toLowerCase()) ||
      ds.tags.some((t) => t.toLowerCase().includes(catalogFilter.toLowerCase()))
    const matchesKind = catalogKind === 'all' || catalogKindOf(ds) === catalogKind
    return matchesFilter && matchesKind
  })

  return (
    <>
      <aside className={`map-studio-sidebar ${isCollapsed ? 'collapsed' : ''}`}>
        {/* Mobile sheet header: the same look as the properties panel, closed with X only */}
        <header className="lp-head sidebar-sheet-head">
          <div className="lp-head-title">
            <span className="lp-head-kicker">
              <Layers size={14} strokeWidth={1.75} /> {tx('Panel layer', 'Layer panel')}
            </span>
            <strong>
              {activeTab === 'layers' ? t('sidebar.layersTitle') : t('sidebar.catalogTitle')}
            </strong>
          </div>
          <button
            className="lp-icon"
            onClick={() => onOpenChange(false)}
            aria-label={tx('Tutup panel', 'Close panel')}
          >
            <X size={16} />
          </button>
        </header>

        {/* Sidebar Header & Tab Bar */}
        <div className="sidebar-header">
          <div className="sidebar-tabs">
            <button
              className={`tab-btn ${activeTab === 'layers' ? 'active' : ''}`}
              onClick={() => setActiveTab('layers')}
              title={t('sidebar.layersTabTitle')}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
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
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <rect x="3" y="3" width="7" height="7"></rect>
                <rect x="14" y="3" width="7" height="7"></rect>
                <rect x="14" y="14" width="7" height="7"></rect>
                <rect x="3" y="14" width="7" height="7"></rect>
              </svg>
              <span>{t('sidebar.catalogTab')}</span>
            </button>
          </div>

          <button
            className="collapse-toggle-btn"
            onClick={() => onOpenChange(isCollapsed)}
            title={isCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          >
            {isCollapsed ? (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="5 12 19 12"></polyline>
                <polyline points="12 5 19 12 12 19"></polyline>
              </svg>
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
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
                  <span className="pane-count">
                    {t('sidebar.activeCount', { n: layers.length })}
                  </span>
                </div>

                {layers.length === 0 ? (
                  <div className="empty-state">
                    <svg
                      width="40"
                      height="40"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#64748b"
                      strokeWidth="1.5"
                    >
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
                      const isCog = layer.itemType === 'raster'
                      const featureCount = layer.data?.features?.length || 0
                      const filtered = filterActive(layer.filter)
                      const shownCount = filtered ? layerFeatures(layer).shown.length : featureCount
                      const selected = selectedLayerId === layer.id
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
                              title={
                                layer.visible ? t('sidebar.hideLayer') : t('sidebar.showLayer')
                              }
                            >
                              {layer.visible ? (
                                <svg
                                  width="18"
                                  height="18"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                >
                                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                                  <circle cx="12" cy="12" r="3"></circle>
                                </svg>
                              ) : (
                                <svg
                                  width="18"
                                  height="18"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                >
                                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
                                  <line x1="1" y1="1" x2="23" y2="23"></line>
                                </svg>
                              )}
                            </button>
                            <LayerSymbol layer={layer} />

                            <div
                              className="layer-title-info"
                              onDoubleClick={() => onZoomToLayer(layer.id)}
                              title={tx(
                                'Klik untuk memilih, klik dua kali untuk zoom',
                                'Click to select, double-click to zoom'
                              )}
                            >
                              <div className="layer-name">{layer.name}</div>
                              <div className="layer-meta">
                                <span
                                  className={`geom-badge badge-${layer.geometryType.toLowerCase()}`}
                                >
                                  {isCog ? 'RASTER' : layer.geometryType}
                                </span>
                                {!isCog && (
                                  <span className="feat-count">
                                    {filtered
                                      ? tx('{a}/{b} fitur', '{a}/{b} features', {
                                          a: shownCount,
                                          b: featureCount
                                        })
                                      : t('sidebar.featureCount', { n: featureCount })}
                                  </span>
                                )}
                                {filtered && (
                                  <button
                                    className="layer-flag"
                                    title={tx(
                                      'Filter aktif — klik untuk mengatur',
                                      'Filter active — click to adjust'
                                    )}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      onOpenSettings(layer.id, 'filter')
                                    }}
                                  >
                                    <FilterIcon size={11} strokeWidth={2} />
                                  </button>
                                )}
                                {layer.isLive && <span className="live-pulse">LIVE</span>}
                              </div>
                            </div>
                          </div>

                          {/* Opacity Control */}
                          <div className="layer-card-opacity">
                            <label>
                              {t('sidebar.opacity', { n: Math.round(layer.opacity * 100) })}
                            </label>
                            <input
                              type="range"
                              min="0"
                              max="1"
                              step="0.05"
                              value={layer.opacity}
                              onChange={(e) =>
                                onChangeLayerOpacity(layer.id, parseFloat(e.target.value))
                              }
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
                              <svg
                                width="13"
                                height="13"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                              >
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
                              title={tx(
                                'Properti layer: filter, gaya, pop-up, label, kolom, ekspresi, sumber',
                                'Layer properties: filter, style, pop-up, labels, fields, expressions, source'
                              )}
                            >
                              <SlidersHorizontal size={13} strokeWidth={1.75} />
                              <span>{tx('Properti', 'Properties')}</span>
                            </button>

                            {supportsTable(layer) && (
                              <button
                                className={`card-action-btn ${tableLayerId === layer.id ? 'editing-target-active' : ''}`}
                                onClick={() => onOpenTable(layer.id)}
                                title={tx(
                                  'Buka tabel atribut layer ini',
                                  "Open this layer's attribute table"
                                )}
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
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: CATALOGUE (assets that can be drawn on the map) */}
            {activeTab === 'catalog' && (
              <div className="tab-pane catalog-pane">
                <div className="pane-header">
                  <h3>{t('sidebar.catalogTitle')}</h3>
                  <span className="pane-count">
                    {t('sidebar.assetCount', { n: filteredCatalog.length })}
                  </span>
                </div>

                {/* 1 scope, 2 type (and sort), 3 search */}
                <div className="catalog-filters">
                  <select
                    value={catalogScope}
                    onChange={(e) => setCatalogScope(e.target.value as 'all' | 'mine' | 'shared')}
                    className="category-select"
                    aria-label={tx('Cakupan aset', 'Asset scope')}
                  >
                    <option value="all">{tx('Semua', 'All')}</option>
                    <option value="mine">{tx('Aset saya', 'My assets')}</option>
                    <option value="shared">{tx('Dibagikan', 'Shared with me')}</option>
                  </select>
                  <div className="catalog-filter-row">
                    <select
                      value={catalogKind}
                      onChange={(e) => setCatalogKind(e.target.value as CatalogKind | 'all')}
                      className="category-select"
                      aria-label={tx('Jenis aset', 'Asset type')}
                    >
                      <option value="all">{t('sidebar.catAll')}</option>
                      {CATALOG_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {catalogKindLabel(k)}
                        </option>
                      ))}
                    </select>
                    <select
                      value={catalogSort}
                      onChange={(e) =>
                        setCatalogSort(e.target.value as NonNullable<AssetQuery['sort']>)
                      }
                      className="category-select"
                      aria-label={tx('Urutkan', 'Sort')}
                    >
                      <option value="modified">{tx('Terakhir diubah', 'Last modified')}</option>
                      <option value="created">{tx('Terbaru dibuat', 'Newest')}</option>
                      <option value="title">{tx('Judul A–Z', 'Title A–Z')}</option>
                      <option value="views">{tx('Paling banyak dilihat', 'Most viewed')}</option>
                    </select>
                  </div>
                  <input
                    type="text"
                    placeholder={t('sidebar.catalogSearch')}
                    value={catalogFilter}
                    onChange={(e) => setCatalogFilter(e.target.value)}
                    className="search-input"
                  />
                </div>

                {/* Assets */}
                <div className="catalog-list">
                  {catalogLoading && catalog.length === 0 && (
                    <p className="section-tip">{tx('Memuat aset…', 'Loading assets…')}</p>
                  )}
                  {!catalogLoading && filteredCatalog.length === 0 && (
                    <p className="section-tip">{t('sidebar.catalogEmpty')}</p>
                  )}
                  {filteredCatalog.map((ds) => {
                    const isAdded = layers.some((l) => l.id === ds.id)
                    const kind = catalogKindOf(ds)
                    return (
                      <div key={ds.id} className={`catalog-card ${isAdded ? 'already-added' : ''}`}>
                        <div className="catalog-card-header">
                          <div className="catalog-badge-row">
                            <span className="cat-badge">{catalogKindLabel(kind)}</span>
                            {kind === 'dataset' && (
                              <span className={`geom-badge badge-${ds.geometryType.toLowerCase()}`}>
                                {ds.geometryType}
                              </span>
                            )}
                            {ds.serviceType && <span className="geom-badge">{ds.serviceType}</span>}
                          </div>
                          <h4 className="catalog-title">{ds.title}</h4>
                        </div>

                        {ds.description && <p className="catalog-desc">{ds.description}</p>}

                        <div className="catalog-card-footer">
                          {kind === 'dataset' ? (
                            <span className="feat-info">
                              {t('sidebar.featureInfo', { n: ds.featureCount })}
                            </span>
                          ) : (
                            <span />
                          )}
                          <button
                            className={`add-dataset-btn ${isAdded ? 'added' : ''}`}
                            onClick={() => onAddDataset(ds)}
                          >
                            {isAdded ? t('sidebar.addedToMap') : t('sidebar.addLayer')}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </aside>
    </>
  )
}
