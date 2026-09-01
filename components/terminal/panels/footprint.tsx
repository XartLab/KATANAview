'use client'

import { useEffect, useRef, useState } from 'react'
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import { genFootprintBars, inferTick, type FootprintBar } from '@/lib/orderflow-data'
import { subscribeLane, type FootprintFrame } from '@/lib/kd-feed'
import { aggregateTradesToFootprintBars, useOrderflowTrades } from '@/lib/orderflow-live'
import { PanelShell } from '../panel-shell'
import { SettingsPopover, FieldSpecForm } from '../settings-drawer'
import type { PanelSpec } from '@/lib/panel-spec'
import {
  cycleFootprintMode,
  defaultFootprintSettings,
  footprintModeToTextMode,
  isPlaceholderModeValue,
  FOOTPRINT_FIELD_SPECS,
  type FootprintMode,
  type FootprintSettings,
} from '@/lib/footprint-modes'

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
    accent:
      cssVar('--term-series-accent') || cssVar('--md-sys-color-primary') || '#f5a623',
  }
}

/** 头部图例开关：卖量格 / 买量格 / POC 高亮 显隐（图例开关独立于设置抽屉的 showPoc——
 *  图例是"本次会话临时看/不看"，设置抽屉是随工作区持久化的 config，两者叠加生效） */
type FootprintShow = { sell: boolean; buy: boolean; poc: boolean }

/** config 落盘值 → FootprintSettings，缺字段落回 defaultFootprintSettings（tick 变化时重新算默认阈值不受影响，
 *  tickSize 本身由 quote 推导，不从 config 读——config 只存用户可调的显示/判定项） */
function readFootprintSettings(
  config: Record<string, unknown> | undefined,
  tickSize: number,
): FootprintSettings {
  const base = defaultFootprintSettings(tickSize)
  if (!config) return base
  const c = config as Partial<FootprintSettings>
  return {
    ...base,
    mode: typeof c.mode === 'string' ? (c.mode as FootprintMode) : base.mode,
    showPoc: typeof c.showPoc === 'boolean' ? c.showPoc : base.showPoc,
    drawBorders: typeof c.drawBorders === 'boolean' ? c.drawBorders : base.drawBorders,
    showImbalance: typeof c.showImbalance === 'boolean' ? c.showImbalance : base.showImbalance,
    imbalanceRatio: typeof c.imbalanceRatio === 'number' ? c.imbalanceRatio : base.imbalanceRatio,
    stackedImbalanceMinCount:
      typeof c.stackedImbalanceMinCount === 'number'
        ? c.stackedImbalanceMinCount
        : base.stackedImbalanceMinCount,
  }
}

/** 依据当前主题 + 模式设置生成 footprint 系列样式（买=up 色，卖=down 色，POC=主题主色）。
 *  mode 决定 ladder.textMode（OFC 原生三态渲染：bid-ask 双列/total 总量单列/delta 差值单列），
 *  imbalance 相关字段直接对齐 FootprintSettings，不在此处另起一套判定——OFC 内部按同一份
 *  imbalanceRatio/stackedImbalanceLength 渲染高亮，与 lib/footprint-modes.ts 的 computeImbalances
 *  （供设置面板/单测独立验证）对同一份 bar 数据保证一致结论。 */
