// SPDX-License-Identifier: AGPL-3.0-only
import { createChart, type Bar, type ChartApi } from '@katanaview/chart'
import { useEffect, useMemo, useRef } from 'react'
import { useThemeRevision } from '../../styles/appearance'
import { chartThemeColors } from '../kit/table/chart-theme'
import { readStatsPalette } from '../kit/table/stats-chart'

// 类目柱图（按品种、按小时、按星期的盈亏与成交额占比）：用图表包的类目横轴画——类目按次序编号当 Bar.time，
// 横轴刻度与十字线的时间标签写类目名（timeFormatter），十字线吸到柱顶，价格轴上的标签就是这根柱的值（priceFormatter）。
// 悬停读数的做法与绩效曲线同一套（PerformanceChart），外观、主题色、十字线都跟其他图一致。

export type CategoryItem = { id: string; label: string; value: number }

/** 类目 index 的「柱」：收盘价就是柱的值，图型 histogram 从零线起画。 */
export const categoryBars = (items: readonly CategoryItem[]): Bar[] =>
  items.map((item, index) => ({
    time: index,
    open: 0,
    high: Math.max(0, item.value),
    low: Math.min(0, item.value),
    close: item.value,
    volume: 0,
  }))

export function CategoryChart({
  items,
  format,
  label,
  signed,
  empty,
}: {
  items: readonly CategoryItem[]
  /** 值的写法（价格轴刻度与十字线的值标签）。 */
  format: (value: number) => string
  label: string
  /** true：盈亏，正的涨色负的跌色；false：占比，一种颜色。 */
  signed: boolean
  empty: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const names = useRef<readonly string[]>([])
  const formatRef = useRef(format)
  const bars = useMemo(() => categoryBars(items), [items])
  const hasItems = items.length > 0
  const revision = useThemeRevision()

  useEffect(() => {
    formatRef.current = format
    names.current = items.map((item) => item.label)
  }, [format, items])

  useEffect(() => {
    const element = host.current
    if (!element) return
    const api = createChart(element, {
      seriesType: 'histogram',
      precision: 2,
      grid: 'horizontal',
      timeZone: 'utc',
      volume: { visible: false },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      maxima: 'off',
      buttons: { navigation: 'hidden', pane: 'hidden' },
      crosshair: { snap: 'strong' },
      timeScale: { rightOffset: 0, minBarSpacing: 2, maxBarSpacing: 200 },
      timeFormatter: (time) => names.current[time] ?? '',
      priceFormatter: (value) => formatRef.current(value),
      colors: categoryColors(element, signed),
    })
    chart.current = api
    // 类目要一直铺满整个宽度：宽度变了就重新贴合。
    const observer = new ResizeObserver(() => api.fitContent())
    observer.observe(element)
    return () => {
      observer.disconnect()
      chart.current = null
      api.remove()
    }
  }, [signed, hasItems])

  // 换主题、换涨跌颜色：重读颜色发给引擎，图不重建。
  useEffect(() => {
    const element = host.current
    if (revision > 0 && element) chart.current?.applyOptions({ colors: categoryColors(element, signed) })
  }, [revision, signed])

  useEffect(() => {
    const api = chart.current
    if (!api) return
    api.applyOptions({ priceFormatter: (value) => formatRef.current(value) })
    api.mainSeries().setData(bars)
    api.fitContent()
  }, [bars, format])

  if (!hasItems) return <p className="kc-jr-empty-note">{empty}</p>
  return <div ref={host} className="kc-jr-chart kc-jr-category" role="img" aria-label={label} />
}

function categoryColors(element: Element, signed: boolean) {
  const palette = readStatsPalette(element)
  const single = getComputedStyle(element).getPropertyValue('--series-2').trim()
  const up = signed ? palette.up : single
  const down = signed ? palette.down : single
  return { ...chartThemeColors(element), up, down, upBorder: up, downBorder: down, upWick: up, downWick: down }
}
