import React, { useState, useEffect } from 'react'
import {
  Layers,
  Pencil,
  ChevronUp,
  ChevronDown,
  Trash2,
  X,
  ZoomIn,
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
import { AssetTypeIcon, Pager, usePages, type IconType } from './ui'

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
      return tx('Layanan eksternal', 'External service')
    case 'tile':
      return tx('Layanan tile', 'Tile service')
  }
}

/** An icon button at the bottom of a layer card. */
interface CardAction {
  key: string
  icon: IconType
  title: string
  run: () => void
  on?: boolean
  disabled?: boolean
  danger?: boolean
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
  const catalogPages = usePages(
    filteredCatalog,
    [catalogScope, catalogKind, catalogSort, catalogFilter].join('\n')
  )

  const actionsOf = (layer: LayerItem, index: number): CardAction[] => [
    {
      key: 'zoom',
      icon: ZoomIn,
      title: t('sidebar.actionZoomTitle'),
      run: () => onZoomToLayer(layer.id)
    },
    {
      key: 'settings',
      icon: SlidersHorizontal,
      title: tx('Properti layer', 'Layer properties'),
      run: () => onOpenSettings(layer.id, 'style')
    },
    ...(supportsTable(layer)
      ? [
          {
            key: 'table',
            icon: Table2,
            title: tx('Tabel atribut', 'Attribute table'),
            on: tableLayerId === layer.id,
            run: () => onOpenTable(layer.id)
          }
        ]
      : []),
    ...(isEditable(layer)
      ? [
          {
            key: 'edit',
            icon: Pencil,
            title: tx('Edit fitur', 'Edit features'),
            on: editingTargetLayerId === layer.id,
            run: () => onToggleEditingTarget(layer)
          }
        ]
      : []),
    {
      key: 'up',
      icon: ChevronUp,
      title: t('sidebar.actionUpTitle'),
      disabled: index === 0,
      run: () => onMoveLayer(layer.id, 'up')
    },
    {
      key: 'down',
      icon: ChevronDown,
      title: t('sidebar.actionDownTitle'),
      disabled: index === layers.length - 1,
      run: () => onMoveLayer(layer.id, 'down')
    },
    {
      key: 'remove',
      icon: Trash2,
      title: t('sidebar.actionDeleteTitle'),
      danger: true,
      run: () => onRemoveLayer(layer.id)
    }
  ]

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
            className="lp-icon collapse-toggle-btn"
            onClick={() => onOpenChange(false)}
            title={tx('Tutup panel', 'Close panel')}
            aria-label={tx('Tutup panel', 'Close panel')}
          >
            <X size={16} />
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
                            <LayerSymbol layer={layer} />

                            <div
                              className="layer-title-info"
                              onDoubleClick={() => onZoomToLayer(layer.id)}
                              title={tx(
                                'Klik untuk memilih, klik dua kali untuk zoom',
                                'Click to select, double-click to zoom'
                              )}
                            >
                              <div className="layer-name" title={layer.name}>
                                {layer.name}
                              </div>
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
                            <label
                              className="lp-toggle layer-switch"
                              title={
                                layer.visible ? t('sidebar.hideLayer') : t('sidebar.showLayer')
                              }
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                role="switch"
                                checked={layer.visible}
                                onChange={() => onToggleLayerVisibility(layer.id)}
                                aria-label={tx('Tampilkan {l}', 'Show {l}', { l: layer.name })}
                              />
                              <span className="lp-switch" aria-hidden />
                            </label>
                          </div>

                          {/* Opacity Control */}
                          <div className="layer-card-opacity">
                            <span>{tx('Opasitas', 'Opacity')}</span>
                            <input
                              type="range"
                              min="0"
                              max="1"
                              step="0.05"
                              value={layer.opacity}
                              onChange={(e) =>
                                onChangeLayerOpacity(layer.id, parseFloat(e.target.value))
                              }
                              aria-label={tx('Opasitas {l}', 'Opacity of {l}', { l: layer.name })}
                            />
                            <output>{Math.round(layer.opacity * 100)}%</output>
                          </div>

                          <LayerLegend layer={layer} compact />

                          {/* Layer Actions Toolbar */}
                          <div className="layer-card-actions">
                            {actionsOf(layer, index).map((a) => (
                              <button
                                key={a.key}
                                type="button"
                                className={`lp-icon card-action ${a.on ? 'on' : ''} ${a.danger ? 'danger' : ''}`}
                                onClick={a.run}
                                disabled={a.disabled}
                                title={a.title}
                                aria-label={a.title}
                                aria-pressed={a.on}
                              >
                                <a.icon size={16} strokeWidth={1.75} />
                              </button>
                            ))}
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
                  {catalogPages.shown.map((ds) => {
                    const isAdded = layers.some((l) => l.id === ds.id)
                    const kind = catalogKindOf(ds)
                    return (
                      <div key={ds.id} className={`catalog-card ${isAdded ? 'already-added' : ''}`}>
                        <div className="catalog-card-header">
                          <div className="catalog-badge-row">
                            <span className="cat-badge">
                              <AssetTypeIcon type={kind} size={12} /> {catalogKindLabel(kind)}
                            </span>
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
                <Pager {...catalogPages.pager} />
              </div>
            )}
          </div>
        )}
      </aside>
    </>
  )
}
