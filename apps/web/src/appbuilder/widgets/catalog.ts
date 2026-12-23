// Widget catalog metadata (no renderers): label, icon, category, default size and props.
// Kept free of chart/map code so the portal gallery and templates stay light.
import {
  AlignLeft,
  BarChart3,
  Bookmark,
  Crosshair,
  Download,
  Filter,
  Gauge,
  Hash,
  Image as ImageIcon,
  Info,
  Layers,
  List,
  ListTree,
  Map as MapIcon,
  Minus,
  MousePointerClick,
  PencilLine,
  Search,
  SquareDashedBottom,
  Table2
} from 'lucide-react'
import type { IconType } from '../../components/ui'
import type { WidgetConfig, WidgetProps, WidgetType } from '../types'
import { PALETTES } from '../palette'
import { tx } from '../../i18n'

/** [Indonesian, English] */
type Bi = [string, string]

/** Object whose listed keys are getters returning the text in the current UI language. */
function localized<T extends object>(base: T, text: Record<string, Bi>): T {
  const props: PropertyDescriptorMap = {}
  for (const [k, [id, en]] of Object.entries(text))
    props[k] = { get: () => tx(id, en), enumerable: true }
  return Object.defineProperties(base, props)
}

export type WidgetCategory = 'map' | 'data' | 'chart' | 'content'
export const CATEGORIES: { id: WidgetCategory; label: string }[] = [
  localized({ id: 'map' as WidgetCategory, label: '' }, { label: ['Peta', 'Map'] }),
  localized({ id: 'data' as WidgetCategory, label: '' }, { label: ['Data', 'Data'] }),
  localized(
    { id: 'chart' as WidgetCategory, label: '' },
    { label: ['Grafik & indikator', 'Charts & indicators'] }
  ),
  localized({ id: 'content' as WidgetCategory, label: '' }, { label: ['Konten', 'Content'] })
]

export interface WidgetMeta {
  type: WidgetType
  label: string
  description: string
  category: WidgetCategory
  icon: IconType
  size: { w: number; h: number; minW?: number; minH?: number }
  title: string
  showTitle?: boolean
  frame?: WidgetConfig['frame']
  /** Default props; `source` is the app's primary dataset when one is known. */
  defaults: (ctx: {
    source: string
    f: { label: string; category: string; number: string; date: string }
    mapId?: string
  }) => WidgetProps
}

