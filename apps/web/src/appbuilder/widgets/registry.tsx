// Widget registry: catalog metadata + renderer and settings panel per type.
import type { ComponentType } from 'react';
import { Crosshair, Plus, Trash2 } from 'lucide-react';
import { BASEMAPS } from '../../services/basemaps';
import { AGG_OPTIONS, Color, FieldPick, FieldsPick, Num, Pick, Section, Seg, SourcePick, Text, Toggle } from '../controls';
import { useAppData } from '../data';
import { PALETTES } from '../EChart';
import type { AppConfig, WidgetConfig, WidgetProps, WidgetType } from '../types';
import { CATALOG_LIST, type WidgetMeta } from './catalog';
import { CHART_KINDS, ChartWidget, GaugeWidget, KPI_ICONS, KpiWidget } from './charts';
import { ButtonWidget, DividerWidget, EmbedWidget, ImageWidget, TextWidget } from './content';
import { DetailsWidget, EditorWidget, ExportWidget, FilterWidget, ListWidget, TableWidget } from './data';
import { BasemapWidget, BookmarksWidget, CoordinatesWidget, LayersWidget, LegendWidget, MapWidget, SearchWidget, type BookmarkItem, type MapSourceCfg } from './map';

export { CATEGORIES, type WidgetCategory } from './catalog';

export interface SettingsProps {
  w: WidgetConfig;
  set: (patch: WidgetProps) => void;
  app: AppConfig;
}

export interface WidgetDef extends WidgetMeta {
  View: ComponentType<{ w: WidgetConfig }>;
  Settings?: ComponentType<SettingsProps>;
}

// ---------------------------------------------------------------- settings panels

function MapSettings({ w, set }: SettingsProps) {
  const p = w.props;
  const sources: MapSourceCfg[] = p.sources ?? [];
  const { map } = useAppData();
  const palette = PALETTES.light;
  const tools = p.tools ?? {};
  return (
    <>
      <Section title="Layer">
        {sources.map((s, i) => (
          <div key={i} className="ab-src-row">
            <input type="color" value={s.color} onChange={(e) => set({ sources: sources.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })} />
            <div className="grow">
              <SourcePick label={`Layer ${i + 1}`} value={s.id} onChange={(v) => set({ sources: sources.map((x, j) => (j === i ? { ...x, id: v } : x)) })} />
            </div>
            <button className="ab-mini" title="Hapus layer" onClick={() => set({ sources: sources.filter((_, j) => j !== i) })}>
              <Trash2 size={14} strokeWidth={1.75} />
            </button>
          </div>
        ))}
        <button className="gh-btn ghost small" onClick={() => set({ sources: [...sources, { id: '', color: palette[sources.length % palette.length] }] })}>
          <Plus size={14} strokeWidth={1.75} /> Tambah layer
        </button>
      </Section>
      <Section title="Peta dasar">
        <Pick
          label="Basemap"
          value={p.basemap || 'auto'}
          onChange={(v) => set({ basemap: v })}
          options={[{ value: 'auto', label: 'Otomatis mengikuti tema' }, ...BASEMAPS.filter((b) => b.id !== 'offline-grid').map((b) => ({ value: b.id, label: b.name }))]}
        />
      </Section>
      <Section title="Tampilan awal">
        <div className="ab-inline">
          <button className="gh-btn ghost small" onClick={() => map() && set({ initialView: map()!.getView() })} disabled={!map()}>
            <Crosshair size={14} strokeWidth={1.75} /> Pakai tampilan saat ini
          </button>
          {p.initialView && (
            <button className="gh-btn ghost small" onClick={() => set({ initialView: undefined })}>
              Paskan ke data
            </button>
          )}
        </div>
        <span className="ab-field-hint">{p.initialView ? `Pusat ${p.initialView.center.join(', ')} · zoom ${p.initialView.zoom}` : 'Peta menyesuaikan ke data layer pertama. Gunakan mode Pratinjau untuk menggeser peta.'}</span>
      </Section>
      <Section title="Alat">
        <Toggle label="Zoom & kompas" value={tools.zoom !== false} onChange={(v) => set({ tools: { ...tools, zoom: v } })} />
        <Toggle label="Skala" value={tools.scale !== false} onChange={(v) => set({ tools: { ...tools, scale: v } })} />
        <Toggle label="Lokasi saya" value={!!tools.locate} onChange={(v) => set({ tools: { ...tools, locate: v } })} />
        <Toggle label="Layar penuh" value={!!tools.fullscreen} onChange={(v) => set({ tools: { ...tools, fullscreen: v } })} />
        <Toggle label="Ukur jarak" value={!!tools.measure} onChange={(v) => set({ tools: { ...tools, measure: v } })} />
        <Toggle label="Gestur kooperatif" hint="Ctrl + scroll untuk zoom (cocok untuk halaman panjang)" value={!!p.cooperative} onChange={(v) => set({ cooperative: v })} />
      </Section>
    </>
  );
}

