import {
  Calculator,
  Database,
  Filter,
  ListChecks,
  MessageSquareText,
  Palette,
  Pencil,
  Tag,
  X
} from 'lucide-react'
import type { LayerItem } from '../../types/map'
import { filterActive } from '../../lib/layerView'
import { FilterTab } from './FilterTab'
import { StyleTab } from './StyleTab'
import { LabelTab, PopupTab } from './PopupLabelTabs'
import { ExpressionTab, FieldsTab, SourceTab } from './DataTabs'
import type { IconType } from '../ui'
import { tx } from '../../i18n'
import { isCogLayer } from '../../lib/cogUrl'

export type LayerTab = 'filter' | 'style' | 'popup' | 'labels' | 'fields' | 'expression' | 'source'

/** In the order of the bar: how the layer looks, then what is in it. */
export const LAYER_TABS: {
  id: LayerTab
  group: 'look' | 'data'
  label: string
  title: string
  icon: IconType
}[] = [
  {
    id: 'style',
    group: 'look',
    get label() {
      return tx('Gaya', 'Style')
    },
    get title() {
      return tx(
        'Gaya — simbologi tunggal, kategori, atau gradasi',
        'Style — single, category or graduated symbology'
      )
    },
    icon: Palette
  },
  {
    id: 'labels',
    group: 'look',
    get label() {
      return tx('Label', 'Labels')
    },
    get title() {
      return tx('Label — teks label pada fitur', 'Labels — text labels on features')
    },
    icon: Tag
  },
  {
    id: 'popup',
    group: 'look',
    get label() {
      return tx('Pop-up', 'Pop-up')
    },
    get title() {
      return tx('Pop-up — templat informasi fitur', 'Pop-up — feature info template')
    },
    icon: MessageSquareText
  },
  {
    id: 'filter',
    group: 'data',
    get label() {
      return tx('Filter', 'Filter')
    },
    get title() {
      return tx('Filter — atur data yang tampil', 'Filter — choose which data is shown')
    },
    icon: Filter
  },
  {
    id: 'fields',
    group: 'data',
    get label() {
      return tx('Kolom', 'Fields')
    },
    get title() {
      return tx('Kolom — alias, urutan, dan format', 'Fields — aliases, order and formats')
    },
    icon: ListChecks
  },
  {
    id: 'expression',
    group: 'data',
    get label() {
      return tx('Ekspresi', 'Expressions')
    },
    get title() {
      return tx('Ekspresi — kolom hasil rumus', 'Expressions — calculated fields')
    },
    icon: Calculator
  },
  {
    id: 'source',
    group: 'data',
    get label() {
      return tx('Sumber', 'Source')
    },
    get title() {
      return tx(
        'Sumber — nama, jenis, dan tautan ke aset',
        'Source — name, type and link to the asset'
      )
    },
    icon: Database
  }
]

/**
 * The properties tabs a layer supports. A raster or tile layer has no features to filter,
 * label, list or calculate on and takes its look from the server, so it has Source only.
 * A vector layer drawn from tiles has no feature data to filter, list or calculate on.
 */
export function layerTabs(layer: LayerItem | null): LayerTab[] {
  const all = LAYER_TABS.map((t) => t.id)
  if (!layer) return all
  // A hosted raster has a style of its own; services (WMS, WMTS, XYZ) take theirs from the server.
  if (isCogLayer(layer)) return ['style', 'source']
  if (layer.itemType === 'raster') return ['source']
  if (!layer.data) return all.filter((t) => t !== 'filter' && t !== 'fields' && t !== 'expression')
  return all
}

/** Is this tab "on" for the layer (dot indicator in the strip)? */
function tabActive(layer: LayerItem | null, tab: LayerTab): boolean {
  if (!layer) return false
  switch (tab) {
    case 'filter':
      return filterActive(layer.filter)
    case 'style':
      return !!layer.renderer && layer.renderer.type !== 'single'
    case 'labels':
      return layer.labels ? layer.labels.enabled : !!layer.style?.showLabels
    case 'expression':
      return !!layer.expressions?.length
    default:
      return false
  }
}