export const CATALOG_LIST: WidgetMeta[] = [
  // Map
  localized(
    {
      type: 'map',
      label: '',
      description: '',
      category: 'map',
      icon: MapIcon,
      size: { w: 8, h: 12, minW: 3, minH: 5 },
      title: '',
      showTitle: false,
      defaults: ({ source, mapId }) => ({
        ...(mapId
          ? { mapId, layerSource: 'map', sources: [] }
          : { sources: source ? [{ id: source, color: PALETTES.light[0] }] : [] }),
        basemap: 'auto',
        tools: { zoom: true, scale: true, measure: true }
      })
    },
    {
      label: ['Peta', 'Map'],
      description: [
        'Peta interaktif dengan layer dataset, seleksi, dan alat ukur',
        'Interactive map with dataset layers, selection and measuring'
      ],
      title: ['Peta', 'Map']
    }
  ),
  localized(
    {
      type: 'legend',
      label: '',
      description: '',
      category: 'map',
      icon: ListTree,
      size: { w: 3, h: 4, minW: 2, minH: 2 },
      title: '',
      defaults: () => ({})
    },
    {
      label: ['Legenda', 'Legend'],
      description: [
        'Simbol dan jumlah fitur tiap layer peta',
        'Symbols and feature counts per map layer'
      ],
      title: ['Legenda', 'Legend']
    }
  ),
  localized(
    {
      type: 'layers',
      label: '',
      description: '',
      category: 'map',
      icon: Layers,
      size: { w: 3, h: 5, minW: 2, minH: 2 },
      title: '',
      defaults: () => ({})
    },
    {
      label: ['Daftar layer', 'Layer list'],
      description: ['Nyalakan/matikan dan perbesar ke layer', 'Toggle layers and zoom to them'],
      title: ['Layer', 'Layers']
    }
  ),
  localized(
    {
      type: 'basemap',
      label: '',
      description: '',
      category: 'map',
      icon: SquareDashedBottom,
      size: { w: 3, h: 6, minW: 2, minH: 3 },
      title: '',
      defaults: () => ({})
    },
    {
      label: ['Galeri basemap', 'Basemap gallery'],
      description: ['Ganti peta dasar', 'Switch the basemap'],
      title: ['Basemap', 'Basemap']
    }
  ),
  localized(
    {
      type: 'search',
      label: '',
      description: '',
      category: 'map',
      icon: Search,
      size: { w: 4, h: 2, minW: 2, minH: 2 },
      title: '',
      showTitle: false,
      frame: 'plain',
      defaults: ({ source }) => ({ source })
    },
    {
      label: ['Pencarian', 'Search'],
      description: ['Cari fitur berdasarkan atribut', 'Find features by attribute'],
      title: ['Cari', 'Search']
    }
  ),
  localized(
    {
      type: 'bookmarks',
      label: '',
      description: '',
      category: 'map',
      icon: Bookmark,
      size: { w: 3, h: 4, minW: 2, minH: 2 },
      title: '',
      defaults: () => ({ items: [] })
    },
    {
      label: ['Penanda', 'Bookmarks'],
      description: ['Lompat ke tampilan peta tersimpan', 'Jump to saved map views'],
      title: ['Penanda', 'Bookmarks']
    }
  ),
  localized(
    {
      type: 'coordinates',
      label: '',
      description: '',
      category: 'map',
      icon: Crosshair,
      size: { w: 3, h: 1, minW: 2, minH: 1 },
      title: '',
      showTitle: false,
      frame: 'plain',
      defaults: () => ({ format: 'dd' })
    },
    {
      label: ['Koordinat', 'Coordinates'],
      description: ['Koordinat kursor di peta', 'Cursor coordinates on the map'],
      title: ['Koordinat', 'Coordinates']
    }
  ),
  // Data
  localized(
    {
      type: 'table',
      label: '',
      description: '',
      category: 'data',
      icon: Table2,
      size: { w: 12, h: 8, minW: 3, minH: 4 },
      title: '',
      defaults: ({ source }) => ({ source, search: true, pageSize: 10 })
    },
    {
      label: ['Tabel fitur', 'Feature table'],
      description: [
        'Tabel atribut dengan urut, cari, dan halaman',
        'Attribute table with sort, search and paging'
      ],
      title: ['Tabel atribut', 'Attribute table']
    }
  ),
  localized(
    {
      type: 'details',
      label: '',
      description: '',
      category: 'data',
      icon: Info,
      size: { w: 4, h: 8, minW: 2, minH: 3 },
      title: '',
      defaults: () => ({})
    },
    {
      label: ['Detail fitur', 'Feature details'],
      description: ['Atribut fitur yang dipilih', 'Attributes of the selected feature'],
      title: ['Detail', 'Details']
    }
  ),
  localized(
    {
      type: 'list',
      label: '',
      description: '',
      category: 'data',
      icon: List,
      size: { w: 4, h: 10, minW: 2, minH: 3 },
      title: '',
      defaults: ({ source, f }) => ({ source, titleField: f.label, subtitleField: f.category })
    },
    {
      label: ['Daftar', 'List'],
      description: ['Daftar kartu fitur yang bisa diklik', 'Clickable list of feature cards'],
      title: ['Daftar', 'List']
    }
  ),
  localized(
    {
      type: 'filter',
      label: '',
      description: '',
      category: 'data',
      icon: Filter,
      size: { w: 4, h: 3, minW: 2, minH: 2 },
      title: '',
      defaults: ({ source, f }) => ({ source, field: f.category || f.number, mode: 'auto' })
    },
    {
      label: ['Filter', 'Filter'],
      description: ['Saring semua widget berdasarkan field', 'Filter every widget by a field'],
      title: ['Filter', 'Filter']
    }
  ),
  localized(
    {
      type: 'editor',
      label: '',
      description: '',
      category: 'data',
      icon: PencilLine,
      size: { w: 4, h: 12, minW: 3, minH: 5 },
      title: '',
      defaults: ({ source }) => ({ source, allowAdd: true, allowDelete: true })
    },
    {
      label: ['Editor', 'Editor'],
      description: [
        'Tambah, ubah, dan hapus fitur (sesuai izin)',
        'Add, edit and delete features (per permissions)'
      ],
      title: ['Editor data', 'Data editor']
    }
  ),
  localized(
    {
      type: 'export',
      label: '',
      description: '',
      category: 'data',
      icon: Download,
      size: { w: 3, h: 3, minW: 2, minH: 2 },
      title: '',
      defaults: ({ source }) => ({ source })
    },
    {
      label: ['Ekspor', 'Export'],
      description: [
        'Unduh data tersaring sebagai CSV/GeoJSON',
        'Download filtered data as CSV/GeoJSON'
      ],
      title: ['Unduh data', 'Download data']
    }
  ),
  // Charts
  localized(
    {
      type: 'chart',
      label: '',
      description: '',
      category: 'chart',
      icon: BarChart3,
      size: { w: 6, h: 8, minW: 3, minH: 4 },
      title: '',
      defaults: ({ source, f }) => ({
        source,
        kind: 'bar',
        category: f.category,
        agg: 'count',
        limit: 12,
        legend: true
      })
    },
    {
      label: ['Grafik', 'Chart'],
      description: [
        '13 jenis grafik: batang, garis, area, pai, donat, treemap, heatmap…',
        '13 chart types: bar, line, area, pie, donut, treemap, heatmap…'
      ],
      title: ['Grafik', 'Chart']
    }
  ),
  localized(
    {
      type: 'kpi',
      label: '',
      description: '',
      category: 'chart',
      icon: Hash,
      size: { w: 3, h: 4, minW: 2, minH: 3 },
      title: '',
      showTitle: false,
      defaults: ({ source }) => ({
        source,
        agg: 'count',
        label: tx('Total fitur', 'Total features'),
        icon: 'hash'
      })
    },
    {
      label: ['Indikator (KPI)', 'Indicator (KPI)'],
      description: [
        'Angka ringkas dengan target dan tren',
        'Headline number with target and trend'
      ],
      title: ['Indikator', 'Indicator']
    }
  ),
  localized(
    {
      type: 'gauge',
      label: '',
      description: '',
      category: 'chart',
      icon: Gauge,
      size: { w: 3, h: 6, minW: 2, minH: 4 },
      title: '',
      defaults: ({ source }) => ({ source, agg: 'count', style: 'arc' })
    },
    {
      label: ['Gauge', 'Gauge'],
      description: ['Pengukur progres terhadap nilai maksimum', 'Progress against a maximum value'],
      title: ['Gauge', 'Gauge']
    }
  ),
  // Content
  localized(
    {
      type: 'text',
      label: '',
      description: '',
      category: 'content',
      icon: AlignLeft,
      size: { w: 4, h: 4, minW: 2, minH: 1 },
      title: '',
      showTitle: false,
      defaults: () => ({ text: '## Judul\nTulis deskripsi di sini.', size: 'md' })
    },
    {
      label: ['Teks', 'Text'],
      description: [
        'Judul, paragraf, dan tautan (Markdown)',
        'Headings, paragraphs and links (Markdown)'
      ],
      title: ['Teks', 'Text']
    }
  ),
  localized(
    {
      type: 'image',
      label: '',
      description: '',
      category: 'content',
      icon: ImageIcon,
      size: { w: 4, h: 6, minW: 1, minH: 2 },
      title: '',
      showTitle: false,
      frame: 'plain',
      defaults: () => ({ fit: 'cover' })
    },
    {
      label: ['Gambar', 'Image'],
      description: ['Gambar dari URL', 'Image from a URL'],
      title: ['Gambar', 'Image']
    }
  ),
  localized(
    {
      type: 'embed',
      label: '',
      description: '',
      category: 'content',
      icon: SquareDashedBottom,
      size: { w: 6, h: 8, minW: 2, minH: 3 },
      title: '',
      showTitle: false,
      defaults: () => ({ url: '' })
    },
    {
      label: ['Sematan', 'Embed'],
      description: ['Sematkan halaman web (iframe)', 'Embed a web page (iframe)'],
      title: ['Sematan', 'Embed']
    }
  ),
  localized(
    {
      type: 'button',
      label: '',
      description: '',
      category: 'content',
      icon: MousePointerClick,
      size: { w: 2, h: 2, minW: 1, minH: 1 },
      title: '',
      showTitle: false,
      frame: 'plain',
      defaults: () => ({ label: tx('Reset filter', 'Reset filters'), action: 'clear' })
    },
    {
      label: ['Tombol', 'Button'],
      description: [
        'Tautan atau aksi (reset filter, zoom)',
        'Link or action (reset filters, zoom)'
      ],
      title: ['Tombol', 'Button']
    }
  ),
  localized(
    {
      type: 'divider',
      label: '',
      description: '',
      category: 'content',
      icon: Minus,
      size: { w: 12, h: 1, minW: 1, minH: 1 },
      title: '',
      showTitle: false,
      frame: 'plain',
      defaults: () => ({ label: '' })
    },
    {
      label: ['Pemisah', 'Divider'],
      description: ['Garis pemisah dengan label opsional', 'Divider line with an optional label'],
      title: ['Pemisah', 'Divider']
    }
  )
]

export const CATALOG: Record<WidgetType, WidgetMeta> = Object.fromEntries(
  CATALOG_LIST.map((d) => [d.type, d])
) as Record<WidgetType, WidgetMeta>
