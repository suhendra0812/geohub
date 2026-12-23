// Chart, KPI and Gauge widgets (Apache ECharts). Charts aggregate client-side
// over the policy-filtered rows the API returned, and can cross-filter the app.
import { useMemo } from 'react'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  Droplets,
  Flame,
  Gauge as GaugeIcon,
  Hash,
  Leaf,
  MapPin,
  Percent,
  Ruler,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { useTheme } from '../../theme'
import { EChart, tokens, type EChartsOption } from '../EChart'
import { PALETTES } from '../palette'
import {
  EMPTY_LABEL,
  OTHER_LABEL,
  aggregate,
  formatNumber,
  groupRows,
  useAppData,
  useRows,
  type Feature,
  type FieldInfo
} from '../data'
import type { Agg, WidgetConfig, WidgetProps } from '../types'
import { tx } from '../../i18n'

export const CHART_KINDS = [
  {
    value: 'bar',
    get label() {
      return tx('Batang', 'Bar')
    }
  },
  {
    value: 'hbar',
    get label() {
      return tx('Batang horizontal', 'Horizontal bar')
    }
  },
  {
    value: 'line',
    get label() {
      return tx('Garis', 'Line')
    }
  },
  {
    value: 'area',
    get label() {
      return tx('Area', 'Area')
    }
  },
  {
    value: 'pie',
    get label() {
      return tx('Pai', 'Pie')
    }
  },
  {
    value: 'donut',
    get label() {
      return tx('Donat', 'Donut')
    }
  },
  {
    value: 'rose',
    get label() {
      return tx('Nightingale (rose)', 'Nightingale (rose)')
    }
  },
  {
    value: 'funnel',
    get label() {
      return tx('Corong', 'Funnel')
    }
  },
  {
    value: 'treemap',
    get label() {
      return tx('Treemap', 'Treemap')
    }
  },
  {
    value: 'scatter',
    get label() {
      return tx('Sebar (scatter)', 'Scatter')
    }
  },
  {
    value: 'histogram',
    get label() {
      return tx('Histogram', 'Histogram')
    }
  },
  {
    value: 'heatmap',
    get label() {
      return tx('Heatmap', 'Heatmap')
    }
  },
  {
    value: 'radar',
    get label() {
      return tx('Radar', 'Radar')
    }
  }
] as const
export type ChartKind = (typeof CHART_KINDS)[number]['value']

export const KPI_ICONS: Record<string, LucideIcon> = {
  hash: Hash,
  activity: Activity,
  chart: BarChart3,
  pin: MapPin,
  users: Users,
  building: Building2,
  check: CheckCircle2,
  alert: AlertTriangle,
  water: Droplets,
  fire: Flame,
  leaf: Leaf,
  zap: Zap,
  wallet: Wallet,
  percent: Percent,
  ruler: Ruler,
  gauge: GaugeIcon
}

interface Bucket {
  name: string
  value: number
}

function buckets(rows: Feature[], p: WidgetProps, fields: FieldInfo[]): Bucket[] {
  const isDate = fields.find((f) => f.name === p.category)?.type === 'date'
  const g = groupRows(rows, p.category, isDate ? p.dateBucket || 'month' : undefined)
  let out = [...g.entries()].map(([name, list]) => ({
    name,
    value: aggregate(list, p.agg || 'count', p.valueField)
  }))
  if (isDate) out = out.filter((x) => x.name !== EMPTY_LABEL())
  if (isDate || p.sort === 'label')
    out.sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }))
  else if (p.sort === 'value-asc') out.sort((a, b) => a.value - b.value)
  else out.sort((a, b) => b.value - a.value)
  const limit = p.limit || 0
  if (!isDate && limit > 0 && out.length > limit) {
    const rest = out.slice(limit - 1)
    out = out.slice(0, limit - 1)
    out.push({ name: OTHER_LABEL(), value: rest.reduce((s, x) => s + x.value, 0) })
  }
  return out
}

