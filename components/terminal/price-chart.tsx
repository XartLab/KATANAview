'use client'

import { useEffect, useRef, useState } from 'react'
import type {
  CandlestickData,
  IChartApi,
  ISeriesApi,
  UTCTimestamp,
} from 'lightweight-charts'
import {
  fmtChange,
  fmtPct,
  fmtPrice,
  fmtVolume,
  generateCandles,
  type Candle,
  type Quote,
  type Timeframe,
} from '@/lib/market-data'
import { VrvpPrimitive, readVrvpTheme } from '@/lib/vrvp-primitive'
import { PanelShell } from './panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

const TIMEFRAMES: Timeframe[] = ['1D', '5D', '1M', '1Y']

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function readTheme() {
  return {
    up: cssVar('--term-up') || '#26a69a',
    down: cssVar('--term-down') || '#ef5350',
    text: cssVar('--term-chart-text') || '#9598a1',
    grid: cssVar('--term-chart-grid') || '#2a2e39',
  }
}

function toSeries(candles: Candle[]): CandlestickData[] {
  return candles.map((c) => ({
    time: c.time as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }))
}

export function PriceChart({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const [tfIndex, setTfIndex] = useState(0)
  const timeframe = TIMEFRAMES[tfIndex]

  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lastCandleRef = useRef<CandlestickData | null>(null)
  const vrvpRef = useRef<VrvpPrimitive | null>(null)
  const [ready, setReady] = useState(false)
  const [showVP, setShowVP] = useState(true)

  // 1) 创建图表（仅挂载一次，客户端动态加载）
  useEffect(() => {
    let disposed = false
    let chart: IChartApi | null = null

    async function init() {
      const LWC = await import('lightweight-charts')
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
        },
        crosshair: { mode: LWC.CrosshairMode.Normal },
        autoSize: true,
      })

      const series = chart.addSeries(LWC.CandlestickSeries, {
        upColor: theme.up,
        downColor: theme.down,
        borderUpColor: theme.up,
        borderDownColor: theme.down,
        wickUpColor: theme.up,
        wickDownColor: theme.down,
      })

      chartRef.current = chart
      seriesRef.current = series
      setReady(true)
    }

    init()

    // 主题切换 → 重新取色
    const onThemeChange = () => {
      if (!chartRef.current || !seriesRef.current) return
      const theme = readTheme()
      vrvpRef.current?.updateTheme(readVrvpTheme())
      chartRef.current.applyOptions({
        layout: { textColor: theme.text },
        grid: {
          vertLines: { color: theme.grid },
          horzLines: { color: theme.grid },
        },
        rightPriceScale: { borderColor: theme.grid },
        timeScale: { borderColor: theme.grid },
      })
      seriesRef.current.applyOptions({
        upColor: theme.up,
        downColor: theme.down,
        borderUpColor: theme.up,
        borderDownColor: theme.down,
        wickUpColor: theme.up,
        wickDownColor: theme.down,
      })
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

  // 2) 标的 / 时间范围变化 → 重新载入数据 + 更新 VRVP
  useEffect(() => {
    if (!ready || !seriesRef.current) return
    const candles = generateCandles(quote.symbol, timeframe, quote.prevClose)
    seriesRef.current.setData(toSeries(candles))
    lastCandleRef.current = toSeries(candles)[candles.length - 1] ?? null
    chartRef.current?.timeScale().fitContent()

    // Attach VRVP primitive first time; update data on subsequent renders
    if (!vrvpRef.current) {
      const prim = new VrvpPrimitive(candles, readVrvpTheme())
      seriesRef.current.attachPrimitive(prim)
      vrvpRef.current = prim
    } else {
      vrvpRef.current.updateData(candles)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, quote.symbol, quote.prevClose, timeframe])

  // 3) 实时价格 → 更新最后一根 K 线
  useEffect(() => {
    if (!ready || !seriesRef.current || !lastCandleRef.current) return
    const last = lastCandleRef.current
    const updated: CandlestickData = {
      time: last.time,
      open: last.open,
      high: Math.max(last.high, quote.price),
      low: Math.min(last.low, quote.price),
      close: quote.price,
    }
    lastCandleRef.current = updated
    seriesRef.current.update(updated)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote.price, ready])

  const change = quote.price - quote.prevClose
  const pct = (change / quote.prevClose) * 100
  const up = change >= 0
  const trendClass = up ? 'value-up' : 'value-down'

  return (
    <PanelShell
      icon="candlestick_chart"
      title={`${quote.symbol} · ${quote.name}`}
      hint={quote.market}
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className="quote-strip">
        <div className="quote-price-block">
          <span className={`quote-last md-typescale-headline-medium ${trendClass}`}>
            {fmtPrice(quote.price)}
          </span>
          <span className={`md-typescale-body-medium ${trendClass}`}>
            {fmtChange(change)} ({fmtPct(pct)}) {up ? '▲' : '▼'}
          </span>
        </div>
        <dl className="quote-stats md-typescale-body-small">
          <div><dt>开盘</dt><dd>{fmtPrice(quote.open)}</dd></div>
          <div><dt>最高</dt><dd className="value-up">{fmtPrice(quote.high)}</dd></div>
          <div><dt>最低</dt><dd className="value-down">{fmtPrice(quote.low)}</dd></div>
          <div><dt>昨收</dt><dd>{fmtPrice(quote.prevClose)}</dd></div>
          <div><dt>成交量</dt><dd>{fmtVolume(quote.volume)}</dd></div>
        </dl>
      </div>

      <md-tabs
        class="chart-tabs"
        active-tab-index={tfIndex}
        aria-label="时间范围"
        onchange={(e: Event) =>
          setTfIndex(
            (e.target as HTMLElement & { activeTabIndex: number })
              .activeTabIndex,
          )
        }
      >
        {TIMEFRAMES.map((tf) => (
          <md-secondary-tab key={tf}>{tf}</md-secondary-tab>
        ))}
      </md-tabs>

      <div className="chart-area">
        <span className="tv-chart-badge md-typescale-label-small">
          <b>{quote.symbol}</b> · {timeframe} · K线
        </span>
        <button
          className={`vp-toggle md-typescale-label-small${showVP ? ' active' : ''}`}
          title="切换成交量分布 (VRVP)"
          onClick={() => {
            const next = !showVP
            setShowVP(next)
            if (vrvpRef.current && seriesRef.current) {
              if (!next) seriesRef.current.detachPrimitive(vrvpRef.current)
              else seriesRef.current.attachPrimitive(vrvpRef.current)
            }
          }}
        >
          VP
        </button>
        <div
          ref={containerRef}
          className="tv-chart"
          role="img"
          aria-label={`${quote.name} ${timeframe} K线走势图`}
        />
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const PRICE_CHART_SPEC: PanelSpec<'chart'> = {
  type: 'chart',
  component: PriceChart,
  meta: {
    label: 'K线图表',
    icon: 'candlestick_chart',
    w: 6,
    h: 13,
    minW: 3,
    minH: 8,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['CHART', 'GP'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
