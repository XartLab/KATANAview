'use client'

import { useEffect, useRef, useState } from 'react'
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
import type { ChartEngineAdapter } from '@/lib/chart-engine'
import { chartAdapters, createFallbackAdapter } from '@/lib/chart-adapters'
import { LightweightChartsAdapter } from '@/lib/lightweight-charts-adapter'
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
  const adapterRef = useRef<ChartEngineAdapter | null>(null)
  const lastCandleRef = useRef<Candle | null>(null)
  const vrvpRef = useRef<VrvpPrimitive | null>(null)
  const [ready, setReady] = useState(false)
  const [showVP, setShowVP] = useState(true)
  const [usingFallback, setUsingFallback] = useState(false)

  // 1) 创建图表（仅挂载一次，经 ChartEngineAdapter——业务组件不直绑 lightweight-charts）
  useEffect(() => {
    let disposed = false

    async function init() {
      if (!containerRef.current) return
      const theme = readTheme()
      const entry = chartAdapters.lightweight
      let adapter: ChartEngineAdapter
      let fellBack = false

      // vendor 初始化失败 → 换 ChartAdapterFallback，仍出基本K线（issue #11 验收标准）
      try {
        if (entry.status !== 'active') throw new Error('lightweight adapter not active')
        adapter = entry.create()
        await adapter.create(containerRef.current, theme)
      } catch (err) {
        console.error('[price-chart] LightweightChartsAdapter init failed, falling back', err)
        adapter = createFallbackAdapter()
        await adapter.create(containerRef.current, theme)
        fellBack = true
      }

      if (disposed) {
        adapter.destroy()
        return
      }

      adapterRef.current = adapter
      setUsingFallback(fellBack)
      setReady(true)
    }

    init()

    // 主题切换 → 重新取色（沿用仓内既有 'terminal-theme-change' 约定）
    const onThemeChange = () => {
      const adapter = adapterRef.current
      if (!adapter) return
      const theme = readTheme()
      vrvpRef.current?.updateTheme(readVrvpTheme())
      adapter.applyTheme(theme)
    }
    window.addEventListener('terminal-theme-change', onThemeChange)

    return () => {
      disposed = true
      window.removeEventListener('terminal-theme-change', onThemeChange)
      adapterRef.current?.destroy()
      adapterRef.current = null
      vrvpRef.current = null
    }
  }, [])

  // 2) 标的 / 时间范围变化 → 重新载入数据 + 更新 VRVP（VRVP 是 lightweight-charts 专属 primitive，
  //    经逃生舱挂载，fallback 引擎下跳过——不是通用图表能力，不进 adapter 接口）
  useEffect(() => {
    const adapter = adapterRef.current
    if (!ready || !adapter) return
    const candles = generateCandles(quote.symbol, timeframe, quote.prevClose)
    adapter.setCandles(candles)
    lastCandleRef.current = candles[candles.length - 1] ?? null

    if (adapter instanceof LightweightChartsAdapter) {
      const series = adapter.getSeriesForVendorExtensions()
      if (series) {
        if (!vrvpRef.current) {
          const prim = new VrvpPrimitive(candles, readVrvpTheme())
          if (showVP) series.attachPrimitive(prim)
          vrvpRef.current = prim
        } else {
          vrvpRef.current.updateData(candles)
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, quote.symbol, quote.prevClose, timeframe])

  // 3) 实时价格 → 更新最后一根 K 线
  useEffect(() => {
    const adapter = adapterRef.current
    if (!ready || !adapter || !lastCandleRef.current) return
    const last = lastCandleRef.current
    const updated: Candle = {
      ...last,
      high: Math.max(last.high, quote.price),
      low: Math.min(last.low, quote.price),
      close: quote.price,
    }
    lastCandleRef.current = updated
    adapter.updateLastCandle(updated)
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
        {usingFallback && (
          <span
            className="tv-chart-badge md-typescale-label-small"
            style={{ right: 8, left: 'auto' }}
            title="图表引擎初始化失败，已切换到兜底渲染器"
          >
            FALLBACK RENDERER
          </span>
        )}
        {!usingFallback && (
          <button
            className={`vp-toggle md-typescale-label-small${showVP ? ' active' : ''}`}
            title="切换成交量分布 (VRVP)"
            onClick={() => {
              const next = !showVP
              setShowVP(next)
              const adapter = adapterRef.current
              if (vrvpRef.current && adapter instanceof LightweightChartsAdapter) {
                const series = adapter.getSeriesForVendorExtensions()
                if (series) {
                  if (!next) series.detachPrimitive(vrvpRef.current)
                  else series.attachPrimitive(vrvpRef.current)
                }
              }
            }}
          >
            VP
          </button>
        )}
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