function alpha(hex: string, a: number) {
  const h = hex.replace('#', '')
  if (h.length !== 6) return hex
  const n = parseInt(h, 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

export function buildChartOption(
  p: WidgetProps,
  rows: Feature[],
  fields: FieldInfo[],
  dark: boolean,
  active: string[]
): EChartsOption {
  const kind: ChartKind = p.kind || 'bar'
  const t = tokens()
  const accent = p.color || t.accent || PALETTES.light[0]
  const mono = p.colorMode === 'mono'
  const palette = mono ? [accent] : dark ? PALETTES.dark : PALETTES.light
  const fmt = (v: number) => formatNumber(v, p.decimals ?? undefined, Math.abs(v) >= 10000)
  const legend = p.legend !== false ? { show: true, type: 'scroll', bottom: 0 } : { show: false }
  const label = !!p.labels
  const dim = (name: string, base: string) =>
    active.length && !active.includes(name) ? alpha(base, 0.25) : base
  const grid = {
    left: 8,
    right: 16,
    top: 16,
    bottom: p.legend !== false && p.seriesField ? 32 : 8,
    containLabel: true
  }
  const tooltipAxis = {
    trigger: 'axis',
    axisPointer: { type: kind === 'line' || kind === 'area' ? 'line' : 'shadow' },
    valueFormatter: (v: number) => fmt(v)
  }

  if (kind === 'scatter') {
    const groups = p.seriesField ? groupRows(rows, p.seriesField) : new Map([['Data', rows]])
    return {
      color: palette,
      grid: { ...grid, bottom: groups.size > 1 ? 32 : 8 },
      tooltip: { trigger: 'item' },
      legend: groups.size > 1 ? legend : { show: false },
      xAxis: { type: 'value', name: p.xField, nameLocation: 'middle', nameGap: 24, scale: true },
      yAxis: { type: 'value', name: p.yField, scale: true },
      dataZoom: [{ type: 'inside' }, { type: 'inside', yAxisIndex: 0 }],
      series: [...groups.entries()].map(([name, list]) => ({
        name,
        type: 'scatter',
        symbolSize: p.symbolSize || 9,
        itemStyle: { opacity: 0.8 },
        data: list
          .map((f) => [Number(f.properties?.[p.xField]), Number(f.properties?.[p.yField])])
          .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
      }))
    }
  }

  if (kind === 'histogram') {
    const vals = rows.map((f) => Number(f.properties?.[p.valueField])).filter(Number.isFinite)
    if (!vals.length) return {}
    const lo = Math.min(...vals)
    const hi = Math.max(...vals)
    const n = Math.max(2, Math.min(p.bins || 10, 60))
    const step = (hi - lo) / n || 1
    const counts = new Array(n).fill(0)
    for (const v of vals) counts[Math.min(n - 1, Math.floor((v - lo) / step))]++
    const cats = counts.map((_, i) => `${fmt(lo + i * step)}–${fmt(lo + (i + 1) * step)}`)
    return {
      color: [accent],
      grid,
      tooltip: tooltipAxis,
      xAxis: { type: 'category', data: cats, axisLabel: { hideOverlap: true } },
      yAxis: { type: 'value' },
      series: [
        {
          type: 'bar',
          data: counts,
          barCategoryGap: '4%',
          itemStyle: { borderRadius: [3, 3, 0, 0] },
          label: { show: label, position: 'top' }
        }
      ]
    }
  }

  if (!p.category) return {}

  if (kind === 'heatmap') {
    if (!p.seriesField) return {}
    const xs = [...groupRows(rows, p.category).keys()].sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true })
    )
    const ys = [...groupRows(rows, p.seriesField).keys()].sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true })
    )
    const data: [number, number, number][] = []
    let max = 0
    for (const [x, list] of groupRows(rows, p.category)) {
      for (const [y, sub] of groupRows(list, p.seriesField)) {
        const v = aggregate(sub, p.agg || 'count', p.valueField)
        max = Math.max(max, v)
        data.push([xs.indexOf(x), ys.indexOf(y), v])
      }
    }
    return {
      grid: { ...grid, bottom: 48 },
      tooltip: { position: 'top' },
      xAxis: { type: 'category', data: xs, splitArea: { show: true } },
      yAxis: { type: 'category', data: ys, splitArea: { show: true } },
      visualMap: {
        min: 0,
        max: max || 1,
        calculable: true,
        orient: 'horizontal',
        left: 'center',
        bottom: 0,
        itemHeight: 120,
        inRange: { color: [alpha(accent, 0.08), accent] },
        textStyle: { color: t.text3 }
      },
      series: [
        {
          type: 'heatmap',
          data,
          label: { show: label, color: t.text },
          emphasis: { itemStyle: { shadowBlur: 8 } }
        }
      ]
    }
  }

  const b = buckets(rows, p, fields)

  if (kind === 'pie' || kind === 'donut' || kind === 'rose') {
    return {
      color: palette,
      tooltip: { trigger: 'item', valueFormatter: (v: number) => fmt(v) },
      legend: p.legend !== false ? { ...legend, orient: 'horizontal' } : { show: false },
      series: [
        {
          type: 'pie',
          radius:
            kind === 'pie' ? ['0%', '70%'] : kind === 'donut' ? ['48%', '72%'] : ['18%', '72%'],
          roseType: kind === 'rose' ? 'area' : undefined,
          center: ['50%', p.legend !== false ? '45%' : '50%'],
          padAngle: kind === 'donut' ? 2 : 0,
          itemStyle: {
            borderRadius: kind === 'pie' ? 0 : 6,
            borderColor: t.surface,
            borderWidth: 2
          },
          label: { show: label, color: t.text2, formatter: '{b}: {d}%' },
          labelLine: { show: label },
          data: b.map((x, i) => ({
            ...x,
            itemStyle: {
              color: dim(
                x.name,
                mono
                  ? alpha(accent, 1 - (i / Math.max(b.length, 1)) * 0.75)
                  : palette[i % palette.length]
              )
            }
          }))
        }
      ]
    }
  }

  if (kind === 'funnel') {
    return {
      color: palette,
      tooltip: { trigger: 'item', valueFormatter: (v: number) => fmt(v) },
      legend: { show: false },
      series: [
        {
          type: 'funnel',
          left: '8%',
          width: '84%',
          top: 8,
          bottom: 8,
          sort: 'descending',
          gap: 2,
          label: { show: true, position: 'inside', color: '#fff' },
          itemStyle: { borderWidth: 0 },
          data: b
        }
      ]
    }
  }

  if (kind === 'treemap') {
    return {
      color: palette,
      tooltip: { valueFormatter: (v: number) => fmt(v) },
      series: [
        {
          type: 'treemap',
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          itemStyle: { borderColor: t.surface, borderWidth: 2, gapWidth: 2, borderRadius: 4 },
          label: { show: true, formatter: '{b}\n{c}' },
          data: b.map((x, i) => ({
            ...x,
            itemStyle: { color: dim(x.name, palette[i % palette.length]) }
          }))
        }
      ]
    }
  }

  if (kind === 'radar') {
    const cats = b.map((x) => x.name)
    const groups = p.seriesField
      ? [...groupRows(rows, p.seriesField).entries()].slice(0, 6)
      : [[tx('Nilai', 'Value'), rows] as [string, Feature[]]]
    const series = groups.map(([name, list]) => {
      const g = groupRows(list, p.category)
      return {
        name,
        value: cats.map((c) => aggregate(g.get(c) ?? [], p.agg || 'count', p.valueField))
      }
    })
    const max = Math.max(1, ...series.flatMap((s) => s.value))
    return {
      color: palette,
      tooltip: { trigger: 'item' },
      legend: groups.length > 1 ? legend : { show: false },
      radar: {
        indicator: cats.map((name) => ({ name, max: max * 1.1 })),
        radius: '65%',
        axisName: { color: t.text3 },
        splitLine: { lineStyle: { color: t.border } },
        splitArea: { show: false },
        axisLine: { lineStyle: { color: t.border } }
      },
      series: [{ type: 'radar', data: series, areaStyle: { opacity: 0.15 }, symbolSize: 4 }]
    }
  }

  // bar / hbar / line / area (optionally split into series)
  const horizontal = kind === 'hbar'
  const cats = b.map((x) => x.name)
  const seriesType = kind === 'line' || kind === 'area' ? 'line' : 'bar'
  const common = {
    type: seriesType,
    smooth: seriesType === 'line' && p.smooth !== false,
    showSymbol: seriesType === 'line' && cats.length < 40,
    areaStyle:
      kind === 'area'
        ? {
            opacity: p.seriesField ? 0.18 : 1,
            color: p.seriesField
              ? undefined
              : {
                  type: 'linear',
                  x: 0,
                  y: 0,
                  x2: 0,
                  y2: 1,
                  colorStops: [
                    { offset: 0, color: alpha(accent, 0.35) },
                    { offset: 1, color: alpha(accent, 0.02) }
                  ]
                }
          }
        : undefined,
    barMaxWidth: 36,
    label: {
      show: label,
      position: horizontal ? 'right' : 'top',
      formatter: (x: { value: number }) => fmt(x.value),
      color: t.text2
    },
    itemStyle: {
      borderRadius: seriesType === 'bar' ? (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]) : undefined
    },
    emphasis: { focus: 'series' }
  }
  let series: object[]
  if (p.seriesField) {
    const groups = [...groupRows(rows, p.seriesField).entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 10)
    const isDate = fields.find((f) => f.name === p.category)?.type === 'date'
    series = groups.map(([name, list]) => {
      const g = groupRows(list, p.category, isDate ? p.dateBucket || 'month' : undefined)
      return {
        ...common,
        name,
        stack: p.stacked ? 'total' : undefined,
        data: cats.map((c) => aggregate(g.get(c) ?? [], p.agg || 'count', p.valueField))
      }
    })
  } else {
    series = [
      {
        ...common,
        name: p.valueField || tx('Jumlah', 'Count'),
        data: b.map((x) => ({
          value: x.value,
          itemStyle: { color: dim(x.name, mono || seriesType === 'line' ? accent : accent) }
        }))
      }
    ]
    if (!mono && seriesType === 'bar' && p.colorMode === 'palette') {
      series = [
        {
          ...common,
          data: b.map((x, i) => ({
            value: x.value,
            itemStyle: { color: dim(x.name, palette[i % palette.length]) }
          }))
        }
      ]
    }
  }
  const catAxis = {
    type: 'category',
    data: cats,
    axisLabel: { hideOverlap: true, width: 100, overflow: 'truncate' },
    inverse: horizontal
  }
  const valAxis = {
    type: 'value',
    minInterval: !p.agg || p.agg === 'count' || p.agg === 'distinct' ? 1 : undefined,
    axisLabel: { formatter: (v: number) => formatNumber(v, 0, Math.abs(v) >= 10000) }
  }
  return {
    color: palette,
    grid: {
      ...grid,
      bottom: p.seriesField && p.legend !== false ? 32 : cats.length > 20 && !horizontal ? 40 : 8
    },
    tooltip: tooltipAxis,
    legend: p.seriesField ? legend : { show: false },
    xAxis: horizontal ? valAxis : catAxis,
    yAxis: horizontal ? catAxis : valAxis,
    dataZoom:
      cats.length > 20 && !horizontal
        ? [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 4 }]
        : undefined,
    series,
    animationDuration: 500
  }
}