/** Vertical settings toolbar (right edge), like Map Viewer's settings bar. */
export function LayerSettingsStrip({
  layer,
  tab,
  open,
  onPick,
  editOpen,
  onEdit,
  onClose
}: {
  layer: LayerItem | null
  tab: LayerTab
  open: boolean
  onPick: (tab: LayerTab) => void
  /** Map-level Edit tool (create / update / delete features). */
  editOpen: boolean
  onEdit: () => void
  /** Closes the bar and whatever panel is open beside it. */
  onClose: () => void
}) {
  return (
    <nav className="lp-strip" aria-label={tx('Pengaturan layer', 'Layer settings')}>
      <button
        type="button"
        className="lp-icon lp-strip-close"
        onClick={onClose}
        title={tx('Tutup properti', 'Close properties')}
        aria-label={tx('Tutup properti', 'Close properties')}
      >
        <X size={16} />
      </button>
      <button
        type="button"
        className={`lp-strip-btn ${editOpen ? 'on' : ''}`}
        onClick={onEdit}
        title={tx(
          'Edit — buat, ubah, dan hapus fitur',
          'Edit — create, update and delete features'
        )}
        aria-pressed={editOpen}
      >
        <Pencil size={18} strokeWidth={1.6} />
        <span>{tx('Edit', 'Edit')}</span>
      </button>
      {(['look', 'data'] as const).map((group) => {
        const tabs = LAYER_TABS.filter((t) => t.group === group && layerTabs(layer).includes(t.id))
        if (!tabs.length) return null
        return (
          <div
            key={group}
            role="group"
            className="lp-strip-group"
            aria-label={group === 'look' ? tx('Tampilan', 'Appearance') : 'Data'}
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`lp-strip-btn ${open && tab === t.id ? 'on' : ''}`}
                onClick={() => onPick(t.id)}
                disabled={!layer}
                title={
                  layer
                    ? t.title
                    : tx(
                        'Pilih layer di daftar Layer dulu',
                        'Select a layer in the Layers list first'
                      )
                }
                aria-pressed={open && tab === t.id}
              >
                <t.icon size={18} strokeWidth={1.6} />
                <span>{t.label}</span>
                {tabActive(layer, t.id) && <i className="lp-dot" aria-hidden />}
              </button>
            ))}
          </div>
        )
      })}
    </nav>
  )
}

export function LayerPanel({
  layer,
  tab: wanted,
  onTab,
  onChange,
  onClose
}: {
  layer: LayerItem
  tab: LayerTab
  onTab: (t: LayerTab) => void
  onChange: (patch: Partial<LayerItem>) => void
  onClose: () => void
}) {
  const tabs = layerTabs(layer)
  const tab = tabs.includes(wanted) ? wanted : tabs[0]
  const meta = LAYER_TABS.find((t) => t.id === tab)!
  return (
    <aside className="lp-panel" aria-label={`${meta.label} — ${layer.name}`}>
      <header className="lp-head">
        <div className="lp-head-title">
          <span className="lp-head-kicker">
            <meta.icon size={14} strokeWidth={1.75} /> {meta.label}
          </span>
          <strong title={layer.name}>{layer.name}</strong>
        </div>
        <button className="lp-icon" onClick={onClose} aria-label={tx('Tutup panel', 'Close panel')}>
          <X size={16} />
        </button>
      </header>
      <div className="lp-tabs" role="tablist">
        {LAYER_TABS.filter((t) => tabs.includes(t.id)).map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'on' : ''}
            onClick={() => onTab(t.id)}
            title={t.title}
          >
            <t.icon size={15} strokeWidth={1.75} />
            <span>{t.label}</span>
          </button>
        ))}
      </div>
      <div className="lp-body" key={layer.id + tab}>
        {tab === 'filter' && <FilterTab layer={layer} onChange={onChange} />}
        {tab === 'style' && <StyleTab layer={layer} onChange={onChange} />}
        {tab === 'popup' && <PopupTab layer={layer} onChange={onChange} />}
        {tab === 'labels' && <LabelTab layer={layer} onChange={onChange} />}
        {tab === 'fields' && <FieldsTab layer={layer} onChange={onChange} />}
        {tab === 'expression' && <ExpressionTab layer={layer} onChange={onChange} />}
        {tab === 'source' && <SourceTab layer={layer} onChange={onChange} />}
      </div>
    </aside>
  )
}
