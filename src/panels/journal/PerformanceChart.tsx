// SPDX-License-Identifier: AGPL-3.0-only
import { createChart, type Bar, type ChartApi } from '@katanaview/chart'
import { formatMoneyAmount } from '@katanaview/ledger'
import { useEffect, useRef } from 'react'
import type { CurveMode } from '../ledger-tables/journal-view'
import { useThemeRevision } from '../../styles/appearance'
import { chartThemeColors } from '../kit/table/chart-theme'
import { readStatsPalette } from '../kit/table/stats-chart'

// 绩效曲线（照 ATAS X Trading Journal 的 Performance 图，#232 实测：「Your trading performance over time」，右上切换 PnL）。
// 用图表包画：每个交易日一根「柱」，累计净盈亏用面积图（收盘价就是累计值），每日净盈亏用柱状。数据只有真的成交，没有成交不挂图。
// 图表包的引擎只认「柱」（OHLC），这里把盈亏曲线当成一条价格线喂进去，价格轴就是金额轴；
// 按品种、按小时、按星期那几张是类目横轴，不在这里画（见 CategoryChart）。

export function PerformanceChart({
  bars,
  mode,
  currency,
  label,
}: {
  /** 曲线上的点（每点一根「柱」，见 journal-view 的 performanceBars）。 */
  bars: readonly Bar[]
  mode: CurveMode
  /** 统计的币种：纵轴刻度、十字线的价格标签按它的位数加千分位写，跟旁边卡片是同一种写法（#365）。 */
  currency: string
  label: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const revision = useThemeRevision()

  useEffect(() => {
    const element = host.current
    if (!element) return
    const api = createChart(element, {
      precision: 2,
      grid: 'horizontal',
      timeZone: 'local',
      volume: { visible: false },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      maxima: 'off',
      buttons: { navigation: 'hover', pane: 'hidden' },
      timeScale: { rightOffset: 2, minBarSpacing: 2, maxBarSpacing: 80 },
      colors: performanceColors(element),
    })
    chart.current = api
    return () => {
      chart.current = null
      api.remove()
    }
  }, [])

  // 换主题、换涨跌颜色：重读颜色发给引擎，图不重建。
  useEffect(() => {
    const element = host.current
    if (revision > 0 && element) chart.current?.applyOptions({ colors: performanceColors(element) })
  }, [revision])

  useEffect(() => {
    chart.current?.applyOptions({ priceFormatter: (value) => formatMoneyAmount(String(value), currency) })
  }, [currency])

  useEffect(() => {
    const api = chart.current
    if (!api) return
    api.applyOptions({ seriesType: mode === 'cumulative' ? 'area' : 'columns' })
    api.mainSeries().setData([...bars])
    api.fitContent()
  }, [bars, mode])

  return <div ref={host} className="kc-jr-chart" role="img" aria-label={label} />
}

function performanceColors(element: Element) {
  const palette = readStatsPalette(element)
  return {
    ...chartThemeColors(element),
    up: palette.up,
    down: palette.down,
    upBorder: palette.up,
    downBorder: palette.down,
    upWick: palette.up,
    downWick: palette.down,
    lineSeries: palette.up,
  }
}
