// Widget catalog metadata (no renderers): label, icon, category, default size and props.
// Kept free of chart/map code so the portal gallery and templates stay light.
import { AlignLeft, BarChart3, Bookmark, Crosshair, Download, Filter, Gauge, Hash, Image as ImageIcon, Info, Layers, List, ListTree, Map as MapIcon, Minus, MousePointerClick, PencilLine, Search, SquareDashedBottom, Table2 } from 'lucide-react';
import type { IconType } from '../../components/ui';
import type { WidgetConfig, WidgetProps, WidgetType } from '../types';

export type WidgetCategory = 'map' | 'data' | 'chart' | 'content';
export const CATEGORIES: { id: WidgetCategory; label: string }[] = [
  { id: 'map', label: 'Peta' },
  { id: 'data', label: 'Data' },
  { id: 'chart', label: 'Grafik & indikator' },
  { id: 'content', label: 'Konten' },
];

export interface WidgetMeta {
  type: WidgetType;
  label: string;
  description: string;
  category: WidgetCategory;
  icon: IconType;
  size: { w: number; h: number; minW?: number; minH?: number };
  title: string;
  showTitle?: boolean;
  frame?: WidgetConfig['frame'];
  /** Default props; `source` is the app's primary dataset when one is known. */
  defaults: (ctx: { source: string; f: { label: string; category: string; number: string; date: string } }) => WidgetProps;
}

