'use client'

import { useEffect, useRef, useState } from 'react'
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import { genFootprintBars, inferTick, type FootprintBar } from '@/lib/orderflow-data'
import { subscribeLane, type FootprintFrame } from '@/lib/kd-feed'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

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

/** 头部图例开关：卖量格 / 买量格 / POC 高亮 显隐 */
type FootprintShow = { sell: boolean; buy: boolean; poc: boolean }

/** 依据当前主题生成 footprint 系列样式（买=up 色，卖=down 色，POC=主题主色） */
function footprintOptions(
  theme: ReturnType<typeof readTheme>,
  tick: number,
  show: FootprintShow,
) {
  const NONE = 'rgba(0, 0, 0, 0)'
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
      visible: show.poc,
      backgroundColor: alpha(theme.accent, 0.14),
      borderColor: theme.accent,
      borderWidth: 1,
    },
    style: {
      fontSize: 10,
      textColor: theme.text,
      bidTextColor: show.sell ? theme.down : NONE,
      askTextColor: show.buy ? theme.up : NONE,
      neutralTextColor: theme.text,
      positiveDeltaColor: theme.up,
      negativeDeltaColor: theme.down,
      bullishCandleColor: theme.up,
      bearishCandleColor: theme.down,
      candleWickColor: theme.text,
      candleBorderColor: theme.text,
      bidFillColor: show.sell ? alpha(theme.down, 0.34) : NONE,
      askFillColor: show.buy ? alpha(theme.up, 0.34) : NONE,
      buyImbalanceColor: show.buy ? theme.up : NONE,
      sellImbalanceColor: show.sell ? theme.down : NONE,
      buyImbalanceFillColor: show.buy ? alpha(theme.up, 0.5) : NONE,
      sellImbalanceFillColor: show.sell ? alpha(theme.down, 0.5) : NONE,
      stackedBuyImbalanceFillColor: show.buy ? alpha(theme.up, 0.68) : NONE,
      stackedSellImbalanceFillColor: show.sell ? alpha(theme.down, 0.68) : NONE,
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
const MIN_BARS_FOR_FULL_RENDER = 3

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
  const [barCount, setBarCount] = useState(0)
  const [seqRange, setSeqRange] = useState<{ from: number; to: number } | null>(null)
  const [show, setShow] = useState<FootprintShow>({ sell: true, buy: true, poc: true })
  const showRef = useRef(show)
  showRef.current = show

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
        OFC.createFootprintSeries(footprintOptions(theme, tickRef.current, showRef.current)),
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
        footprintOptions(theme, tickRef.current, showRef.current) as unknown as CustomSeriesOptions,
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

  // 2) 标的变化 → 用确定性首帧填充可视区间（SSR-safe 初始渲染）
  useEffect(() => {
    if (!ready || !seriesRef.current || !chartRef.current) return
    const tick = inferTick(quote.prevClose)
    tickRef.current = tick
    const theme = readTheme()
    seriesRef.current.applyOptions(
      footprintOptions(theme, tick, showRef.current) as unknown as CustomSeriesOptions,
    )

    // 锚定到当前实时价（而非昨收），保证后续实时推进与历史序列衔接；
    // BAR_COUNT 覆盖的根数足够填满可视区间，避免大片黑屏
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
    setBarCount(bars.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, quote.symbol, quote.prevClose])

  // 3) 订阅 kd-feed 'footprint' lane：单一主时钟推进当前 bar，跨分钟滚动开新 bar
  useEffect(() => {
    if (!ready) return
    const unsub = subscribeLane(quote.symbol, 'footprint', (frame, seq) => {
      const f = frame as FootprintFrame
      if (!seriesRef.current || !chartRef.current || f.bars.length === 0) return
      barsRef.current = f.bars
      const last = f.bars[f.bars.length - 1]
      // 首次接到新 bar 数组（或 bar 数变化）需要整段 setData 以同步新增 bar；
      // 否则只 update 末尾 bar，避免整表重排的开销
      if (f.bars.length !== barCount) {
        seriesRef.current.setData(f.bars.map((b) => ({ ...b, time: b.time as UTCTimestamp })))
        chartRef.current.timeScale().setVisibleLogicalRange({
          from: f.bars.length - VISIBLE_BARS,
          to: f.bars.length + 0.5,
        })
        setBarCount(f.bars.length)
      } else {
        seriesRef.current.update({ ...last, time: last.time as UTCTimestamp })
      }
      setStats({ delta: last.delta, total: last.totalVolume, poc: last.pocPrice })
      setSeqRange((prev) => ({ from: prev?.from ?? seq, to: seq }))
    })
    return unsub
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, quote.symbol, barCount])

  // 图例开关变化 → 重新应用系列样式（隐藏侧渲染为全透明）
  useEffect(() => {
    if (!ready || !seriesRef.current) return
    seriesRef.current.applyOptions(
      footprintOptions(readTheme(), tickRef.current, show) as unknown as CustomSeriesOptions,
    )
  }, [ready, show])

  const deltaUp = (stats?.delta ?? 0) >= 0
  const insufficientData = barCount > 0 && barCount < MIN_BARS_FOR_FULL_RENDER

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
          <button
            type="button"
            className="fp-toggle no-drag"
            aria-pressed={show.sell}
            aria-label="显示/隐藏卖量"
            onClick={() => setShow((s) => ({ ...s, sell: !s.sell }))}
          >
            <i className="fp-dot fp-dot-sell" /> 卖
          </button>
          <button
            type="button"
            className="fp-toggle no-drag"
            aria-pressed={show.buy}
            aria-label="显示/隐藏买量"
            onClick={() => setShow((s) => ({ ...s, buy: !s.buy }))}
          >
            <i className="fp-dot fp-dot-buy" /> 买
          </button>
          <button
            type="button"
            className="fp-toggle no-drag"
            aria-pressed={show.poc}
            aria-label="显示/隐藏 POC 高亮"
            onClick={() => setShow((s) => ({ ...s, poc: !s.poc }))}
          >
            <i className="fp-dot fp-dot-poc" /> POC
          </button>
        </span>
      </div>
      <div className="footprint-chart-wrap" style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <div
          className="footprint-fixture-tag md-typescale-label-small"
          style={{
            position: 'absolute',
            top: 6,
            left: 8,
            zIndex: 2,
            padding: '2px 6px',
            background: 'color-mix(in srgb, var(--md-sys-color-surface) 70%, transparent)',
            border: '1px solid var(--md-sys-color-outline-variant)',
            color: 'var(--md-sys-color-on-surface-variant)',
            pointerEvents: 'none',
          }}
          aria-hidden="true"
        >
          FIXTURE FOOTPRINT · 1m — 由 TradeFrame 回放序列生成
          {seqRange && ` · seq ${seqRange.from}–${seqRange.to}`}
        </div>
        <div
          ref={containerRef}
          className="footprint-chart"
          role="img"
          aria-label={`${quote.name} 1分钟足迹图（买卖量阶梯）`}
        />
        {insufficientData && (
          <div
            className="footprint-partial-data md-typescale-body-medium"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 3,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              padding: '0 24px',
              background: 'var(--md-sys-color-surface)',
              color: 'var(--md-sys-color-on-surface-variant)',
            }}
            role="status"
          >
            PARTIAL DATA — 需要成交聚合帧才能渲染完整足迹。当前源仅提供 K 线 + 逐笔。
          </div>
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const FOOTPRINT_SPEC: PanelSpec<'footprint'> = {
  type: 'footprint',
  component: FootprintPanel,
  meta: {
    label: '足迹图 FOOTPRINT',
    icon: 'grid_on',
    w: 5,
    h: 16,
    minW: 4,
    minH: 10,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['FLOW', 'FOOT', 'FP'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
