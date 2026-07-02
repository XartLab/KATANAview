'use client'

import { useEffect, useRef, useState } from 'react'
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import {
  advanceFootprintBar,
  genFootprintBars,
  inferTick,
  type FootprintBar,
} from '@/lib/orderflow-data'
import { PanelShell } from '../panel-shell'

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** #rrggbb → rgba(r,g,b,a)，CSS 变量色值转带透明度的 canvas 颜色 */
function alpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

function readTheme() {
  return {
    up: cssVar('--term-up') || '#26a69a',
    down: cssVar('--term-down') || '#ef5350',
    text: cssVar('--term-chart-text') || '#9598a1',
    grid: cssVar('--term-chart-grid') || '#2a2e39',
    accent: cssVar('--md-sys-color-primary') || '#f5a623',
  }
}

/** 依据当前主题生成 footprint 系列样式（买=up 色，卖=down 色，POC=主题主色） */
function footprintOptions(theme: ReturnType<typeof readTheme>, tick: number) {
  return {
    ladder: {
      priceStep: tick,
      highlightImbalances: true,
      highlightStackedImbalances: true,
      minOpacity: 0.12,
      maxOpacity: 0.85,
    },
    candle: { widthRatio: 0.12, minWidth: 3, maxWidth: 9, gap: 0 },
    layout: { barWidth: { min: 30, max: '100%' as const } },
    pointOfControl: {
      visible: true,
      backgroundColor: alpha(theme.accent, 0.14),
      borderColor: theme.accent,
      borderWidth: 1,
    },
    style: {
      fontSize: 10,
      textColor: theme.text,
      bidTextColor: theme.down,
      askTextColor: theme.up,
      neutralTextColor: theme.text,
      positiveDeltaColor: theme.up,
      negativeDeltaColor: theme.down,
      bullishCandleColor: theme.up,
      bearishCandleColor: theme.down,
      candleWickColor: theme.text,
      candleBorderColor: theme.text,
      bidFillColor: alpha(theme.down, 0.34),
      askFillColor: alpha(theme.up, 0.34),
      buyImbalanceColor: theme.up,
      sellImbalanceColor: theme.down,
      buyImbalanceFillColor: alpha(theme.up, 0.5),
      sellImbalanceFillColor: alpha(theme.down, 0.5),
      stackedBuyImbalanceFillColor: alpha(theme.up, 0.68),
      stackedSellImbalanceFillColor: alpha(theme.down, 0.68),
      stackedImbalanceOutline: theme.accent,
      ladderBorderColor: alpha(theme.grid.startsWith('#') ? theme.grid : '#2a2e39', 0.9),
      cellBorderColor: alpha(theme.grid.startsWith('#') ? theme.grid : '#2a2e39', 0.55),
    },
  }
}

/** 自定义系列的 applyOptions 参数被 LWC 收窄为 CustomStyleOptions，footprint 扩展项需显式转换 */
type CustomSeriesOptions = Parameters<ISeriesApi<'Custom'>['applyOptions']>[0]

const BAR_COUNT = 48
const VISIBLE_BARS = 10