const NONE: string[] = []

export function ChartWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { rows, fields, status, error } = useRows(p.source, {
    exclude: w.id,
    followMap: p.followMap
  })
  const { filters, setFilter, design } = useAppData()
  const { theme } = useTheme()
  const active = (filters[w.id]?.preds[0]?.value as string[] | undefined) ?? NONE
  const option = useMemo(
    () => buildChartOption(p, rows, fields, theme === 'dark', active),
    [p, rows, fields, theme, active]
  )
  if (!p.source)
    return (
      <div className="ab-placeholder">
        {tx(
          'Pilih sumber data di pengaturan widget',
          'Choose a data source in the widget settings'
        )}
      </div>
    )
  if (status === 'loading')
    return <div className="ab-placeholder">{tx('Memuat data…', 'Loading data…')}</div>
  if (status === 'error') return <div className="ab-placeholder err">{error}</div>
  if (!Object.keys(option).length)
    return (
      <div className="ab-placeholder">
        {tx(
          'Lengkapi kolom kategori/nilai di pengaturan',
          'Complete the category/value fields in the settings'
        )}
      </div>
    )
  const crossFilter =
    p.crossFilter !== false &&
    !['scatter', 'histogram', 'heatmap', 'radar'].includes(p.kind) &&
    p.category
  return (
    <EChart
      option={option}
      onClick={
        crossFilter && !design
          ? ({ name }) => {
              if (!name || name === OTHER_LABEL()) return
              const next = active.includes(name)
                ? active.filter((x) => x !== name)
                : [...active, name]
              setFilter(
                w.id,
                next.length
                  ? { source: p.source, preds: [{ field: p.category, op: 'in', value: next }] }
                  : null
              )
            }
          : undefined
      }
    />
  )
}