function footprintOptions(
  theme: ReturnType<typeof readTheme>,
  tick: number,
  show: FootprintShow,
  settings: FootprintSettings,
) {
  const NONE = 'rgba(0, 0, 0, 0)'
  return {
    ladder: {
      priceStep: tick,
      textMode: footprintModeToTextMode(settings.mode),
      highlightImbalances: settings.showImbalance,
      highlightStackedImbalances: settings.showImbalance,
      highlightImbalanceText: settings.showImbalance,
      imbalanceRatio: settings.imbalanceRatio,
      stackedImbalanceLength: settings.stackedImbalanceMinCount,
      borderWidth: settings.drawBorders ? 1 : 0,
      cellBorderWidth: settings.drawBorders ? 1 : 0,
      minOpacity: 0.12,
      maxOpacity: 0.85,
    },
    candle: { widthRatio: 0.12, minWidth: 3, maxWidth: 9, gap: 0 },
    layout: { barWidth: { min: 30, max: '100%' as const } },
    pointOfControl: {
      visible: show.poc && settings.showPoc,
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
  config,
  onConfigChange,
}: {
  quote: Quote
  onClose?: () => void
  /** 模式/POC/失衡设置（issue #13），走 PanelInstance.config 随工作区持久化；未传入时按出厂默认处理。 */
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  const liveTrades = useOrderflowTrades(quote.symbol)
  const realOrderflow = liveTrades.source !== null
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

  // 模式化设置（issue #13）：mode/POC/边框/失衡阈值，随 PanelInstance.config 持久化
  const settings = readFootprintSettings(config, tickRef.current)
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  function updateSettings(patch: Partial<FootprintSettings>) {
    onConfigChange?.({ ...(config ?? {}), ...patch })
  }

  // 设置齿轮 + FieldSpecForm 抽屉（复用 issue #19 的通用渲染器）
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  /** Shift+K / 滚轮切换模式热切（spec 交互枚举 1/3），只在已实现模式间循环 */
  function stepMode(direction: 1 | -1) {
    const next = cycleFootprintMode(settingsRef.current.mode, direction)
    updateSettings({ mode: next })
  }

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
        OFC.createFootprintSeries(
          footprintOptions(theme, tickRef.current, showRef.current, settingsRef.current),
        ),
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
        footprintOptions(
          theme,
          tickRef.current,
          showRef.current,
          settingsRef.current,
        ) as unknown as CustomSeriesOptions,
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
    if (!ready || !seriesRef.current || !chartRef.current || realOrderflow) return
    const tick = inferTick(quote.prevClose)
    tickRef.current = tick
    const theme = readTheme()
    seriesRef.current.applyOptions(
      footprintOptions(theme, tick, showRef.current, settingsRef.current) as unknown as CustomSeriesOptions,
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
  }, [ready, quote.symbol, quote.prevClose, realOrderflow])

  // 3) 订阅 kd-feed 'footprint' lane：单一主时钟推进当前 bar，跨分钟滚动开新 bar
  useEffect(() => {
    if (!ready || realOrderflow) return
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
  }, [ready, quote.symbol, barCount, realOrderflow])
  // Real provider path: derive bars solely from validated source trades.
  // No source rows means an empty chart, never generated footprint bars.
  useEffect(() => {
    if (!ready || !realOrderflow || !seriesRef.current || !chartRef.current) return
    const tick = inferTick(quote.price)
    tickRef.current = tick
    const bars = aggregateTradesToFootprintBars(liveTrades.trades, tick, Date.now(), BAR_COUNT)
    barsRef.current = bars
    seriesRef.current.setData(bars.map((bar) => ({ ...bar, time: bar.time as UTCTimestamp })))
    setBarCount(bars.length)
    setSeqRange(null)
    const last = bars[bars.length - 1]
    if (!last) {
      setStats(null)
      return
    }
    setStats({ delta: last.delta, total: last.totalVolume, poc: last.pocPrice })
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, bars.length - VISIBLE_BARS),
      to: bars.length + 0.5,
    })
  }, [ready, realOrderflow, liveTrades.trades, quote.price])

  // 图例开关 / 模式设置变化 → 重新应用系列样式（隐藏侧渲染为全透明；
  // mode/POC/边框/失衡阈值改动 ≤200ms 内生效，对齐 spec 验收标准 4——
  // 这里是纯 applyOptions 同步调用，不经过额外节流/防抖）
  useEffect(() => {
    if (!ready || !seriesRef.current) return
    seriesRef.current.applyOptions(
      footprintOptions(readTheme(), tickRef.current, show, settings) as unknown as CustomSeriesOptions,
    )
    // settings 是每次渲染重新派生的普通对象（非 state），用其字段值做依赖比较，
    // 避免因引用不同每次 render 都重新 applyOptions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ready,
    show,
    settings.mode,
    settings.showPoc,
    settings.drawBorders,
    settings.showImbalance,
    settings.imbalanceRatio,
    settings.stackedImbalanceMinCount,
  ])

  // Shift+K（spec 交互枚举 1）/ 鼠标滚轮（枚举 3）在图表容器上切换足迹模式
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    function onKeyDown(e: KeyboardEvent) {
      if (e.shiftKey && (e.key === 'K' || e.key === 'k')) {
        e.preventDefault()
        stepMode(1)
      }
    }
    function onWheel(e: WheelEvent) {
      e.preventDefault()
      stepMode(e.deltaY > 0 ? 1 : -1)
    }

    el.addEventListener('keydown', onKeyDown)
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('keydown', onKeyDown)
      el.removeEventListener('wheel', onWheel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  const deltaUp = (stats?.delta ?? 0) >= 0
  const insufficientData = barCount > 0 && barCount < MIN_BARS_FOR_FULL_RENDER
  const noRealData = realOrderflow && liveTrades.trades.length === 0
  const modeLabel =
    FOOTPRINT_FIELD_SPECS[0].options?.find((o) => o.value === settings.mode)?.label ?? settings.mode

  return (
    <PanelShell
      icon="grid_on"
      title={`${quote.symbol} · 足迹图`}
      hint="1m Footprint"
      onClose={onClose}
      bodyClassName="footprint-body"
      headerExtra={
        <>
          {realOrderflow && (
            <span
              className={`footprint-source-tag is-${liveTrades.status.toLowerCase()} md-typescale-label-small`}
              role="status"
              title={liveTrades.error?.message}
            >
              {liveTrades.status}
            </span>
          )}
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="足迹模式设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover anchorRef={settingsBtnRef} onRequestClose={() => setSettingsOpen(false)}>
              <FieldSpecForm
                schema={FOOTPRINT_FIELD_SPECS}
                values={settings as unknown as Record<string, boolean | string | number>}
                onChange={(next) => {
                  const nextMode = next.mode
                  // '__more__' 是禁用占位项（spec 验收标准 12），选中不写入 config，模式保持不变
                  if (typeof nextMode === 'string' && isPlaceholderModeValue(nextMode)) {
                    const { mode: _ignored, ...rest } = next
                    updateSettings(rest as Partial<FootprintSettings>)
                    return
                  }
                  updateSettings(next as Partial<FootprintSettings>)
                }}
              />
            </SettingsPopover>
          )}
        </>
      }
    >
      <div className="footprint-strip md-typescale-label-small">
        <span className="fp-stat">
          <span className="fp-k">模式</span>
          <span className="num">{modeLabel}</span>
        </span>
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
          {realOrderflow
            ? `${liveTrades.status} FOOTPRINT · REAL ${liveTrades.source ?? ''}`
            : `FIXTURE FOOTPRINT · 1m — 由 TradeFrame 回放序列生成${seqRange ? ` · seq ${seqRange.from}–${seqRange.to}` : ''}`}
        </div>
        <div
          ref={containerRef}
          className="footprint-chart"
          role="img"
          aria-label={`${quote.name} 1分钟足迹图（买卖量阶梯）— Shift+K 或滚轮切换模式`}
          tabIndex={0}
        />
        {(insufficientData || noRealData) && (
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
            {noRealData ? `NO REAL DATA — ${liveTrades.status}${liveTrades.error ? ` · ${liveTrades.error.message}` : ''}` : 'PARTIAL DATA — 需要成交聚合帧才能渲染完整足迹。当前源仅提供 K 线 + 逐笔。'}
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
  // 非空 settings 数组是 panel-registry.tsx 判断"该面板需要 config/onConfigChange prop"的唯一信号
  // （见 withSettingsProps）；真正渲染走通用 FieldSpecForm（settings-drawer.tsx），非自定义抽屉。
  settings: FOOTPRINT_FIELD_SPECS,
}
