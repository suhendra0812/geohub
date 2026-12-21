// Thin React wrapper over Apache ECharts (tree-shaken: only the charts and
// components the App Builder uses are bundled). The theme is derived from the
// app's CSS tokens so charts follow light/dark mode.
import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import {
  BarChart,
  FunnelChart,
  GaugeChart,
  HeatmapChart,
  LineChart,
  PieChart,
  RadarChart,
  ScatterChart,
  TreemapChart
} from 'echarts/charts'
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  RadarComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { useTheme } from '../theme'

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  GaugeChart,
  FunnelChart,
  TreemapChart,
  HeatmapChart,
  RadarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  DataZoomComponent,
  VisualMapComponent,
  MarkLineComponent,
  RadarComponent,
  CanvasRenderer
])

export type EChartsOption = echarts.EChartsCoreOption

export const PALETTES = {
  light: [
    '#2563eb',
    '#0d9488',
    '#d97706',
    '#7c3aed',
    '#db2777',
    '#65a30d',
    '#0891b2',
    '#dc2626',
    '#475569'
  ],
  dark: [
    '#60a5fa',
    '#2dd4bf',
    '#fbbf24',
    '#a78bfa',
    '#f472b6',
    '#a3e635',
    '#22d3ee',
    '#f87171',
    '#94a3b8'
  ]
}

export function tokens() {
  const cs = getComputedStyle(document.documentElement)
  const v = (n: string) => cs.getPropertyValue(n).trim()
  return {
    text: v('--text'),
    text2: v('--text-2'),
    text3: v('--text-3'),
    border: v('--border'),
    surface: v('--surface'),
    accent: v('--accent'),
    font: v('--font-sans')
  }
}

function buildTheme(dark: boolean) {
  const t = tokens()
  const axis = {
    axisLine: { show: true, lineStyle: { color: t.border } },
    axisTick: { show: false },
    axisLabel: { color: t.text3, fontSize: 11 },
    splitLine: { lineStyle: { color: t.border, type: 'dashed' } },
    nameTextStyle: { color: t.text3 }
  }
  return {
    color: dark ? PALETTES.dark : PALETTES.light,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: t.font, color: t.text2 },
    title: {
      textStyle: { color: t.text, fontWeight: 600, fontSize: 13 },
      subtextStyle: { color: t.text3 }
    },
    legend: {
      textStyle: { color: t.text2, fontSize: 11 },
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      pageTextStyle: { color: t.text3 }
    },
    tooltip: {
      backgroundColor: t.surface,
      borderColor: t.border,
      borderWidth: 1,
      textStyle: { color: t.text, fontSize: 12 },
      extraCssText: 'box-shadow: 0 8px 24px -6px rgba(0,0,0,.25); border-radius: 8px;'
    },
    categoryAxis: { ...axis, splitLine: { show: false } },
    valueAxis: { ...axis, axisLine: { show: false } },
    timeAxis: axis,
    logAxis: axis,
    gauge: { title: { color: t.text3 }, detail: { color: t.text } }
  }
}

export function EChart({
  option,
  onClick,
  className
}: {
  option: EChartsOption
  onClick?: (p: { name: string; seriesName?: string; data?: unknown }) => void
  className?: string
}) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const clickRef = useRef(onClick)
  clickRef.current = onClick
  const { theme } = useTheme()

  // (Re)create on theme change.
  useEffect(() => {
    if (!el.current) return
    const c = echarts.init(el.current, buildTheme(theme === 'dark'), { renderer: 'canvas' })
    chart.current = c
    c.on('click', (p) =>
      clickRef.current?.(p as { name: string; seriesName?: string; data?: unknown })
    )
    const ro = new ResizeObserver(() => c.resize({ animation: { duration: 150 } }))
    ro.observe(el.current)
    return () => {
      ro.disconnect()
      c.dispose()
      chart.current = null
    }
  }, [theme])

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true, lazyUpdate: true })
  }, [option, theme])

  return <div ref={el} className={className ?? 'ab-echart'} />
}
