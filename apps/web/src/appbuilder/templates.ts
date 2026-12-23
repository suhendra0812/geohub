// App templates. Each builds a full AppConfig bound to the chosen dataset,
// guessing sensible fields (label / category / number / date) from its schema.
import {
  APP_KIND,
  deriveSmall,
  newId,
  type AppConfig,
  type GridLayout,
  type WidgetConfig,
  type WidgetProps,
  type WidgetType
} from './types'
import { CATALOG as WIDGETS } from './widgets/catalog'
import { tx } from '../i18n'

export interface TemplateCtx {
  title: string
  source: string
  /** Saved map to link the Map widget to; `source` is then one of its layer sources. */
  mapId?: string
  f: { label: string; category: string; number: string; date: string }
}

export interface TemplateDef {
  id: string
  name: string
  description: string
  needsData: boolean
  build: (ctx: TemplateCtx) => AppConfig
}

class Builder {
  layout: GridLayout = []
  widgets: Record<string, WidgetConfig> = {}
  constructor(private ctx: TemplateCtx) {}
  add(
    type: WidgetType,
    x: number,
    y: number,
    w: number,
    h: number,
    over: Partial<Omit<WidgetConfig, 'props'>> & { props?: WidgetProps } = {}
  ) {
    const def = WIDGETS[type]
    const id = newId()
    this.widgets[id] = {
      id,
      type,
      title: over.title ?? def.title,
      showTitle: over.showTitle ?? def.showTitle ?? true,
      frame: over.frame ?? def.frame ?? 'card',
      props: {
        ...def.defaults({ source: this.ctx.source, f: this.ctx.f, mapId: this.ctx.mapId }),
        ...(over.props ?? {})
      }
    }
    this.layout.push({ i: id, x, y, w, h, minW: def.size.minW, minH: def.size.minH })
    return this
  }
  done(template: string, header = true, subtitle = ''): AppConfig {
    return {
      kind: APP_KIND,
      version: 1,
      template,
      header: { show: header, title: this.ctx.title, subtitle },
      theme: { mode: 'auto', density: 'comfortable' },
      grid: { rowHeight: 32, gap: 12, maxWidth: null },
      layouts: { lg: this.layout, sm: deriveSmall(this.layout) },
      widgets: this.widgets
    }
  }
}