export const CATALOG_LIST: WidgetMeta[] = [
  // Map
  { type: 'map', label: 'Peta', description: 'Peta interaktif dengan layer dataset, seleksi, dan alat ukur', category: 'map', icon: MapIcon, size: { w: 8, h: 12, minW: 3, minH: 5 }, title: 'Peta', showTitle: false, defaults: ({ source }) => ({ sources: source ? [{ id: source, color: '#2563eb' }] : [], basemap: 'auto', tools: { zoom: true, scale: true, measure: true } }) },
  { type: 'legend', label: 'Legenda', description: 'Simbol dan jumlah fitur tiap layer peta', category: 'map', icon: ListTree, size: { w: 3, h: 4, minW: 2, minH: 2 }, title: 'Legenda', defaults: () => ({}) },
  { type: 'layers', label: 'Daftar layer', description: 'Nyalakan/matikan dan perbesar ke layer', category: 'map', icon: Layers, size: { w: 3, h: 5, minW: 2, minH: 2 }, title: 'Layer', defaults: () => ({}) },
  { type: 'basemap', label: 'Galeri basemap', description: 'Ganti peta dasar', category: 'map', icon: SquareDashedBottom, size: { w: 3, h: 6, minW: 2, minH: 3 }, title: 'Basemap', defaults: () => ({}) },
  { type: 'search', label: 'Pencarian', description: 'Cari fitur berdasarkan atribut', category: 'map', icon: Search, size: { w: 4, h: 2, minW: 2, minH: 2 }, title: 'Cari', showTitle: false, frame: 'plain', defaults: ({ source }) => ({ source }) },
  { type: 'bookmarks', label: 'Penanda', description: 'Lompat ke tampilan peta tersimpan', category: 'map', icon: Bookmark, size: { w: 3, h: 4, minW: 2, minH: 2 }, title: 'Penanda', defaults: () => ({ items: [] }) },
  { type: 'coordinates', label: 'Koordinat', description: 'Koordinat kursor di peta', category: 'map', icon: Crosshair, size: { w: 3, h: 1, minW: 2, minH: 1 }, title: 'Koordinat', showTitle: false, frame: 'plain', defaults: () => ({ format: 'dd' }) },
  // Data
  { type: 'table', label: 'Tabel fitur', description: 'Tabel atribut dengan urut, cari, dan halaman', category: 'data', icon: Table2, size: { w: 12, h: 8, minW: 3, minH: 4 }, title: 'Tabel atribut', defaults: ({ source }) => ({ source, search: true, pageSize: 50 }) },
  { type: 'details', label: 'Detail fitur', description: 'Atribut fitur yang dipilih', category: 'data', icon: Info, size: { w: 4, h: 8, minW: 2, minH: 3 }, title: 'Detail', defaults: () => ({}) },
  { type: 'list', label: 'Daftar', description: 'Daftar kartu fitur yang bisa diklik', category: 'data', icon: List, size: { w: 4, h: 10, minW: 2, minH: 3 }, title: 'Daftar', defaults: ({ source, f }) => ({ source, titleField: f.label, subtitleField: f.category }) },
  { type: 'filter', label: 'Filter', description: 'Saring semua widget berdasarkan field', category: 'data', icon: Filter, size: { w: 4, h: 3, minW: 2, minH: 2 }, title: 'Filter', defaults: ({ source, f }) => ({ source, field: f.category || f.number, mode: 'auto' }) },
  { type: 'editor', label: 'Editor', description: 'Tambah, ubah, dan hapus fitur (sesuai izin)', category: 'data', icon: PencilLine, size: { w: 4, h: 12, minW: 3, minH: 5 }, title: 'Editor data', defaults: ({ source }) => ({ source, allowAdd: true, allowDelete: true }) },
  { type: 'export', label: 'Ekspor', description: 'Unduh data tersaring sebagai CSV/GeoJSON', category: 'data', icon: Download, size: { w: 3, h: 3, minW: 2, minH: 2 }, title: 'Unduh data', defaults: ({ source }) => ({ source }) },
  // Charts
  { type: 'chart', label: 'Grafik', description: '13 jenis grafik: batang, garis, area, pai, donat, treemap, heatmap…', category: 'chart', icon: BarChart3, size: { w: 6, h: 8, minW: 3, minH: 4 }, title: 'Grafik', defaults: ({ source, f }) => ({ source, kind: 'bar', category: f.category, agg: 'count', limit: 12, legend: true }) },
  { type: 'kpi', label: 'Indikator (KPI)', description: 'Angka ringkas dengan target dan tren', category: 'chart', icon: Hash, size: { w: 3, h: 4, minW: 2, minH: 3 }, title: 'Indikator', showTitle: false, defaults: ({ source }) => ({ source, agg: 'count', label: 'Total fitur', icon: 'hash' }) },
  { type: 'gauge', label: 'Gauge', description: 'Pengukur progres terhadap nilai maksimum', category: 'chart', icon: Gauge, size: { w: 3, h: 6, minW: 2, minH: 4 }, title: 'Gauge', defaults: ({ source }) => ({ source, agg: 'count', style: 'arc' }) },
  // Content
  { type: 'text', label: 'Teks', description: 'Judul, paragraf, dan tautan (Markdown)', category: 'content', icon: AlignLeft, size: { w: 4, h: 4, minW: 2, minH: 1 }, title: 'Teks', showTitle: false, defaults: () => ({ text: '## Judul\nTulis deskripsi di sini.', size: 'md' }) },
  { type: 'image', label: 'Gambar', description: 'Gambar dari URL', category: 'content', icon: ImageIcon, size: { w: 4, h: 6, minW: 1, minH: 2 }, title: 'Gambar', showTitle: false, frame: 'plain', defaults: () => ({ fit: 'cover' }) },
  { type: 'embed', label: 'Sematan', description: 'Sematkan halaman web (iframe)', category: 'content', icon: SquareDashedBottom, size: { w: 6, h: 8, minW: 2, minH: 3 }, title: 'Sematan', showTitle: false, defaults: () => ({ url: '' }) },
  { type: 'button', label: 'Tombol', description: 'Tautan atau aksi (reset filter, zoom)', category: 'content', icon: MousePointerClick, size: { w: 2, h: 2, minW: 1, minH: 1 }, title: 'Tombol', showTitle: false, frame: 'plain', defaults: () => ({ label: 'Reset filter', action: 'clear' }) },
  { type: 'divider', label: 'Pemisah', description: 'Garis pemisah dengan label opsional', category: 'content', icon: Minus, size: { w: 12, h: 1, minW: 1, minH: 1 }, title: 'Pemisah', showTitle: false, frame: 'plain', defaults: () => ({ label: '' }) },
];

export const CATALOG: Record<WidgetType, WidgetMeta> = Object.fromEntries(CATALOG_LIST.map((d) => [d.type, d])) as Record<WidgetType, WidgetMeta>;
