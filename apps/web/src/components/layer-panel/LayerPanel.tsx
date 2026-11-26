import { Calculator, Database, Filter, ListChecks, MessageSquareText, Palette, Tag, X } from 'lucide-react';
import type { LayerItem } from '../../types/map';
import { filterActive } from '../../lib/layerView';
import { FilterTab } from './FilterTab';
import { StyleTab } from './StyleTab';
import { LabelTab, PopupTab } from './PopupLabelTabs';
import { ExpressionTab, FieldsTab, SourceTab } from './DataTabs';
import type { IconType } from '../ui';

export type LayerTab = 'filter' | 'style' | 'popup' | 'labels' | 'fields' | 'expression' | 'source';

export const LAYER_TABS: { id: LayerTab; label: string; title: string; icon: IconType }[] = [
  { id: 'filter', label: 'Filter', title: 'Filter — atur data yang tampil', icon: Filter },
  { id: 'style', label: 'Style', title: 'Style — simbologi tunggal, kategori, atau gradasi', icon: Palette },
  { id: 'popup', label: 'Pop-up', title: 'Pop-up — templat informasi fitur', icon: MessageSquareText },
  { id: 'labels', label: 'Label', title: 'Label — teks label pada fitur', icon: Tag },
  { id: 'fields', label: 'Fields', title: 'Fields — alias, urutan, dan format', icon: ListChecks },
  { id: 'expression', label: 'Ekspresi', title: 'Ekspresi — field hasil rumus', icon: Calculator },
  { id: 'source', label: 'Sumber', title: 'Sumber — asal dan skema data', icon: Database }
];

/** Is this tab "on" for the layer (dot indicator in the strip)? */
function tabActive(layer: LayerItem | null, tab: LayerTab): boolean {
  if (!layer) return false;
  switch (tab) {
    case 'filter':
      return filterActive(layer.filter);
    case 'style':
      return !!layer.renderer && layer.renderer.type !== 'single';
    case 'labels':
      return layer.labels ? layer.labels.enabled : !!layer.style?.showLabels;
    case 'expression':
      return !!layer.expressions?.length;
    default:
      return false;
  }
}

/** Vertical settings toolbar (right edge), like Map Viewer's settings bar. */
export function LayerSettingsStrip({
  layer,
  tab,
  open,
  onPick
}: {
  layer: LayerItem | null;
  tab: LayerTab;
  open: boolean;
  onPick: (tab: LayerTab) => void;
}) {
  return (
    <nav className="lp-strip" aria-label="Pengaturan layer">
      {LAYER_TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`lp-strip-btn ${open && tab === t.id ? 'on' : ''}`}
          onClick={() => onPick(t.id)}
          disabled={!layer}
          title={layer ? t.title : 'Pilih layer di daftar Layer dulu'}
          aria-pressed={open && tab === t.id}
        >
          <t.icon size={18} strokeWidth={1.6} />
          <span>{t.label}</span>
          {tabActive(layer, t.id) && <i className="lp-dot" aria-hidden />}
        </button>
      ))}
    </nav>
  );
}

export function LayerPanel({
  layer,
  tab,
  onTab,
  onChange,
  onClose,
  onOpenTable
}: {
  layer: LayerItem;
  tab: LayerTab;
  onTab: (t: LayerTab) => void;
  onChange: (patch: Partial<LayerItem>) => void;
  onClose: () => void;
  onOpenTable: () => void;
}) {
  const meta = LAYER_TABS.find((t) => t.id === tab)!;
  return (
    <aside className="lp-panel" aria-label={`${meta.label} — ${layer.name}`}>
      <header className="lp-head">
        <div className="lp-head-title">
          <span className="lp-head-kicker">
            <meta.icon size={14} strokeWidth={1.75} /> {meta.label}
          </span>
          <strong title={layer.name}>{layer.name}</strong>
        </div>
        <button className="lp-icon" onClick={onClose} aria-label="Tutup panel">
          <X size={16} />
        </button>
      </header>
      <div className="lp-tabs" role="tablist">
        {LAYER_TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => onTab(t.id)} title={t.title}>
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
        {tab === 'source' && <SourceTab layer={layer} onOpenTable={onOpenTable} />}
      </div>
    </aside>
  );
}
