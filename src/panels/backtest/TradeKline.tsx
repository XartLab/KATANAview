// SPDX-License-Identifier: AGPL-3.0-only
import { createChart, type Bar, type ChartApi, type ChartLabels, type SeriesMarker } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { useEffect, useRef } from 'react'
import { intlLocale } from '../../i18n/intl-locale'
import { useThemeRevision } from '../../styles/appearance'
import type { DisplayZone } from '../../time/zone'
import {
  tradeKlineLayers,
  type TradeKlineColors,
  type TradeKlineLayers,
  type TradeKlineMarks,
} from './trade-kline-layers'

// 一笔交易的小 K 线（#2852）：用图表包画（不另起图表库），K 线是回测跑的那一段里截出来的一窗，周期、复权口径都跟回测一样。
// 图上的东西：买卖标记、持有区间整段底色、进出场两条成交价线、T+1 细条（trade-kline-layers.ts），被挡下的卖出（序列标记）。
// 颜色读主题 token（--pnl-up / --pnl-down 跟「设置 › 外观 › 涨跌颜色」走），换主题、换涨跌颜色时重读（useThemeRevision）。
// 通用件：将来别的地方（回放交易、交易日志的一笔回合）也要「一笔交易的小 K 线」时搬到 KatanaUI，见 PR 的「应搬到 KatanaUI 的件」。

export type PlotMarker = Omit<SeriesMarker, 'color'> & { tone: 'up' | 'down' | 'muted' }

export type TradeKlinePlot = {
  bars: readonly Bar[]
  marks: TradeKlineMarks
  /** 挡下的卖出（颜色由 tone 定，画之前换成主题色）；买卖标记在 marks.signs。 */
  markers: readonly PlotMarker[]
  /** 多单进场是买（涨色）；空单进场是卖（跌色）。 */
  side: 'long' | 'short'
}

/** 主题色压透明（成交量柱用，同图表面板的成交量：涨跌色 28%）；主题色不是 #rrggbb 时交给 color-mix。 */
function withOpacity(base: string, percent: number): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(base)
  if (hex) return `rgba(${parseInt(hex[1]!, 16)},${parseInt(hex[2]!, 16)},${parseInt(hex[3]!, 16)},${percent / 100})`
  return `color-mix(in srgb, ${base} ${percent}%, transparent)`
}

function readColors(element: Element, side: 'long' | 'short'): TradeKlineColors {
  const style = getComputedStyle(element)
  const css = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  const up = css('--pnl-up', '#5bd36b')
  const down = css('--pnl-down', '#ff5a5a')
  return {
    up,
    down,
    entry: side === 'long' ? up : down,
    exit: side === 'long' ? down : up,
    muted: css('--ink-300', '#8f887a'),
    background: css('--bg-200', '#1b1916'),
  }
}

/** 小图上看得见的那一个按钮（回到最新）的名字：跟图表面板用同一条文案（显式 id chart.nav.latest），别的走图表包的默认。 */
const labels: ChartLabels = (id) =>
  id === 'nav.latest' ? t({ id: 'chart.nav.latest', message: '回到最新' }) : undefined

export function TradeKline({ plot, zone, label }: { plot: TradeKlinePlot; zone: DisplayZone; label: string }) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<{ api: ChartApi; layers: TradeKlineLayers } | null>(null)
  const revision = useThemeRevision()

  useEffect(() => {
    const element = host.current
    if (!element) return
    const api = createChart(element, {
      grid: 'horizontal',
      timeZone: zone,
      localization: { locale: intlLocale(), labels },
      volume: { visible: true, height: 0.16 },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      maxima: 'off',
      buttons: { navigation: 'hidden', pane: 'hidden' },
      // 长持有期（几百根分钟线）也要整段放得下：最窄的柱距放到 0.1 像素（默认 0.5，一千多根就放不下了）。
      timeScale: { rightOffset: 1, barSpacing: 8, minBarSpacing: 0.1, maxBarSpacing: 24 },
    })
    const layers = tradeKlineLayers()
    const detachBand = api.attachPrimitive(layers.band)
    const detachLines = api.attachPrimitive(layers.lines)
    const detachSigns = api.attachPrimitive(layers.signs)
    chart.current = { api, layers }
    return () => {
      chart.current = null
      detachBand()
      detachLines()
      detachSigns()
      api.remove()
    }
  }, [zone])

  useEffect(() => {
    const current = chart.current
    const element = host.current
    if (!current || !element) return
    const colors = readColors(element, plot.side)
    const tone = { up: colors.up, down: colors.down, muted: colors.muted }
    current.api.applyOptions({
      colors: {
        background: colors.background,
        up: colors.up,
        down: colors.down,
        upBorder: colors.up,
        downBorder: colors.down,
        upWick: colors.up,
        downWick: colors.down,
        volumeUp: withOpacity(colors.up, 28),
        volumeDown: withOpacity(colors.down, 28),
      },
    })
    current.api.mainSeries().setData([...plot.bars])
    current.api.setSeriesMarkers(plot.markers.map(({ tone: which, ...marker }) => ({ ...marker, color: tone[which] })))
    current.layers.set(plot.marks, colors)
    current.api.fitContent()
    // fit 之后把这段范围钉住：画上去以后价格轴按标签量宽度，绘图区会再窄一点；不钉的话按旧宽度排的柱子左边几根挤出图外，
    // 进场在头几根的那笔（持有到回测结束的长单）连「买」箭头一起被剪掉（重接 #2853 第 2 轮截图看到的）。
    return current.api.holdVisibleRange()
  }, [plot, revision, zone])

  return <div ref={host} className="kc-trade-kline-chart" role="img" aria-label={label} />
}
