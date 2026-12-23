// Widget registry: catalog metadata + renderer and settings panel per type.
import { useEffect, useState, type ComponentType } from 'react'
import { Crosshair, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { BASEMAPS } from '../../services/basemaps'
import { searchAssets } from '../../services/api'
import type { PortalAsset } from '../../types/portal'
// Map Studio legend (lg-*) and pop-up (fp-*) styles, used by linked maps.
import '../../styles/layer-panel.css'
import {
  AGG_OPTIONS,
  Color,
  FieldPick,
  FieldsPick,
  Num,
  Pick,
  Section,
  Seg,
  SourcePick,
  Text,
  Toggle
} from '../controls'
import { useAppData } from '../data'
import { PALETTES } from '../palette'
import type { AppConfig, WidgetConfig, WidgetProps, WidgetType } from '../types'
import { CATALOG_LIST, type WidgetMeta } from './catalog'
import { CHART_KINDS, ChartWidget, GaugeWidget, KPI_ICONS, KpiWidget } from './charts'
import { ButtonWidget, DividerWidget, EmbedWidget, ImageWidget, TextWidget } from './content'
import {
  DetailsWidget,
  EditorWidget,
  ExportWidget,
  FilterWidget,
  ListWidget,
  TableWidget
} from './data'
import {
  BasemapWidget,
  BookmarksWidget,
  CoordinatesWidget,
  LayersWidget,
  LegendWidget,
  MapWidget,
  SearchWidget,
  type BookmarkItem,
  type MapSourceCfg
} from './map'
import { tx } from '../../i18n'

export { CATEGORIES, type WidgetCategory } from './catalog'

export interface SettingsProps {
  w: WidgetConfig
  set: (patch: WidgetProps) => void
  app: AppConfig
}

export interface WidgetDef extends WidgetMeta {
  View: ComponentType<{ w: WidgetConfig }>
  Settings?: ComponentType<SettingsProps>
}

// ---------------------------------------------------------------- settings panels

function MapSettings({ w, set }: SettingsProps) {
  const p = w.props
  const sources: MapSourceCfg[] = p.sources ?? []
  const { map } = useAppData()
  const palette = PALETTES.light
  const tools = p.tools ?? {}
  const [maps, setMaps] = useState<PortalAsset[]>([])
  useEffect(() => {
    if (!p.mapId && p.layerSource !== 'map') return
    searchAssets({ type: 'map', limit: 200, sort: 'title' })
      .then((r) => setMaps(r.items))
      .catch(() => setMaps([]))
  }, [p.mapId, p.layerSource])
  const fromMap = !!p.mapId || p.layerSource === 'map'
  return (
    <>
      <Section title={tx('Layer', 'Layers')}>
        <Pick
          label={tx('Sumber layer', 'Layer source')}
          value={fromMap ? 'map' : 'manual'}
          onChange={(v) =>
            set(v === 'map' ? { layerSource: 'map' } : { layerSource: 'manual', mapId: undefined })
          }
          options={[
            { value: 'manual', label: tx('Dataset manual', 'Manual datasets') },
            { value: 'map', label: tx('Peta tersimpan', 'Saved map') }
          ]}
        />
        {fromMap && (
          <Pick
            label={tx('Peta', 'Map')}
            value={p.mapId ?? ''}
            onChange={(v) => set({ mapId: v || undefined })}
            hint={
              p.mapId && (
                <a href={`/apps/map-studio?asset=${p.mapId}`} target="_blank" rel="noreferrer">
                  <ExternalLink size={12} strokeWidth={1.75} />{' '}
                  {tx('Buka di Map Studio', 'Open in Map Studio')}
                </a>
              )
            }
            options={[
              { value: '', label: tx('— pilih peta —', '— choose map —') },
              ...maps.map((m) => ({ value: m.id, label: m.title })),
              ...(p.mapId && !maps.some((m) => m.id === p.mapId)
                ? [{ value: p.mapId, label: tx('(peta tidak tersedia)', '(map unavailable)') }]
                : [])
            ]}
          />
        )}
        {!fromMap &&
          sources.map((s, i) => (
            <div key={i} className="ab-src-row">
              <input
                type="color"
                value={s.color}
                onChange={(e) =>
                  set({
                    sources: sources.map((x, j) => (j === i ? { ...x, color: e.target.value } : x))
                  })
                }
              />
              <div className="grow">
                <SourcePick
                  label={`Layer ${i + 1}`}
                  value={s.id}
                  onChange={(v) =>
                    set({ sources: sources.map((x, j) => (j === i ? { ...x, id: v } : x)) })
                  }
                />
              </div>
              <button
                className="ab-mini"
                title={tx('Hapus layer', 'Remove layer')}
                onClick={() => set({ sources: sources.filter((_, j) => j !== i) })}
              >
                <Trash2 size={14} strokeWidth={1.75} />
              </button>
            </div>
          ))}
        {!fromMap && (
          <button
            className="gh-btn ghost small"
            onClick={() =>
              set({
                sources: [...sources, { id: '', color: palette[sources.length % palette.length] }]
              })
            }
          >
            <Plus size={14} strokeWidth={1.75} /> {tx('Tambah layer', 'Add layer')}
          </button>
        )}
      </Section>
      <Section title={tx('Peta dasar', 'Basemap')}>
        <Pick
          label="Basemap"
          value={p.basemap || 'auto'}
          onChange={(v) => set({ basemap: v })}
          options={[
            {
              value: 'auto',
              label: p.mapId
                ? tx('Ikuti peta', 'Follow the map')
                : tx('Otomatis mengikuti tema', 'Follow theme automatically')
            },
            ...BASEMAPS.filter((b) => b.id !== 'offline-grid').map((b) => ({
              value: b.id,
              label: b.name
            }))
          ]}
        />
      </Section>
      <Section title={tx('Tampilan awal', 'Initial view')}>
        <div className="ab-inline">
          <button
            className="gh-btn ghost small"
            onClick={() => map() && set({ initialView: map()!.getView() })}
            disabled={!map()}
          >
            <Crosshair size={14} strokeWidth={1.75} />{' '}
            {tx('Pakai tampilan saat ini', 'Use current view')}
          </button>
          {p.initialView && (
            <button className="gh-btn ghost small" onClick={() => set({ initialView: undefined })}>
              {tx('Paskan ke data', 'Fit to data')}
            </button>
          )}
        </div>
        <span className="ab-field-hint">
          {p.initialView
            ? tx('Pusat {c} · zoom {z}', 'Center {c} · zoom {z}', {
                c: p.initialView.center.join(', '),
                z: p.initialView.zoom
              })
            : tx(
                'Peta menyesuaikan ke data layer pertama. Gunakan mode Pratinjau untuk menggeser peta.',
                "The map fits the first layer's data. Use Preview mode to pan the map."
              )}
        </span>
      </Section>
      <Section title={tx('Alat', 'Tools')}>
        <Toggle
          label={tx('Zoom & kompas', 'Zoom & compass')}
          value={tools.zoom !== false}
          onChange={(v) => set({ tools: { ...tools, zoom: v } })}
        />
        <Toggle
          label={tx('Skala', 'Scale')}
          value={tools.scale !== false}
          onChange={(v) => set({ tools: { ...tools, scale: v } })}
        />
        <Toggle
          label={tx('Lokasi saya', 'My location')}
          value={!!tools.locate}
          onChange={(v) => set({ tools: { ...tools, locate: v } })}
        />
        <Toggle
          label={tx('Layar penuh', 'Fullscreen')}
          value={!!tools.fullscreen}
          onChange={(v) => set({ tools: { ...tools, fullscreen: v } })}
        />
        <Toggle
          label={tx('Ukur jarak', 'Measure distance')}
          value={!!tools.measure}
          onChange={(v) => set({ tools: { ...tools, measure: v } })}
        />
        <Toggle
          label={tx('Gestur kooperatif', 'Cooperative gestures')}
          hint={tx(
            'Ctrl + scroll untuk zoom (cocok untuk halaman panjang)',
            'Ctrl + scroll to zoom (good for long pages)'
          )}
          value={!!p.cooperative}
          onChange={(v) => set({ cooperative: v })}
        />
      </Section>
    </>
  )
}

function SourceOnly({ w, set }: SettingsProps) {
  return <SourcePick value={w.props.source} onChange={(v) => set({ source: v })} />
}

function FollowMap({ w, set }: SettingsProps) {
  return (
    <Toggle
      label={tx('Ikuti luasan peta', 'Follow map extent')}
      hint={tx(
        'Hanya hitung fitur yang terlihat di peta',
        'Only count features visible on the map'
      )}
      value={!!w.props.followMap}
      onChange={(v) => set({ followMap: v })}
    />
  )
}

function SearchSettings(props: SettingsProps) {
  const { w, set } = props
  return (
    <>
      <SourceOnly {...props} />
      <FieldPick
        source={w.props.source}
        label={tx('Kolom label hasil', 'Result label field')}
        value={w.props.labelField}
        onChange={(v) => set({ labelField: v })}
        emptyLabel={tx('— otomatis —', '— automatic —')}
      />
      <FieldsPick
        source={w.props.source}
        label={tx('Kolom yang dicari', 'Fields to search')}
        value={w.props.fields ?? []}
        onChange={(v) => set({ fields: v })}
        hint={tx('Kosong = semua kolom teks', 'Empty = all text fields')}
      />
      <Text
        label="Placeholder"
        value={w.props.placeholder}
        onChange={(v) => set({ placeholder: v })}
      />
    </>
  )
}

function BookmarkSettings({ w, set }: SettingsProps) {
  const { map } = useAppData()
  const items: BookmarkItem[] = w.props.items ?? []
  return (
    <>
      <Section title={tx('Penanda', 'Bookmarks')}>
        {items.map((b, i) => (
          <div key={i} className="ab-src-row">
            <input
              className="ab-input"
              value={b.name}
              onChange={(e) =>
                set({ items: items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })
              }
            />
            <button
              className="ab-mini"
              title={tx('Hapus', 'Remove')}
              onClick={() => set({ items: items.filter((_, j) => j !== i) })}
            >
              <Trash2 size={14} strokeWidth={1.75} />
            </button>
          </div>
        ))}
        <button
          className="gh-btn ghost small"
          disabled={!map()}
          onClick={() =>
            map() &&
            set({
              items: [
                ...items,
                {
                  name: tx('Penanda {n}', 'Bookmark {n}', { n: items.length + 1 }),
                  view: map()!.getView()
                }
              ]
            })
          }
        >
          <Plus size={14} strokeWidth={1.75} />{' '}
          {tx('Simpan tampilan peta saat ini', 'Save current map view')}
        </button>
        <span className="ab-field-hint">
          {tx(
            'Geser peta di mode Pratinjau, lalu kembali ke mode Desain untuk menyimpan.',
            'Pan the map in Preview mode, then switch back to Design mode to save.'
          )}
        </span>
      </Section>
      <Seg
        label={tx('Tata letak', 'Layout')}
        value={w.props.layout || 'column'}
        onChange={(v) => set({ layout: v })}
        options={[
          { value: 'column', label: tx('Kolom', 'Column') },
          { value: 'row', label: tx('Baris', 'Row') }
        ]}
      />
    </>
  )
}

function BasemapSettings({ w, set }: SettingsProps) {
  const sel: string[] = w.props.basemaps ?? []
  return (
    <div className="ab-field">
      <span className="ab-field-label">{tx('Basemap yang ditampilkan', 'Basemaps shown')}</span>
      <div className="ab-chips">
        {BASEMAPS.filter((b) => b.id !== 'offline-grid').map((b) => (
          <button
            key={b.id}
            className={sel.includes(b.id) ? 'on' : ''}
            onClick={() =>
              set({ basemaps: sel.includes(b.id) ? sel.filter((x) => x !== b.id) : [...sel, b.id] })
            }
          >
            {b.name.replace('OpenFreeMap ', '')}
          </button>
        ))}
      </div>
      <span className="ab-field-hint">{tx('Kosong = semua basemap', 'Empty = all basemaps')}</span>
    </div>
  )
}

function TableSettings(props: SettingsProps) {
  const { w, set } = props
  return (
    <>
      <SourceOnly {...props} />
      <FieldsPick
        source={w.props.source}
        value={w.props.fields ?? []}
        onChange={(v) => set({ fields: v })}
      />
      <Toggle
        label={tx('Kotak pencarian', 'Search box')}
        value={w.props.search !== false}
        onChange={(v) => set({ search: v })}
      />
      <Num
        label={tx('Baris per halaman', 'Rows per page')}
        value={w.props.pageSize ?? 10}
        min={5}
        max={500}
        onChange={(v) => set({ pageSize: v ?? 10 })}
      />
      <FollowMap {...props} />
    </>
  )
}

function DetailsSettings({ w, set }: SettingsProps) {
  return (
    <>
      <SourcePick
        label={tx('Sumber data (opsional)', 'Data source (optional)')}
        value={w.props.source}
        onChange={(v) => set({ source: v })}
      />
      <span className="ab-field-hint">
        {tx(
          'Kosong = tampilkan fitur terpilih dari dataset mana pun.',
          'Empty = show the selected feature from any dataset.'
        )}
      </span>
      {w.props.source && (
        <>
          <FieldPick
            source={w.props.source}
            label={tx('Kolom judul', 'Title field')}
            value={w.props.titleField}
            onChange={(v) => set({ titleField: v })}
          />
          <FieldsPick
            source={w.props.source}
            value={w.props.fields ?? []}
            onChange={(v) => set({ fields: v })}
          />
        </>
      )}
    </>
  )
}

function ListSettings(props: SettingsProps) {
  const { w, set } = props
  const s = w.props.source
  return (
    <>
      <SourceOnly {...props} />
      <FieldPick
        source={s}
        label={tx('Judul', 'Title')}
        value={w.props.titleField}
        onChange={(v) => set({ titleField: v })}
        emptyLabel={tx('— otomatis —', '— automatic —')}
      />
      <FieldPick
        source={s}
        label={tx('Subjudul', 'Subtitle')}
        value={w.props.subtitleField}
        onChange={(v) => set({ subtitleField: v })}
      />
      <FieldPick
        source={s}
        label={tx('Lencana', 'Badge')}
        value={w.props.badgeField}
        onChange={(v) => set({ badgeField: v })}
      />
      <FieldPick
        source={s}
        label={tx('Urutkan menurut', 'Sort by')}
        value={w.props.sortField}
        onChange={(v) => set({ sortField: v })}
      />
      <Seg
        label={tx('Arah', 'Direction')}
        value={w.props.sortDir || 'asc'}
        onChange={(v) => set({ sortDir: v })}
        options={[
          { value: 'asc', label: tx('Naik', 'Ascending') },
          { value: 'desc', label: tx('Turun', 'Descending') }
        ]}
      />
      <FollowMap {...props} />
    </>
  )
}

function FilterSettings(props: SettingsProps) {
  const { w, set } = props
  return (
    <>
      <SourceOnly {...props} />
      <FieldPick
        source={w.props.source}
        label={tx('Kolom', 'Field')}
        value={w.props.field}
        onChange={(v) => set({ field: v })}
        allowEmpty={false}
      />
      <Pick
        label={tx('Tampilan', 'Display')}
        value={w.props.mode || 'auto'}
        onChange={(v) => set({ mode: v })}
        options={[
          { value: 'auto', label: tx('Otomatis', 'Automatic') },
          { value: 'chips', label: tx('Chip', 'Chips') },
          { value: 'dropdown', label: 'Dropdown' },
          { value: 'range', label: tx('Rentang angka', 'Number range') },
          { value: 'date', label: tx('Rentang tanggal', 'Date range') },
          { value: 'text', label: tx('Teks bebas', 'Free text') }
        ]}
      />
      <Toggle
        label={tx('Boleh pilih lebih dari satu', 'Allow multiple selection')}
        value={w.props.multiple !== false}
        onChange={(v) => set({ multiple: v })}
      />
    </>
  )
}

function EditorSettings(props: SettingsProps) {
  const { w, set } = props
  return (
    <>
      <SourceOnly {...props} />
      <FieldsPick
        source={w.props.source}
        label={tx('Kolom yang dapat diedit', 'Editable fields')}
        value={w.props.fields ?? []}
        onChange={(v) => set({ fields: v })}
      />
      <Toggle
        label={tx('Izinkan tambah titik', 'Allow adding points')}
        value={w.props.allowAdd !== false}
        onChange={(v) => set({ allowAdd: v })}
      />
      <Toggle
        label={tx('Izinkan hapus', 'Allow deleting')}
        value={w.props.allowDelete !== false}
        onChange={(v) => set({ allowDelete: v })}
      />
      <span className="ab-field-hint">
        {tx(
          'Penyimpanan tetap tunduk pada izin dan kebijakan baris/kolom dataset.',
          "Saving still follows the dataset's permissions and row/column policies."
        )}
      </span>
    </>
  )
}

function ExportSettings(props: SettingsProps) {
  const { w, set } = props
  return (
    <>
      <SourceOnly {...props} />
      <Toggle label="CSV" value={w.props.csv !== false} onChange={(v) => set({ csv: v })} />
      <Toggle
        label="GeoJSON"
        value={w.props.geojson !== false}
        onChange={(v) => set({ geojson: v })}
      />
      <FollowMap {...props} />
    </>
  )
}

function ChartSettings(props: SettingsProps) {
  const { w, set } = props
  const p = w.props
  const s = p.source
  const k = p.kind || 'bar'
  const xy = k === 'scatter'
  const hist = k === 'histogram'
  return (
    <>
      <SourceOnly {...props} />
      <Pick
        label={tx('Jenis grafik', 'Chart type')}
        value={k}
        onChange={(v) => set({ kind: v })}
        options={CHART_KINDS.map((c) => ({ value: c.value, label: c.label }))}
      />
      {xy ? (
        <>
          <FieldPick
            source={s}
            label={tx('Sumbu X', 'X axis')}
            value={p.xField}
            onChange={(v) => set({ xField: v })}
            types={['number']}
            allowEmpty={false}
          />
          <FieldPick
            source={s}
            label={tx('Sumbu Y', 'Y axis')}
            value={p.yField}
            onChange={(v) => set({ yField: v })}
            types={['number']}
            allowEmpty={false}
          />
          <FieldPick
            source={s}
            label={tx('Kelompokkan warna', 'Color by')}
            value={p.seriesField}
            onChange={(v) => set({ seriesField: v })}
          />
        </>
      ) : hist ? (
        <>
          <FieldPick
            source={s}
            label={tx('Kolom angka', 'Number field')}
            value={p.valueField}
            onChange={(v) => set({ valueField: v })}
            types={['number']}
            allowEmpty={false}
          />
          <Num
            label={tx('Jumlah kelas', 'Number of bins')}
            value={p.bins ?? 10}
            min={2}
            max={60}
            onChange={(v) => set({ bins: v })}
          />
        </>
      ) : (
        <>
          <FieldPick
            source={s}
            label={tx('Kategori', 'Category')}
            value={p.category}
            onChange={(v) => set({ category: v })}
            allowEmpty={false}
          />
          <Pick
            label={tx('Agregasi', 'Aggregation')}
            value={p.agg || 'count'}
            onChange={(v) => set({ agg: v })}
            options={AGG_OPTIONS.map((a) => ({ ...a }))}
          />
          {p.agg && p.agg !== 'count' && (
            <FieldPick
              source={s}
              label={tx('Kolom nilai', 'Value field')}
              value={p.valueField}
              onChange={(v) => set({ valueField: v })}
              types={p.agg === 'distinct' ? undefined : ['number']}
            />
          )}
          {['bar', 'hbar', 'line', 'area', 'heatmap', 'radar'].includes(k) && (
            <FieldPick
              source={s}
              label={
                k === 'heatmap'
                  ? tx('Sumbu Y (kategori)', 'Y axis (category)')
                  : tx('Pecah per seri', 'Split into series')
              }
              value={p.seriesField}
              onChange={(v) => set({ seriesField: v })}
            />
          )}
          {['bar', 'hbar', 'area'].includes(k) && p.seriesField && (
            <Toggle
              label={tx('Bertumpuk (stacked)', 'Stacked')}
              value={!!p.stacked}
              onChange={(v) => set({ stacked: v })}
            />
          )}
          <Pick
            label={tx('Kelompok tanggal', 'Date grouping')}
            value={p.dateBucket || 'month'}
            onChange={(v) => set({ dateBucket: v })}
            options={[
              { value: 'day', label: tx('Harian', 'Daily') },
              { value: 'month', label: tx('Bulanan', 'Monthly') },
              { value: 'year', label: tx('Tahunan', 'Yearly') }
            ]}
            hint={tx('Dipakai bila kategori berupa tanggal', 'Used when the category is a date')}
          />
          <Pick
            label={tx('Urutan', 'Order')}
            value={p.sort || 'value-desc'}
            onChange={(v) => set({ sort: v })}
            options={[
              { value: 'value-desc', label: tx('Nilai terbesar', 'Largest value') },
              { value: 'value-asc', label: tx('Nilai terkecil', 'Smallest value') },
              { value: 'label', label: tx('Label A–Z', tx('Label A–Z', 'Label A–Z')) }
            ]}
          />
          <Num
            label={tx(
              'Batas kategori (sisanya ‘Lainnya’)',
              'Category limit (rest goes to ‘Other’)'
            )}
            value={p.limit ?? 12}
            min={0}
            max={100}
            onChange={(v) => set({ limit: v })}
          />
        </>
      )}
      <Section title={tx('Tampilan', 'Display')}>
        <Seg
          label={tx('Warna', 'Color')}
          value={p.colorMode || 'accent'}
          onChange={(v) => set({ colorMode: v })}
          options={[
            { value: 'accent', label: tx('Aksen', 'Accent') },
            { value: 'palette', label: tx('Palet', 'Palette') },
            { value: 'mono', label: 'Mono' }
          ]}
        />
        {p.colorMode !== 'palette' && (
          <Color
            label={tx('Warna utama', 'Main color')}
            value={p.color || ''}
            onChange={(v) => set({ color: v })}
          />
        )}
        <Toggle
          label={tx('Label nilai', 'Value labels')}
          value={!!p.labels}
          onChange={(v) => set({ labels: v })}
        />
        <Toggle
          label={tx('Legenda', 'Legend')}
          value={p.legend !== false}
          onChange={(v) => set({ legend: v })}
        />
        {(k === 'line' || k === 'area') && (
          <Toggle
            label={tx('Garis halus', 'Smooth lines')}
            value={p.smooth !== false}
            onChange={(v) => set({ smooth: v })}
          />
        )}
        <Num
          label={tx('Desimal', 'Decimals')}
          value={p.decimals ?? null}
          min={0}
          max={6}
          placeholder={tx('otomatis', 'auto')}
          onChange={(v) => set({ decimals: v })}
        />
      </Section>
      <Section title={tx('Interaksi', 'Interaction')}>
        <Toggle
          label={tx('Klik untuk menyaring (cross-filter)', 'Click to filter (cross-filter)')}
          value={p.crossFilter !== false}
          onChange={(v) => set({ crossFilter: v })}
        />
        <FollowMap {...props} />
      </Section>
    </>
  )
}

function KpiSettings(props: SettingsProps) {
  const { w, set } = props
  const p = w.props
  return (
    <>
      <SourceOnly {...props} />
      <Pick
        label={tx('Agregasi', 'Aggregation')}
        value={p.agg || 'count'}
        onChange={(v) => set({ agg: v })}
        options={AGG_OPTIONS.map((a) => ({ ...a }))}
      />
      {p.agg && p.agg !== 'count' && (
        <FieldPick
          source={p.source}
          label={tx('Kolom', 'Field')}
          value={p.field}
          onChange={(v) => set({ field: v })}
          types={p.agg === 'distinct' ? undefined : ['number']}
        />
      )}
      <Text label="Label" value={p.label} onChange={(v) => set({ label: v })} />
      <div className="ab-grid2">
        <Text
          label={tx('Awalan', 'Prefix')}
          value={p.prefix}
          onChange={(v) => set({ prefix: v })}
          placeholder="Rp "
        />
        <Text
          label={tx('Akhiran', 'Suffix')}
          value={p.suffix}
          onChange={(v) => set({ suffix: v })}
          placeholder=" unit"
        />
      </div>
      <div className="ab-grid2">
        <Num
          label={tx('Desimal', 'Decimals')}
          value={p.decimals ?? null}
          min={0}
          max={6}
          placeholder="auto"
          onChange={(v) => set({ decimals: v })}
        />
        <Num
          label="Target"
          value={p.target ?? null}
          onChange={(v) => set({ target: v })}
          placeholder={tx('opsional', 'optional')}
        />
      </div>
      <Toggle
        label={tx('Angka ringkas (1,2 rb)', 'Compact numbers (1.2K)')}
        value={!!p.compact}
        onChange={(v) => set({ compact: v })}
      />
      <Pick
        label={tx('Ikon', 'Icon')}
        value={p.icon || ''}
        onChange={(v) => set({ icon: v })}
        options={[
          { value: '', label: tx('— tanpa ikon —', '— no icon —') },
          ...Object.keys(KPI_ICONS).map((k) => ({ value: k, label: k }))
        ]}
      />
      <Seg
        label={tx('Perataan', 'Alignment')}
        value={p.align || 'left'}
        onChange={(v) => set({ align: v })}
        options={[
          { value: 'left', label: tx('Kiri', 'Left') },
          { value: 'center', label: tx('Tengah', 'Center') }
        ]}
      />
      <FieldPick
        source={p.source}
        label={tx('Tren (kolom tanggal)', 'Trend (date field)')}
        value={p.trendField}
        onChange={(v) => set({ trendField: v })}
        types={['date']}
      />
      <Text label={tx('Catatan', 'Note')} value={p.note} onChange={(v) => set({ note: v })} />
      <FollowMap {...props} />
    </>
  )
}

function GaugeSettings(props: SettingsProps) {
  const { w, set } = props
  const p = w.props
  return (
    <>
      <SourceOnly {...props} />
      <Pick
        label={tx('Agregasi', 'Aggregation')}
        value={p.agg || 'count'}
        onChange={(v) => set({ agg: v })}
        options={AGG_OPTIONS.map((a) => ({ ...a }))}
      />
      {p.agg && p.agg !== 'count' && (
        <FieldPick
          source={p.source}
          label={tx('Kolom', 'Field')}
          value={p.field}
          onChange={(v) => set({ field: v })}
          types={p.agg === 'distinct' ? undefined : ['number']}
        />
      )}
      <Text label="Label" value={p.label} onChange={(v) => set({ label: v })} />
      <div className="ab-grid2">
        <Num label="Min" value={p.min ?? null} onChange={(v) => set({ min: v })} placeholder="0" />
        <Num
          label={tx('Maks', 'Max')}
          value={p.max ?? null}
          onChange={(v) => set({ max: v })}
          placeholder={tx('otomatis', 'auto')}
        />
      </div>
      <Text label={tx('Akhiran', 'Suffix')} value={p.suffix} onChange={(v) => set({ suffix: v })} />
      <Seg
        label={tx('Bentuk', 'Shape')}
        value={p.style || 'arc'}
        onChange={(v) => set({ style: v })}
        options={[
          { value: 'arc', label: tx('Busur', 'Arc') },
          { value: 'ring', label: tx('Cincin', 'Ring') }
        ]}
      />
      <Color
        label={tx('Warna', 'Color')}
        value={p.color || ''}
        onChange={(v) => set({ color: v })}
      />
      <FollowMap {...props} />
    </>
  )
}

function TextSettings({ w, set }: SettingsProps) {
  return (
    <>
      <Text
        label={tx('Isi (Markdown)', 'Content (Markdown)')}
        multiline
        value={w.props.text}
        onChange={(v) => set({ text: v })}
        hint={tx(
          '# Judul, **tebal**, *miring*, [tautan](https://…), - daftar',
          '# Heading, **bold**, *italic*, [link](https://…), - list'
        )}
      />
      <Seg
        label={tx('Ukuran', 'Size')}
        value={w.props.size || 'md'}
        onChange={(v) => set({ size: v })}
        options={[
          { value: 'sm', label: 'S' },
          { value: 'md', label: 'M' },
          { value: 'lg', label: 'L' },
          { value: 'xl', label: 'XL' }
        ]}
      />
      <Seg
        label={tx('Perataan', 'Alignment')}
        value={w.props.align || 'left'}
        onChange={(v) => set({ align: v })}
        options={[
          { value: 'left', label: tx('Kiri', 'Left') },
          { value: 'center', label: tx('Tengah', 'Center') },
          { value: 'right', label: tx('Kanan', 'Right') }
        ]}
      />
    </>
  )
}

function ImageSettings({ w, set }: SettingsProps) {
  return (
    <>
      <Text
        label={tx('URL gambar', 'Image URL')}
        value={w.props.url}
        onChange={(v) => set({ url: v })}
        placeholder="https://…"
      />
      <Text
        label={tx('Teks alternatif', 'Alt text')}
        value={w.props.alt}
        onChange={(v) => set({ alt: v })}
      />
      <Seg
        label={tx('Penyesuaian', 'Fit')}
        value={w.props.fit || 'cover'}
        onChange={(v) => set({ fit: v })}
        options={[
          { value: 'cover', label: tx('Isi', 'Fill') },
          { value: 'contain', label: tx('Muat', 'Contain') }
        ]}
      />
      <Text
        label={tx('Tautan saat diklik', 'Link on click')}
        value={w.props.link}
        onChange={(v) => set({ link: v })}
        placeholder="https://…"
      />
    </>
  )
}

function EmbedSettings({ w, set }: SettingsProps) {
  return (
    <Text
      label="URL (https)"
      value={w.props.url}
      onChange={(v) => set({ url: v })}
      placeholder="https://…"
      hint={tx(
        'Situs tujuan harus mengizinkan disematkan. Konten berjalan dalam sandbox.',
        'The target site must allow embedding. Content runs in a sandbox.'
      )}
    />
  )
}

function ButtonSettings({ w, set }: SettingsProps) {
  const p = w.props
  return (
    <>
      <Text label="Label" value={p.label} onChange={(v) => set({ label: v })} />
      <Pick
        label={tx('Aksi', 'Action')}
        value={p.action || 'url'}
        onChange={(v) => set({ action: v })}
        options={[
          { value: 'url', label: tx('Buka tautan', 'Open link') },
          { value: 'clear', label: tx('Reset semua filter', 'Reset all filters') },
          { value: 'zoom', label: tx('Perbesar ke semua data', 'Zoom to all data') }
        ]}
      />
      {(p.action || 'url') === 'url' && (
        <>
          <Text
            label="URL"
            value={p.url}
            onChange={(v) => set({ url: v })}
            placeholder="https://…"
          />
          <Toggle
            label={tx('Buka di tab baru', 'Open in new tab')}
            value={p.newTab !== false}
            onChange={(v) => set({ newTab: v })}
          />
        </>
      )}
      <Seg
        label={tx('Gaya', 'Style')}
        value={p.variant || 'primary'}
        onChange={(v) => set({ variant: v })}
        options={[
          { value: 'primary', label: tx('Utama', 'Primary') },
          { value: 'ghost', label: tx('Garis', 'Outline') }
        ]}
      />
      <Seg
        label={tx('Perataan', 'Alignment')}
        value={p.align || 'center'}
        onChange={(v) => set({ align: v })}
        options={[
          { value: 'left', label: tx('Kiri', 'Left') },
          { value: 'center', label: tx('Tengah', 'Center') },
          { value: 'right', label: tx('Kanan', 'Right') }
        ]}
      />
      <Toggle
        label={tx('Lebar penuh', 'Full width')}
        value={!!p.full}
        onChange={(v) => set({ full: v })}
      />
    </>
  )
}

function CoordinatesSettings({ w, set }: SettingsProps) {
  return (
    <Seg
      label="Format"
      value={w.props.format || 'dd'}
      onChange={(v) => set({ format: v })}
      options={[
        { value: 'dd', label: tx('Desimal', 'Decimals') },
        { value: 'dms', label: 'DMS' }
      ]}
    />
  )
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
  divider: {
    View: DividerWidget,
    Settings: ({ w, set }) => (
      <Text label="Label" value={w.props.label} onChange={(v) => set({ label: v })} />
    )
  }
}

// Inherit from the catalog entry (not spread) so its localized label/description/title getters stay live.
export const WIDGET_LIST: WidgetDef[] = CATALOG_LIST.map(
  (m) => Object.assign(Object.create(m) as WidgetMeta, VIEWS[m.type]) as WidgetDef
)
export const WIDGETS: Record<WidgetType, WidgetDef> = Object.fromEntries(
  WIDGET_LIST.map((d) => [d.type, d])
) as Record<WidgetType, WidgetDef>