// ---------------------------------------------------------------- KPI

export function KpiWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { rows, status, error } = useRows(p.source, { followMap: p.followMap })
  const { theme } = useTheme()
  const value = aggregate(rows, (p.agg || 'count') as Agg, p.field)
  const I = KPI_ICONS[p.icon] ?? null
  const target = typeof p.target === 'number' && p.target > 0 ? p.target : null
  const pct = target ? (value / target) * 100 : null

  const spark = useMemo(() => {
    if (!p.trendField) return null
    const g = [...groupRows(rows, p.trendField, p.trendBucket || 'month').entries()]
      .filter(([k]) => k !== EMPTY_LABEL())
      .sort((a, b) => a[0].localeCompare(b[0]))
    if (g.length < 2) return null
    const data = g.map(([, list]) => aggregate(list, (p.agg || 'count') as Agg, p.field))
    const color = tokens().accent
    return {
      delta: data[data.length - 2]
        ? ((data[data.length - 1] - data[data.length - 2]) / Math.abs(data[data.length - 2])) * 100
        : null,
      option: {
        grid: { left: 0, right: 0, top: 4, bottom: 0 },
        xAxis: { type: 'category', show: false, data: g.map(([k]) => k) },
        yAxis: { type: 'value', show: false, scale: true },
        tooltip: { trigger: 'axis', valueFormatter: (v: number) => formatNumber(v) },
        series: [
          {
            type: 'line',
            data,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 2, color },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: alpha(color, 0.25) },
                  { offset: 1, color: alpha(color, 0) }
                ]
              }
            }
          }
        ]
      } as EChartsOption
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, p.trendField, p.trendBucket, p.agg, p.field, theme])

  if (!p.source)
    return (
      <div className="ab-placeholder">
        {tx(
          'Pilih sumber data di pengaturan widget',
          'Choose a data source in the widget settings'
        )}
      </div>
    )
  if (status === 'error') return <div className="ab-placeholder err">{error}</div>

  return (
    <div className={`ab-kpi align-${p.align || 'left'}`}>
      <div className="ab-kpi-top">
        {I && (
          <span className="ui-icon-box">
            <I size={18} strokeWidth={1.75} />
          </span>
        )}
        <span className="ab-kpi-label">{p.label || w.title}</span>
      </div>
      <div className="ab-kpi-value">
        {p.prefix}
        {status === 'loading' ? '…' : formatNumber(value, p.decimals ?? undefined, !!p.compact)}
        {p.suffix && <small>{p.suffix}</small>}
      </div>
      {spark?.delta !== null && spark?.delta !== undefined && Number.isFinite(spark.delta) && (
        <div className={`ab-kpi-delta ${spark.delta >= 0 ? 'up' : 'down'}`}>
          {spark.delta >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}{' '}
          {formatNumber(Math.abs(spark.delta), 1)}% vs periode sebelumnya
        </div>
      )}
      {pct !== null && (
        <div className="ab-kpi-target">
          <div className="progress">
            <span style={{ width: `${Math.min(100, pct)}%` }} />
          </div>
          <span>
            {tx('{p}% dari target {t}', '{p}% of target {t}', {
              p: formatNumber(pct, 0),
              t: formatNumber(target!)
            })}
          </span>
        </div>
      )}
      {p.note && <div className="ab-kpi-note">{p.note}</div>}
      {spark && <EChart option={spark.option} className="ab-kpi-spark" />}
    </div>
  )
}