const sum = (f: TemplateCtx['f']) => (f.number ? { agg: 'sum', field: f.number } : { agg: 'count' })

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'blank',
    name: 'Blank Canvas',
    get description() {
      return tx(
        'Kanvas kosong — susun widget sendiri dengan drag & drop.',
        'Empty canvas — arrange widgets yourself with drag & drop.'
      )
    },
    needsData: false,
    build: (c) => new Builder(c).done('blank')
  },
  {
    id: 'viewer',
    name: 'Map Viewer',
    get description() {
      return tx(
        'Peta penuh dengan pencarian, daftar layer, legenda, dan detail fitur.',
        'Full map with search, layer list, legend and feature details.'
      )
    },
    needsData: true,
    build: (c) =>
      new Builder(c)
        .add('map', 0, 0, 9, 20)
        .add('search', 9, 0, 3, 2, { props: { labelField: c.f.label } })
        .add('layers', 9, 2, 3, 5)
        .add('basemap', 9, 7, 3, 5)
        .add('details', 9, 12, 3, 8, { props: { source: c.source, titleField: c.f.label } })
        .done('viewer')
  },
  {
    id: 'showcase',
    name: 'Showcase Map',
    get description() {
      return tx(
        'Peta naratif: cerita, gambar, dan penanda lokasi di samping peta besar.',
        'Story map: narrative, images and bookmarks beside a large map.'
      )
    },
    needsData: true,
    build: (c) =>
      new Builder(c)
        .add('text', 0, 0, 4, 8, {
          props: {
            text:
              `# ${c.title}\n` +
              tx(
                'Ceritakan konteks peta ini: apa yang ditampilkan, sumber data, dan apa yang perlu diperhatikan pembaca.\n\n- Poin penting pertama\n- Poin penting kedua',
                'Describe the context of this map: what it shows, the data source and what readers should notice.\n\n- First key point\n- Second key point'
              ),
            size: 'md'
          }
        })
        .add('image', 0, 8, 4, 6, { props: { url: '', fit: 'cover' } })
        .add('bookmarks', 0, 14, 4, 5)
        .add('button', 0, 19, 4, 2, {
          props: {
            label: tx('Lihat semua data', 'View all data'),
            action: 'zoom',
            full: true,
            variant: 'ghost'
          }
        })
        .add('map', 4, 0, 8, 21, {
          props: { tools: { zoom: true, scale: true, fullscreen: true } }
        })
        .done('showcase', false)
  },
  {
    id: 'kpi',
    name: 'KPI Dashboard',
    get description() {
      return tx(
        'Deretan indikator utama, grafik komposisi, dan tren.',
        'Row of key indicators, composition charts and trends.'
      )
    },
    needsData: true,
    build: (c) => {
      const b = new Builder(c)
        .add('kpi', 0, 0, 3, 4, {
          props: {
            agg: 'count',
            label: tx('Total fitur', 'Total features'),
            icon: 'hash',
            trendField: c.f.date
          }
        })
        .add('kpi', 3, 0, 3, 4, {
          props: {
            ...sum(c.f),
            label: c.f.number ? `Total ${c.f.number}` : tx('Jumlah data', 'Record count'),
            icon: 'activity',
            compact: true
          }
        })
        .add('kpi', 6, 0, 3, 4, {
          props: c.f.number
            ? {
                agg: 'avg',
                field: c.f.number,
                label: tx('Rata-rata {f}', 'Average {f}', { f: c.f.number }),
                icon: 'gauge'
              }
            : {
                agg: 'distinct',
                field: c.f.category,
                label: c.f.category
                  ? tx('Jumlah {f}', 'Number of {f}', { f: c.f.category })
                  : tx('Jumlah kategori', 'Number of categories'),
                icon: 'chart'
              }
        })
        .add('kpi', 9, 0, 3, 4, {
          props: {
            agg: 'distinct',
            field: c.f.category,
            label: tx('Kategori {f}', 'Categories {f}', { f: c.f.category }).trim(),
            icon: 'pin'
          }
        })
        .add('chart', 0, 4, 7, 9, {
          title: c.f.category
            ? tx('Per {f}', 'By {f}', { f: c.f.category })
            : tx('Distribusi', 'Distribution'),
          props: {
            kind: 'bar',
            ...(c.f.number ? { agg: 'sum', valueField: c.f.number } : {}),
            labels: true
          }
        })
        .add('chart', 7, 4, 5, 9, {
          title: tx('Komposisi', 'Composition'),
          props: { kind: 'donut' }
        })
      if (c.f.date)
        b.add('chart', 0, 13, 12, 8, {
          title: tx('Tren', 'Trend'),
          props: {
            kind: 'area',
            category: c.f.date,
            dateBucket: 'month',
            sort: 'label',
            crossFilter: false
          }
        })
      else b.add('table', 0, 13, 12, 8)
      return b.done('kpi')
    }
  },
  {
    id: 'operations',
    name: 'Operations Dashboard',
    get description() {
      return tx(
        'Pusat operasi: filter, indikator, peta, daftar, grafik, dan detail saling tertaut.',
        'Operations hub: linked filters, indicators, map, list, charts and details.'
      )
    },
    needsData: true,
    build: (c) =>
      new Builder(c)
        .add('filter', 0, 0, 3, 4, { title: c.f.category ? `Filter ${c.f.category}` : 'Filter' })
        .add('kpi', 0, 4, 3, 4, {
          props: {
            agg: 'count',
            label: tx('Fitur terlihat', 'Visible features'),
            icon: 'pin',
            followMap: true
          }
        })
        .add('kpi', 0, 8, 3, 4, {
          props: {
            ...sum(c.f),
            label: c.f.number ? `Total ${c.f.number}` : 'Total',
            icon: 'activity',
            followMap: true,
            compact: true
          }
        })
        .add('list', 0, 12, 3, 10, { props: { followMap: true } })
        .add('map', 3, 0, 6, 15, {
          props: {
            tools: { zoom: true, scale: true, measure: true, fullscreen: true, locate: true }
          }
        })
        .add('table', 3, 15, 6, 7, { props: { followMap: true, pageSize: 10 } })
        .add('chart', 9, 0, 3, 8, {
          title: tx('Komposisi', 'Composition'),
          props: { kind: 'donut', followMap: true, legend: false }
        })
        .add('chart', 9, 8, 3, 7, {
          title: tx('Peringkat', 'Ranking'),
          props: { kind: 'hbar', followMap: true, limit: 8 }
        })
        .add('details', 9, 15, 3, 7, { props: { source: c.source, titleField: c.f.label } })
        .done('operations')
  },
  {
    id: 'editor',
    name: 'Data Editor',
    get description() {
      return tx(
        'Peta dengan formulir edit atribut, tambah titik, dan hapus — sesuai izin dataset.',
        'Map with an attribute edit form, add point and delete — per dataset permissions.'
      )
    },
    needsData: true,
    build: (c) =>
      new Builder(c)
        .add('search', 0, 0, 8, 2, { props: { labelField: c.f.label } })
        .add('map', 0, 2, 8, 18, { props: { tools: { zoom: true, scale: true, locate: true } } })
        .add('editor', 8, 0, 4, 14)
        .add('layers', 8, 14, 4, 6)
        .done('editor')
  },
  {
    id: 'explorer',
    name: 'Data Explorer',
    get description() {
      return tx(
        'Jelajahi data: filter bertingkat, grafik, peta, tabel, dan ekspor.',
        'Explore data: stacked filters, charts, map, table and export.'
      )
    },
    needsData: true,
    build: (c) => {
      const b = new Builder(c).add('filter', 0, 0, 4, 4, {
        title: c.f.category ? `Filter ${c.f.category}` : 'Filter'
      })
      if (c.f.number)
        b.add('filter', 4, 0, 4, 4, {
          title: tx('Rentang {f}', '{f} range', { f: c.f.number }),
          props: { field: c.f.number, mode: 'range' }
        })
      else
        b.add('search', 4, 0, 4, 4, { showTitle: true, frame: 'card', title: tx('Cari', 'Search') })
      return b
        .add('export', 8, 0, 2, 4)
        .add('button', 10, 0, 2, 4, {
          props: {
            label: tx('Reset filter', 'Reset filters'),
            action: 'clear',
            full: true,
            variant: 'ghost'
          }
        })
        .add('chart', 0, 4, 6, 9, {
          props: {
            kind: c.f.number ? 'bar' : 'pie',
            ...(c.f.number ? { agg: 'avg', valueField: c.f.number } : {})
          }
        })
        .add('map', 6, 4, 6, 9)
        .add('table', 0, 13, 12, 9)
        .done('explorer')
    }
  },
  {
    id: 'report',
    name: 'Analytic Report',
    get description() {
      return tx(
        'Laporan analitik satu halaman: narasi, indikator, dan grafik.',
        'One-page analytic report: narrative, indicators and charts.'
      )
    },
    needsData: true,
    build: (c) => {
      const b = new Builder(c)
        .add('text', 0, 0, 12, 3, {
          props: {
            text:
              `# ${c.title}\n` +
              tx(
                'Ringkasan analitik dari data terbaru. Grafik dan angka diperbarui otomatis.',
                'Analytic summary of the latest data. Charts and numbers update automatically.'
              ),
            size: 'lg'
          }
        })
        .add('kpi', 0, 3, 4, 4, {
          props: {
            agg: 'count',
            label: tx('Total fitur', 'Total features'),
            icon: 'hash',
            align: 'center'
          }
        })
        .add('kpi', 4, 3, 4, 4, {
          props: {
            ...sum(c.f),
            label: c.f.number ? `Total ${c.f.number}` : tx('Jumlah', 'Count'),
            icon: 'activity',
            align: 'center',
            compact: true
          }
        })
        .add('gauge', 8, 3, 4, 6, {
          props: c.f.number
            ? {
                agg: 'avg',
                field: c.f.number,
                label: tx('Rata-rata {f}', 'Average {f}', { f: c.f.number })
              }
            : { agg: 'count', label: tx('Fitur', 'Features') }
        })
        .add('divider', 0, 9, 12, 1, { props: { label: tx('Rincian', 'Details') } })
        .add('text', 0, 10, 5, 8, {
          props: {
            text: tx(
              '## Temuan\n- Tulis temuan utama di sini\n- Tambahkan interpretasi grafik di samping\n\n*Sumber: dataset GeoHub*',
              '## Findings\n- Write the key findings here\n- Add an interpretation of the chart alongside\n\n*Source: GeoHub dataset*'
            )
          }
        })
        .add('chart', 5, 10, 7, 8, { props: { kind: 'hbar', labels: true } })
      b.layout.find((l) => b.widgets[l.i].type === 'gauge')!.h = 4
      if (c.f.date)
        b.add('chart', 0, 18, 12, 8, {
          title: tx('Tren waktu', 'Trend over time'),
          props: { kind: 'line', category: c.f.date, sort: 'label', crossFilter: false }
        })
      else b.add('chart', 0, 18, 12, 8, { title: 'Treemap', props: { kind: 'treemap' } })
      return b.done('report', true, tx('Laporan', 'Report'))
    }
  }
]

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0]