export function FootprintPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  // 自定义系列 API：setData/update/applyOptions 与内置系列一致
  const seriesRef = useRef<ISeriesApi<'Custom'> | null>(null)
  const barsRef = useRef<FootprintBar[]>([])
  const tickRef = useRef(0.01)
  const [ready, setReady] = useState(false)
  const [stats, setStats] = useState<{ delta: number; total: number; poc: number } | null>(null)

  // 1) 创建图表 + footprint 自定义系列（仅挂载一次）
  useEffect(() => {
    let disposed = false
    let chart: IChartApi | null = null

    async function init() {
      const [LWC, OFC] = await Promise.all([
        import('lightweight-charts'),
        import('lightweight-orderflow-charts'),
      ])
      if (disposed || !containerRef.current) return
      const theme = readTheme()

      chart = LWC.createChart(containerRef.current, {
        layout: {
          background: { type: LWC.ColorType.Solid, color: 'transparent' },
          textColor: theme.text,
          fontFamily: 'var(--font-roboto-mono), monospace',
          attributionLogo: false,
        },
        grid: {
          vertLines: { color: theme.grid },
          horzLines: { color: theme.grid },
        },
        rightPriceScale: { borderColor: theme.grid },
        timeScale: {
          borderColor: theme.grid,
          timeVisible: true,
          secondsVisible: false,
          barSpacing: 56,
          rightOffset: 1,
        },
        crosshair: { mode: LWC.CrosshairMode.Normal },
        autoSize: true,
      })

      const series = chart.addCustomSeries(
        OFC.createFootprintSeries(footprintOptions(theme, tickRef.current)),
        undefined,
        0,
      )

      chartRef.current = chart
      seriesRef.current = series as unknown as ISeriesApi<'Custom'>
      setReady(true)
    }

    init()

    // 主题切换 → 重新取色并整体应用
    const onThemeChange = () => {
      if (!chartRef.current || !seriesRef.current) return
      const theme = readTheme()
      chartRef.current.applyOptions({
        layout: { textColor: theme.text },
        grid: {
          vertLines: { color: theme.grid },
          horzLines: { color: theme.grid },
        },
        rightPriceScale: { borderColor: theme.grid },
        timeScale: { borderColor: theme.grid },
      })
      seriesRef.current.applyOptions(
        footprintOptions(theme, tickRef.current) as unknown as CustomSeriesOptions,
      )
    }
    window.addEventListener('terminal-theme-change', onThemeChange)

    return () => {
      disposed = true
      window.removeEventListener('terminal-theme-change', onThemeChange)
      chart?.remove()
      chartRef.current = null
      seriesRef.current = null
    }
  }, [])

  // 2) 标的变化 → 重建足迹数据并聚焦最近区间
  useEffect(() => {
    if (!ready || !seriesRef.current || !chartRef.current) return
    const tick = inferTick(quote.prevClose)
    tickRef.current = tick
    const theme = readTheme()
    seriesRef.current.applyOptions(
      footprintOptions(theme, tick) as unknown as CustomSeriesOptions,
    )

    // 锚定到当前实时价（而非昨收），保证后续实时推进与历史序列衔接
    const bars = genFootprintBars(quote.symbol, quote.price, tick, BAR_COUNT)
    barsRef.current = bars
    seriesRef.current.setData(
      bars.map((b) => ({ ...b, time: b.time as UTCTimestamp })),
    )
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: BAR_COUNT - VISIBLE_BARS,
      to: BAR_COUNT + 0.5,
    })
    const last = bars[bars.length - 1]
    setStats({ delta: last.delta, total: last.totalVolume, poc: last.pocPrice })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, quote.symbol, quote.prevClose])

  // 3) 实时价格 → 推进最后一根足迹 bar；跨分钟时滚动开新 bar
  useEffect(() => {
    if (!ready || !seriesRef.current || barsRef.current.length === 0) return
    const bars = barsRef.current
    const tick = tickRef.current
    const nowMin = Math.floor(Date.now() / 60000) * 60
    let last = bars[bars.length - 1]

    if (nowMin > last.time) {
      // 分钟翻页：以当前价开新 bar
      const p = Math.round(quote.price / tick) * tick
      last = {
        time: nowMin,
        open: p,
        high: p,
        low: p,
        close: p,
        levels: [],
        totalVolume: 0,
        delta: 0,
        bidVolume: 0,
        askVolume: 0,
        pocPrice: p,
        pocVolume: 0,
      }
      bars.push(last)
    }

    const updated = advanceFootprintBar(
      last,
      quote.price,
      tick,
      (Date.now() ^ bars.length) >>> 0,
    )
    seriesRef.current.update({ ...updated, time: updated.time as UTCTimestamp })
    setStats({ delta: updated.delta, total: updated.totalVolume, poc: updated.pocPrice })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote.price, ready])

  const deltaUp = (stats?.delta ?? 0) >= 0

  return (
    <PanelShell
      icon="grid_on"
      title={`${quote.symbol} · 足迹图`}
      hint="1m Footprint"
      onClose={onClose}
      bodyClassName="footprint-body"
    >
      <div className="footprint-strip md-typescale-label-small">
        <span className="fp-stat">
          <span className="fp-k">Δ 当根</span>
          <span className={`num ${deltaUp ? 'value-up' : 'value-down'}`}>
            {stats ? `${deltaUp ? '+' : ''}${fmtVolume(Math.abs(stats.delta))}` : '--'}
          </span>
        </span>
        <span className="fp-stat">
          <span className="fp-k">总量</span>
          <span className="num">{stats ? fmtVolume(stats.total) : '--'}</span>
        </span>
        <span className="fp-stat">
          <span className="fp-k">POC</span>
          <span className="num">{stats ? fmtPrice(stats.poc) : '--'}</span>
        </span>
        <span className="fp-legend">
          <i className="fp-dot fp-dot-sell" /> 卖
          <i className="fp-dot fp-dot-buy" /> 买
          <i className="fp-dot fp-dot-poc" /> POC
        </span>
      </div>
      <div
        ref={containerRef}
        className="footprint-chart"
        role="img"
        aria-label={`${quote.name} 1分钟足迹图（买卖量阶梯）`}
      />
    </PanelShell>
  )
}