// ---------------------------------------------------------------- Gauge

export function GaugeWidget({ w }: { w: WidgetConfig }) {
  const p = w.props
  const { rows, status } = useRows(p.source, { followMap: p.followMap })
  const { theme } = useTheme()
  const value = aggregate(rows, (p.agg || 'count') as Agg, p.field)
  const option = useMemo<EChartsOption>(() => {
    const t = tokens()
    const max = typeof p.max === 'number' ? p.max : Math.max(10, Math.ceil(value * 1.25))
    const min = typeof p.min === 'number' ? p.min : 0
    const ring = p.style === 'ring'
    return {
      series: [
        {
          type: 'gauge',
          min,
          max,
          startAngle: ring ? 90 : 210,
          endAngle: ring ? -270 : -30,
          radius: '92%',
          center: ['50%', ring ? '50%' : '58%'],
          progress: {
            show: true,
            width: 14,
            roundCap: true,
            itemStyle: { color: p.color || t.accent }
          },
          axisLine: { roundCap: true, lineStyle: { width: 14, color: [[1, t.border]] } },
          pointer: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: {
            show: !ring,
            distance: 18,
            color: t.text3,
            fontSize: 10,
            formatter: (v: number) => (v === min || v === max ? formatNumber(v, 0, true) : '')
          },
          anchor: { show: false },
          title: {
            show: true,
            offsetCenter: [0, ring ? '28%' : '38%'],
            color: t.text3,
            fontSize: 12
          },
          detail: {
            valueAnimation: true,
            offsetCenter: [0, ring ? '-4%' : '0%'],
            fontSize: 26,
            fontWeight: 600,
            color: t.text,
            formatter: (v: number) =>
              `${formatNumber(v, p.decimals ?? undefined, true)}${p.suffix || ''}`
          },
          data: [{ value, name: p.label || '' }]
        }
      ]
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, p.min, p.max, p.style, p.color, p.label, p.suffix, p.decimals, theme])
  if (!p.source)
    return (
      <div className="ab-placeholder">
        {tx(
          'Pilih sumber data di pengaturan widget',
          'Choose a data source in the widget settings'
        )}
      </div>
    )
  if (status === 'loading')
    return <div className="ab-placeholder">{tx('Memuat data…', 'Loading data…')}</div>
  return <EChart option={option} />
}