function SourceOnly({ w, set }: SettingsProps) {
  return <SourcePick value={w.props.source} onChange={(v) => set({ source: v })} />;
}

function FollowMap({ w, set }: SettingsProps) {
  return <Toggle label="Ikuti luasan peta" hint="Hanya hitung fitur yang terlihat di peta" value={!!w.props.followMap} onChange={(v) => set({ followMap: v })} />;
}

function SearchSettings(props: SettingsProps) {
  const { w, set } = props;
  return (
    <>
      <SourceOnly {...props} />
      <FieldPick source={w.props.source} label="Field label hasil" value={w.props.labelField} onChange={(v) => set({ labelField: v })} emptyLabel="— otomatis —" />
      <FieldsPick source={w.props.source} label="Field yang dicari" value={w.props.fields ?? []} onChange={(v) => set({ fields: v })} hint="Kosong = semua field teks" />
      <Text label="Placeholder" value={w.props.placeholder} onChange={(v) => set({ placeholder: v })} />
    </>
  );
}

function BookmarkSettings({ w, set }: SettingsProps) {
  const { map } = useAppData();
  const items: BookmarkItem[] = w.props.items ?? [];
  return (
    <>
      <Section title="Penanda">
        {items.map((b, i) => (
          <div key={i} className="ab-src-row">
            <input className="ab-input" value={b.name} onChange={(e) => set({ items: items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
            <button className="ab-mini" title="Hapus" onClick={() => set({ items: items.filter((_, j) => j !== i) })}>
              <Trash2 size={14} strokeWidth={1.75} />
            </button>
          </div>
        ))}
        <button className="gh-btn ghost small" disabled={!map()} onClick={() => map() && set({ items: [...items, { name: `Penanda ${items.length + 1}`, view: map()!.getView() }] })}>
          <Plus size={14} strokeWidth={1.75} /> Simpan tampilan peta saat ini
        </button>
        <span className="ab-field-hint">Geser peta di mode Pratinjau, lalu kembali ke mode Desain untuk menyimpan.</span>
      </Section>
      <Seg label="Tata letak" value={w.props.layout || 'column'} onChange={(v) => set({ layout: v })} options={[{ value: 'column', label: 'Kolom' }, { value: 'row', label: 'Baris' }]} />
    </>
  );
}

function BasemapSettings({ w, set }: SettingsProps) {
  const sel: string[] = w.props.basemaps ?? [];
  return (
    <div className="ab-field">
      <span className="ab-field-label">Basemap yang ditampilkan</span>
      <div className="ab-chips">
        {BASEMAPS.filter((b) => b.id !== 'offline-grid').map((b) => (
          <button key={b.id} className={sel.includes(b.id) ? 'on' : ''} onClick={() => set({ basemaps: sel.includes(b.id) ? sel.filter((x) => x !== b.id) : [...sel, b.id] })}>
            {b.name.replace('OpenFreeMap ', '')}
          </button>
        ))}
      </div>
      <span className="ab-field-hint">Kosong = semua basemap</span>
    </div>
  );
}

function TableSettings(props: SettingsProps) {
  const { w, set } = props;
  return (
    <>
      <SourceOnly {...props} />
      <FieldsPick source={w.props.source} value={w.props.fields ?? []} onChange={(v) => set({ fields: v })} />
      <Toggle label="Kotak pencarian" value={w.props.search !== false} onChange={(v) => set({ search: v })} />
      <Num label="Baris per halaman" value={w.props.pageSize ?? 50} min={10} max={500} onChange={(v) => set({ pageSize: v ?? 50 })} />
      <FollowMap {...props} />
    </>
  );
}

function DetailsSettings({ w, set }: SettingsProps) {
  return (
    <>
      <SourcePick label="Sumber data (opsional)" value={w.props.source} onChange={(v) => set({ source: v })} />
      <span className="ab-field-hint">Kosong = tampilkan fitur terpilih dari dataset mana pun.</span>
      {w.props.source && (
        <>
          <FieldPick source={w.props.source} label="Field judul" value={w.props.titleField} onChange={(v) => set({ titleField: v })} />
          <FieldsPick source={w.props.source} value={w.props.fields ?? []} onChange={(v) => set({ fields: v })} />
        </>
      )}
    </>
  );
}

function ListSettings(props: SettingsProps) {
  const { w, set } = props;
  const s = w.props.source;
  return (
    <>
      <SourceOnly {...props} />
      <FieldPick source={s} label="Judul" value={w.props.titleField} onChange={(v) => set({ titleField: v })} emptyLabel="— otomatis —" />
      <FieldPick source={s} label="Subjudul" value={w.props.subtitleField} onChange={(v) => set({ subtitleField: v })} />
      <FieldPick source={s} label="Lencana" value={w.props.badgeField} onChange={(v) => set({ badgeField: v })} />
      <FieldPick source={s} label="Urutkan menurut" value={w.props.sortField} onChange={(v) => set({ sortField: v })} />
      <Seg label="Arah" value={w.props.sortDir || 'asc'} onChange={(v) => set({ sortDir: v })} options={[{ value: 'asc', label: 'Naik' }, { value: 'desc', label: 'Turun' }]} />
      <FollowMap {...props} />
    </>
  );
}

function FilterSettings(props: SettingsProps) {
  const { w, set } = props;
  return (
    <>
      <SourceOnly {...props} />
      <FieldPick source={w.props.source} label="Field" value={w.props.field} onChange={(v) => set({ field: v })} allowEmpty={false} />
      <Pick
        label="Tampilan"
        value={w.props.mode || 'auto'}
        onChange={(v) => set({ mode: v })}
        options={[
          { value: 'auto', label: 'Otomatis' },
          { value: 'chips', label: 'Chip' },
          { value: 'dropdown', label: 'Dropdown' },
          { value: 'range', label: 'Rentang angka' },
          { value: 'date', label: 'Rentang tanggal' },
          { value: 'text', label: 'Teks bebas' },
        ]}
      />
      <Toggle label="Boleh pilih lebih dari satu" value={w.props.multiple !== false} onChange={(v) => set({ multiple: v })} />
    </>
  );
}

function EditorSettings(props: SettingsProps) {
  const { w, set } = props;
  return (
    <>
      <SourceOnly {...props} />
      <FieldsPick source={w.props.source} label="Field yang dapat diedit" value={w.props.fields ?? []} onChange={(v) => set({ fields: v })} />
      <Toggle label="Izinkan tambah titik" value={w.props.allowAdd !== false} onChange={(v) => set({ allowAdd: v })} />
      <Toggle label="Izinkan hapus" value={w.props.allowDelete !== false} onChange={(v) => set({ allowDelete: v })} />
      <span className="ab-field-hint">Penyimpanan tetap tunduk pada izin dan kebijakan baris/kolom dataset.</span>
    </>
  );
}

function ExportSettings(props: SettingsProps) {
  const { w, set } = props;
  return (
    <>
      <SourceOnly {...props} />
      <Toggle label="CSV" value={w.props.csv !== false} onChange={(v) => set({ csv: v })} />
      <Toggle label="GeoJSON" value={w.props.geojson !== false} onChange={(v) => set({ geojson: v })} />
      <FollowMap {...props} />
    </>
  );
}

function ChartSettings(props: SettingsProps) {
  const { w, set } = props;
  const p = w.props;
  const s = p.source;
  const k = p.kind || 'bar';
  const xy = k === 'scatter';
  const hist = k === 'histogram';
  return (
    <>
      <SourceOnly {...props} />
      <Pick label="Jenis grafik" value={k} onChange={(v) => set({ kind: v })} options={CHART_KINDS.map((c) => ({ value: c.value, label: c.label }))} />
      {xy ? (
        <>
          <FieldPick source={s} label="Sumbu X" value={p.xField} onChange={(v) => set({ xField: v })} types={['number']} allowEmpty={false} />
          <FieldPick source={s} label="Sumbu Y" value={p.yField} onChange={(v) => set({ yField: v })} types={['number']} allowEmpty={false} />
          <FieldPick source={s} label="Kelompokkan warna" value={p.seriesField} onChange={(v) => set({ seriesField: v })} />
        </>
      ) : hist ? (
        <>
          <FieldPick source={s} label="Field angka" value={p.valueField} onChange={(v) => set({ valueField: v })} types={['number']} allowEmpty={false} />
          <Num label="Jumlah kelas" value={p.bins ?? 10} min={2} max={60} onChange={(v) => set({ bins: v })} />
        </>
      ) : (
        <>
          <FieldPick source={s} label="Kategori" value={p.category} onChange={(v) => set({ category: v })} allowEmpty={false} />
          <Pick label="Agregasi" value={p.agg || 'count'} onChange={(v) => set({ agg: v })} options={AGG_OPTIONS.map((a) => ({ ...a }))} />
          {p.agg && p.agg !== 'count' && <FieldPick source={s} label="Field nilai" value={p.valueField} onChange={(v) => set({ valueField: v })} types={p.agg === 'distinct' ? undefined : ['number']} />}
          {['bar', 'hbar', 'line', 'area', 'heatmap', 'radar'].includes(k) && (
            <FieldPick source={s} label={k === 'heatmap' ? 'Sumbu Y (kategori)' : 'Pecah per seri'} value={p.seriesField} onChange={(v) => set({ seriesField: v })} />
          )}
          {['bar', 'hbar', 'area'].includes(k) && p.seriesField && <Toggle label="Bertumpuk (stacked)" value={!!p.stacked} onChange={(v) => set({ stacked: v })} />}
          <Pick label="Kelompok tanggal" value={p.dateBucket || 'month'} onChange={(v) => set({ dateBucket: v })} options={[{ value: 'day', label: 'Harian' }, { value: 'month', label: 'Bulanan' }, { value: 'year', label: 'Tahunan' }]} hint="Dipakai bila kategori berupa tanggal" />
          <Pick label="Urutan" value={p.sort || 'value-desc'} onChange={(v) => set({ sort: v })} options={[{ value: 'value-desc', label: 'Nilai terbesar' }, { value: 'value-asc', label: 'Nilai terkecil' }, { value: 'label', label: 'Label A–Z' }]} />
          <Num label="Batas kategori (sisanya ‘Lainnya’)" value={p.limit ?? 12} min={0} max={100} onChange={(v) => set({ limit: v })} />
        </>
      )}
      <Section title="Tampilan">
        <Seg label="Warna" value={p.colorMode || 'accent'} onChange={(v) => set({ colorMode: v })} options={[{ value: 'accent', label: 'Aksen' }, { value: 'palette', label: 'Palet' }, { value: 'mono', label: 'Mono' }]} />
        {p.colorMode !== 'palette' && <Color label="Warna utama" value={p.color || ''} onChange={(v) => set({ color: v })} />}
        <Toggle label="Label nilai" value={!!p.labels} onChange={(v) => set({ labels: v })} />
        <Toggle label="Legenda" value={p.legend !== false} onChange={(v) => set({ legend: v })} />
        {(k === 'line' || k === 'area') && <Toggle label="Garis halus" value={p.smooth !== false} onChange={(v) => set({ smooth: v })} />}
        <Num label="Desimal" value={p.decimals ?? null} min={0} max={6} placeholder="otomatis" onChange={(v) => set({ decimals: v })} />
      </Section>
      <Section title="Interaksi">
        <Toggle label="Klik untuk menyaring (cross-filter)" value={p.crossFilter !== false} onChange={(v) => set({ crossFilter: v })} />
        <FollowMap {...props} />
      </Section>
    </>
  );
}

function KpiSettings(props: SettingsProps) {
  const { w, set } = props;
  const p = w.props;
  return (
    <>
      <SourceOnly {...props} />
      <Pick label="Agregasi" value={p.agg || 'count'} onChange={(v) => set({ agg: v })} options={AGG_OPTIONS.map((a) => ({ ...a }))} />
      {p.agg && p.agg !== 'count' && <FieldPick source={p.source} label="Field" value={p.field} onChange={(v) => set({ field: v })} types={p.agg === 'distinct' ? undefined : ['number']} />}
      <Text label="Label" value={p.label} onChange={(v) => set({ label: v })} />
      <div className="ab-grid2">
        <Text label="Awalan" value={p.prefix} onChange={(v) => set({ prefix: v })} placeholder="Rp " />
        <Text label="Akhiran" value={p.suffix} onChange={(v) => set({ suffix: v })} placeholder=" unit" />
      </div>
      <div className="ab-grid2">
        <Num label="Desimal" value={p.decimals ?? null} min={0} max={6} placeholder="auto" onChange={(v) => set({ decimals: v })} />
        <Num label="Target" value={p.target ?? null} onChange={(v) => set({ target: v })} placeholder="opsional" />
      </div>
      <Toggle label="Angka ringkas (1,2 rb)" value={!!p.compact} onChange={(v) => set({ compact: v })} />
      <Pick label="Ikon" value={p.icon || ''} onChange={(v) => set({ icon: v })} options={[{ value: '', label: '— tanpa ikon —' }, ...Object.keys(KPI_ICONS).map((k) => ({ value: k, label: k }))]} />
      <Seg label="Perataan" value={p.align || 'left'} onChange={(v) => set({ align: v })} options={[{ value: 'left', label: 'Kiri' }, { value: 'center', label: 'Tengah' }]} />
      <FieldPick source={p.source} label="Tren (field tanggal)" value={p.trendField} onChange={(v) => set({ trendField: v })} types={['date']} />
      <Text label="Catatan" value={p.note} onChange={(v) => set({ note: v })} />
      <FollowMap {...props} />
    </>
  );
}

function GaugeSettings(props: SettingsProps) {
  const { w, set } = props;
  const p = w.props;
  return (
    <>
      <SourceOnly {...props} />
      <Pick label="Agregasi" value={p.agg || 'count'} onChange={(v) => set({ agg: v })} options={AGG_OPTIONS.map((a) => ({ ...a }))} />
      {p.agg && p.agg !== 'count' && <FieldPick source={p.source} label="Field" value={p.field} onChange={(v) => set({ field: v })} types={p.agg === 'distinct' ? undefined : ['number']} />}
      <Text label="Label" value={p.label} onChange={(v) => set({ label: v })} />
      <div className="ab-grid2">
        <Num label="Min" value={p.min ?? null} onChange={(v) => set({ min: v })} placeholder="0" />
        <Num label="Maks" value={p.max ?? null} onChange={(v) => set({ max: v })} placeholder="otomatis" />
      </div>
      <Text label="Akhiran" value={p.suffix} onChange={(v) => set({ suffix: v })} />
      <Seg label="Bentuk" value={p.style || 'arc'} onChange={(v) => set({ style: v })} options={[{ value: 'arc', label: 'Busur' }, { value: 'ring', label: 'Cincin' }]} />
      <Color label="Warna" value={p.color || ''} onChange={(v) => set({ color: v })} />
      <FollowMap {...props} />
    </>
  );
}

function TextSettings({ w, set }: SettingsProps) {
  return (
    <>
      <Text label="Isi (Markdown)" multiline value={w.props.text} onChange={(v) => set({ text: v })} hint="# Judul, **tebal**, *miring*, [tautan](https://…), - daftar" />
      <Seg label="Ukuran" value={w.props.size || 'md'} onChange={(v) => set({ size: v })} options={[{ value: 'sm', label: 'S' }, { value: 'md', label: 'M' }, { value: 'lg', label: 'L' }, { value: 'xl', label: 'XL' }]} />
      <Seg label="Perataan" value={w.props.align || 'left'} onChange={(v) => set({ align: v })} options={[{ value: 'left', label: 'Kiri' }, { value: 'center', label: 'Tengah' }, { value: 'right', label: 'Kanan' }]} />
    </>
  );
}

function ImageSettings({ w, set }: SettingsProps) {
  return (
    <>
      <Text label="URL gambar" value={w.props.url} onChange={(v) => set({ url: v })} placeholder="https://…" />
      <Text label="Teks alternatif" value={w.props.alt} onChange={(v) => set({ alt: v })} />
      <Seg label="Penyesuaian" value={w.props.fit || 'cover'} onChange={(v) => set({ fit: v })} options={[{ value: 'cover', label: 'Isi' }, { value: 'contain', label: 'Muat' }]} />
      <Text label="Tautan saat diklik" value={w.props.link} onChange={(v) => set({ link: v })} placeholder="https://…" />
    </>
  );
}

function EmbedSettings({ w, set }: SettingsProps) {
  return <Text label="URL (https)" value={w.props.url} onChange={(v) => set({ url: v })} placeholder="https://…" hint="Situs tujuan harus mengizinkan disematkan. Konten berjalan dalam sandbox." />;
}

function ButtonSettings({ w, set }: SettingsProps) {
  const p = w.props;
  return (
    <>
      <Text label="Label" value={p.label} onChange={(v) => set({ label: v })} />
      <Pick label="Aksi" value={p.action || 'url'} onChange={(v) => set({ action: v })} options={[{ value: 'url', label: 'Buka tautan' }, { value: 'clear', label: 'Reset semua filter' }, { value: 'zoom', label: 'Perbesar ke semua data' }]} />
      {(p.action || 'url') === 'url' && (
        <>
          <Text label="URL" value={p.url} onChange={(v) => set({ url: v })} placeholder="https://…" />
          <Toggle label="Buka di tab baru" value={p.newTab !== false} onChange={(v) => set({ newTab: v })} />
        </>
      )}
      <Seg label="Gaya" value={p.variant || 'primary'} onChange={(v) => set({ variant: v })} options={[{ value: 'primary', label: 'Utama' }, { value: 'ghost', label: 'Garis' }]} />
      <Seg label="Perataan" value={p.align || 'center'} onChange={(v) => set({ align: v })} options={[{ value: 'left', label: 'Kiri' }, { value: 'center', label: 'Tengah' }, { value: 'right', label: 'Kanan' }]} />
      <Toggle label="Lebar penuh" value={!!p.full} onChange={(v) => set({ full: v })} />
    </>
  );
}

function CoordinatesSettings({ w, set }: SettingsProps) {
  return <Seg label="Format" value={w.props.format || 'dd'} onChange={(v) => set({ format: v })} options={[{ value: 'dd', label: 'Desimal' }, { value: 'dms', label: 'DMS' }]} />;
}

// ---------------------------------------------------------------- renderers

const VIEWS: Record<WidgetType, { View: WidgetDef['View']; Settings?: WidgetDef['Settings'] }> = {
  // Map
  map: { View: MapWidget, Settings: MapSettings },
  legend: { View: LegendWidget },
  layers: { View: LayersWidget },
  basemap: { View: BasemapWidget, Settings: BasemapSettings },
  search: { View: SearchWidget, Settings: SearchSettings },
  bookmarks: { View: BookmarksWidget, Settings: BookmarkSettings },
  coordinates: { View: CoordinatesWidget, Settings: CoordinatesSettings },
  // Data
  table: { View: TableWidget, Settings: TableSettings },
  details: { View: DetailsWidget, Settings: DetailsSettings },
  list: { View: ListWidget, Settings: ListSettings },
  filter: { View: FilterWidget, Settings: FilterSettings },
  editor: { View: EditorWidget, Settings: EditorSettings },
  export: { View: ExportWidget, Settings: ExportSettings },
  // Charts
  chart: { View: ChartWidget, Settings: ChartSettings },
  kpi: { View: KpiWidget, Settings: KpiSettings },
  gauge: { View: GaugeWidget, Settings: GaugeSettings },
  // Content
  text: { View: TextWidget, Settings: TextSettings },
  image: { View: ImageWidget, Settings: ImageSettings },
  embed: { View: EmbedWidget, Settings: EmbedSettings },
  button: { View: ButtonWidget, Settings: ButtonSettings },
  divider: { View: DividerWidget, Settings: ({ w, set }) => <Text label="Label" value={w.props.label} onChange={(v) => set({ label: v })} /> },
};

export const WIDGET_LIST: WidgetDef[] = CATALOG_LIST.map((m) => ({ ...m, ...VIEWS[m.type] }));
export const WIDGETS: Record<WidgetType, WidgetDef> = Object.fromEntries(WIDGET_LIST.map((d) => [d.type, d])) as Record<WidgetType, WidgetDef>;
