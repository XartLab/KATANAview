'use client'

// 复用图表引擎：lightweight-charts + kd-feed candle 订阅。
// 主图 (TTWorkbenchFrame) 与 MiniChart 共用；随主题切换重新取色。
import { useEffect, useRef } from 'react'
import {
  AreaSeries,
  CandlestickSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts'
import { useKdFeed } from '@/lib/kd-feed/provider'
import type { CandleMsg, Timeframe } from '@/lib/kd-feed/types'

function cssVar(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

export type ChartKind = 'candles' | 'area'

export function ChartEngine({
  symbol,
  timeframe,
  kind = 'candles',
  compact = false,
}: {
  symbol: string
  timeframe: Timeframe
  kind?: ChartKind
  compact?: boolean
}) {
  const { source } = useKdFeed()
  const wrapRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | ISeriesApi<'Area'> | null>(null)

  // 建图 + 主题取色
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return

    const up = cssVar('--term-up', '#26a69a')
    const down = cssVar('--term-down', '#ef5350')
    const text = cssVar('--term-chart-text', '#9598a1')
    const grid = cssVar('--term-chart-grid', '#2a2e39')

    const chart = createChart(el, {
      layout: {
        background: { color: 'transparent' },
        textColor: text,
        fontFamily: "var(--font-roboto-mono), 'Roboto Mono', monospace",
        fontSize: compact ? 9 : 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: grid, visible: !compact },
        horzLines: { color: grid, visible: !compact },
      },
      rightPriceScale: { borderColor: grid, visible: !compact },
      timeScale: { borderColor: grid, timeVisible: true, secondsVisible: false, visible: !compact },
      crosshair: { mode: compact ? 0 : 1 },
      handleScroll: !compact,
      handleScale: !compact,
      autoSize: true,
    })
    chartRef.current = chart

    if (kind === 'candles') {
      seriesRef.current = chart.addSeries(CandlestickSeries, {
        upColor: up,
        downColor: down,
        borderUpColor: up,
        borderDownColor: down,
        wickUpColor: up,
        wickDownColor: down,
      })
    } else {
      seriesRef.current = chart.addSeries(AreaSeries, {
        lineColor: up,
        topColor: `color-mix(in srgb, ${up} 40%, transparent)`,
        bottomColor: `color-mix(in srgb, ${up} 2%, transparent)`,
        lineWidth: 2,
      })
    }

    // 主题变化 → 重新取色
    const onTheme = () => {
      const u = cssVar('--term-up', up)
      const d = cssVar('--term-down', down)
      chart.applyOptions({
        layout: { textColor: cssVar('--term-chart-text', text) },
        grid: {
          vertLines: { color: cssVar('--term-chart-grid', grid) },
          horzLines: { color: cssVar('--term-chart-grid', grid) },
        },
      })
      if (kind === 'candles') {
        ;(seriesRef.current as ISeriesApi<'Candlestick'>).applyOptions({
          upColor: u, downColor: d, borderUpColor: u, borderDownColor: d, wickUpColor: u, wickDownColor: d,
        })
      } else {
        ;(seriesRef.current as ISeriesApi<'Area'>).applyOptions({
          lineColor: u,
          topColor: `color-mix(in srgb, ${u} 40%, transparent)`,
          bottomColor: `color-mix(in srgb, ${u} 2%, transparent)`,
        })
      }
    }
    window.addEventListener('terminal-theme-change', onTheme)

    return () => {
      window.removeEventListener('terminal-theme-change', onTheme)
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
    }
  }, [kind, compact])

  // 订阅 candle：初始 setData + 实时更新最后一根
  useEffect(() => {
    const series = seriesRef.current
    const chart = chartRef.current
    if (!series || !chart) return
    let seeded = false

    const unsub = source.subscribe(
      { channel: 'candle', symbol, timeframe },
      (msg: CandleMsg) => {
        if (!seeded) {
          if (kind === 'candles') {
            ;(series as ISeriesApi<'Candlestick'>).setData(
              msg.candles.map((c) => ({
                time: c.time as Time,
                open: c.open,
                high: c.high,
                low: c.low,
                close: c.close,
              })),
            )
          } else {
            ;(series as ISeriesApi<'Area'>).setData(
              msg.candles.map((c) => ({ time: c.time as Time, value: c.close })),
            )
          }
          chart.timeScale().fitContent()
          seeded = true
        } else {
          const c = msg.last
          if (kind === 'candles') {
            ;(series as ISeriesApi<'Candlestick'>).update({
              time: c.time as Time,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            })
          } else {
            ;(series as ISeriesApi<'Area'>).update({ time: c.time as Time, value: c.close })
          }
        }
      },
    )
    return unsub
  }, [source, symbol, timeframe, kind])

  return <div ref={wrapRef} className="chart-engine-canvas" />
}
