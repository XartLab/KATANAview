'use client'

/**
 * LiquidityHeatmapPanel  —  Bookmap-style orderbook liquidity heatmap
 *
 * Price axis: vertical (right side), scrolls with price.
 * Time axis: horizontal (newest on right, scrolls leftward).
 *
 * Each column = one snapshot.  Each row = one price tick.
 * Cell color intensity = bid/ask order size at that price (hot=large order).
 * Large orders (≥ block threshold) are drawn as solid circles (bubbles).
 *
 * issue #14：历史列存储收口到 HeatmapRingBuffer（固定容量环形缓冲，列数封顶可证、
 * 热路径零分配稳态）；强度归一化从"全窗口绝对 max"换成自适应分位数（IntensityScaler，
 * 单面大墙不再把其余全图压黑）；容量/强度/衰减/列宽/色带经 FieldSpec 设置 schema
 * 按实例覆盖，默认值全部读 lib/interactionTokens.ts。
 *
 * 色带铁律：色相 100% 来自 CSS 变量（--term-hm-*，见 app/terminal.css），本文件只管
 * alpha/强度。色阶表示相对挂单密度，不构成方向性预测（见 docs/ux/atas-capture/
 * heatmap-depthmap.md saturationMeaning）。
 *
 * Real L2 data via useBinanceL2. A supported Binance symbol never falls
 * back to simulated data after a connection failure; synthetic fixture data
 * remains explicit for non-Binance/demo symbols only.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { PanelShell } from '../panel-shell'
import { SettingsPopover, FieldSpecForm } from '../settings-drawer'
import {
  formatBinanceLastUpdated,
  useBinanceL2,
} from '@/lib/use-binance-l2'
import { BINANCE_DEPTH_REST_LIMIT } from '@/lib/binance-depth'

import { seedOrderBook } from '@/lib/orderflow-data'
import type { Quote } from '@/lib/market-data'
import { fmtPrice } from '@/lib/market-data'
import { subscribeLane, subscribeFeedStatus, type LiquidityFrame } from '@/lib/kd-feed'
import type { PanelSpec, FieldSpec } from '@/lib/panel-spec'
import {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  intensityToAlpha,
  type HeatColumn,
  type IntensityMode,
} from '@/lib/heatmap-ring-buffer'
import {
  VgpuHeatmapRenderer,
  type VgpuHeatLevel,
  type VgpuHeatmapPalette,
} from '@/lib/vgpu-heatmap-renderer'
import { clearRendererStats, reportRendererStats } from '@/lib/perfTelemetry'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'

// ─── Types ───────────────────────────────────────────────────────────────────

type HeatmapColors = {
  bid: string
  ask: string
  price: string
  grid: string
  bg: string
  text: string
  crosshair: string
}

type Props = {
  quote: Quote
  onClose: () => void
  /** 面板实例设置（issue #14）：容量/强度/衰减/列宽/色带，随工作区持久化 */
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}

// ─── Canvas constants ─────────────────────────────────────────────────────────

const PRICE_AXIS_W = 52       // px for price labels on right
const TICK_COUNT = 60         // visible price rows

// ─── 设置 schema（issue #14）：默认值全部读 token——token 是唯一出厂真相源 ────────

const LHM_SETTINGS: FieldSpec[] = [
  {
    key: 'capacity',
    label: '历史列数上限',
    kind: 'number',
    default: INTERACTION_TOKENS.visibility.maxHeatmapColumns,
  },
  {
    key: 'intensityMode',
    label: '强度归一化',
    kind: 'select',
    default: 'adaptive',
    options: [
      { value: 'adaptive', label: '自适应（分位数）' },
      { value: 'max', label: '滚动最大值' },
    ],
  },
  {
    key: 'intensity',
    label: '强度上限（alpha）',
    kind: 'number',
    default: INTERACTION_TOKENS.colorIntensity.heatmapAlphaMax,
  },
  {
    key: 'columnDecay',
    label: '列衰减系数',
    kind: 'number',
    default: INTERACTION_TOKENS.colorIntensity.heatmapColumnDecay,
  },
  {
    key: 'colWidth',
    label: '列宽（px·密度）',
    kind: 'number',
    default: INTERACTION_TOKENS.density.heatmapColumnWidth,
  },
  {
    key: 'palette',
    label: '色带',
    kind: 'select',
    default: 'classic',
    options: [
      { value: 'classic', label: '经典双色' },
      { value: 'mono', label: '单色密度' },
      { value: 'contrast', label: '高对比' },
    ],
  },
]

type LhmPalette = 'classic' | 'mono' | 'contrast'

type LhmConfig = {
  capacity: number
  intensityMode: IntensityMode
  intensity: number
  columnDecay: number
  colWidth: number
  palette: LhmPalette
}

function clampNum(v: unknown, dflt: number, lo: number, hi: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : dflt
  return Math.min(hi, Math.max(lo, n))
}

/** config → 有效配置：缺省回 token，越界钳位（设置抽屉数字输入无内建范围校验） */
function readLhmConfig(config: Record<string, unknown> | undefined): LhmConfig {
  const t = INTERACTION_TOKENS
  const palette = config?.palette
  return {
    capacity: Math.round(clampNum(config?.capacity, t.visibility.maxHeatmapColumns, 60, 4000)),
    intensityMode: config?.intensityMode === 'max' ? 'max' : 'adaptive',
    intensity: clampNum(config?.intensity, t.colorIntensity.heatmapAlphaMax, 0.1, 1),
    columnDecay: clampNum(config?.columnDecay, t.colorIntensity.heatmapColumnDecay, 0.9, 1),
    colWidth: clampNum(config?.colWidth, t.density.heatmapColumnWidth, 1, 12),
    palette: palette === 'mono' || palette === 'contrast' ? palette : 'classic',
  }
}

// ─── Color helpers ────────────────────────────────────────────────────────────

/** 色带 → CSS 变量名（色相定义全部在 app/terminal.css，本文件零硬编码色相语义） */
function paletteVars(p: LhmPalette): { bid: string; ask: string; bidFb: string; askFb: string } {
  switch (p) {
    case 'mono':
      return { bid: '--term-hm-mono', ask: '--term-hm-mono', bidFb: '#4fc3f7', askFb: '#4fc3f7' }
    case 'contrast':
      return { bid: '--term-hm-contrast-bid', ask: '--term-hm-contrast-ask', bidFb: '#22d3ee', askFb: '#fb923c' }
    default:
      return { bid: '--term-hm-bid', ask: '--term-hm-ask', bidFb: '#4ee38a', askFb: '#ff5449' }
  }
}

function readColors(palette: LhmPalette): HeatmapColors {
  const s = getComputedStyle(document.documentElement)
  const get = (v: string) => s.getPropertyValue(v).trim()
  const pv = paletteVars(palette)
  const bidValue = get(pv.bid)
  const askValue = get(pv.ask)
  const fallbackBid = palette === 'mono' ? get('--kd-status') : get('--term-up')
  const fallbackAsk = palette === 'mono' ? get('--kd-status') : get('--term-down')
  return {
    bid: bidValue && !bidValue.includes('var(') ? bidValue : fallbackBid || pv.bidFb,
    ask: askValue && !askValue.includes('var(') ? askValue : fallbackAsk || pv.askFb,
    price: get('--md-sys-color-on-surface') || '#e0d6c8',
    grid: get('--md-sys-color-outline-variant') || '#3a342a',
    bg: get('--md-sys-color-surface') || '#16120e',
    text: get('--md-sys-color-on-surface-variant') || '#9a8f85',
    crosshair: get('--md-sys-color-primary') || '#7c6af5',
  }
}

function colorToRgb(value: string, fallback: readonly [number, number, number]): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) {
    const n = Number.parseInt(hex[1], 16)
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value)
  if (!rgb) return [fallback[0], fallback[1], fallback[2]]
  return [
    Number.parseFloat(rgb[1]) / 255,
    Number.parseFloat(rgb[2]) / 255,
    Number.parseFloat(rgb[3]) / 255,
  ]
}

function gpuPalette(colors: HeatmapColors): VgpuHeatmapPalette {
  return {
    bid: colorToRgb(colors.bid, [0.3, 0.8, 0.5]),
    ask: colorToRgb(colors.ask, [0.9, 0.2, 0.3]),
    bg: colorToRgb(colors.bg, [0.025, 0.03, 0.04]),
  }
}


type OverlaySnapshot = { buffer: HeatmapRingBuffer; price: number; tick: number } | null
type OverlayBus = {
  state: OverlaySnapshot
  size: { w: number; h: number }
  /** useSyncExternalStore 的快照：必须是「不变即同一个值」的标量，所以用递增计数而不是对象 */
  version: number
  subs: Set<() => void>
}

function emitOverlayState(bus: OverlayBus, next: OverlaySnapshot | ((prev: OverlaySnapshot) => OverlaySnapshot)): void {
  bus.state = typeof next === 'function' ? next(bus.state) : next
  bus.version += 1
  for (const cb of bus.subs) cb()
}

function emitOverlaySize(bus: OverlayBus, w: number, h: number): void {
  if (bus.size.w === w && bus.size.h === h) return
  bus.size = { w, h }
  bus.version += 1
  for (const cb of bus.subs) cb()
}

/**
 * DOM 标注层（价格轴 / 时间轴 / 现价线 / 买卖墙 / 十字光标 + tooltip）。
 *
 * 独立成叶子组件的理由是频率：数据到达是 2Hz（kd-feed fixture）到约 20Hz（Binance @depth@100ms），
 * 鼠标移动更是 60–120Hz，而这一层每次重渲染都要重算 60 档价格标签与 4 个时间标签，
 * 还要对最新一列的全部价位做一次 Map 遍历找买卖墙。放在面板顶层时，这些开销会连同
 * PanelShell、header 徽章、设置弹层、两块 canvas 元素一起重跑。
 *
 * 父组件只保留 wrapRef 与两块 canvas；数据经 OverlayBus 直达本组件，十字光标 state 也只住在这里。
 */
function HeatmapOverlay({
  bus,
  wrapRef,
  bufferRef,
  tickRef,
  priceRef,
  cfgRef,
  colWidth,
  fallbackPrice,
}: {
  bus: OverlayBus
  wrapRef: React.RefObject<HTMLDivElement | null>
  bufferRef: React.RefObject<HeatmapRingBuffer | null>
  tickRef: React.RefObject<number>
  priceRef: React.RefObject<number>
  cfgRef: React.RefObject<LhmConfig>
  colWidth: number
  fallbackPrice: number
}) {
  const subscribe = useCallback(
    (cb: () => void) => {
      bus.subs.add(cb)
      return () => {
        bus.subs.delete(cb)
      }
    },
    [bus],
  )
  const getVersion = useCallback(() => bus.version, [bus])
  useSyncExternalStore(subscribe, getVersion, getVersion)
  // 十字光标不走 React state：mousemove 是 60–120Hz，走 state 等于每次移动都重渲染整个标注层
  // （21 个价格标签 + 4 个时间标签 + 找买卖墙的全档 Map 遍历都要重跑）。实测那样悬停 p99 = 83.4ms，
  // 远超 33ms 门限。改为常驻这三个节点、用 ref 直接写 style / textContent。
  const crossLineRef = useRef<HTMLDivElement>(null)
  const crossPriceRef = useRef<HTMLElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const tipPriceRef = useRef<HTMLElement>(null)
  const tipVolRef = useRef<HTMLElement>(null)
  const tipTimeRef = useRef<HTMLTimeElement>(null)
  const hideCrosshair = useCallback(() => {
    for (const r of [crossLineRef, crossPriceRef, tipRef]) if (r.current) r.current.hidden = true
  }, [])
  const state = bus.state
  const size = bus.size

  // Crosshair and tooltip are DOM overlay annotations, never canvas pixels.
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const wrap = wrapRef.current
    const buf = bufferRef.current
    if (!wrap || !buf || buf.size === 0) return
    const rect = wrap.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const chartW = rect.width - PRICE_AXIS_W
    if (x < 0 || y < 0 || x >= chartW || y >= rect.height) {
      hideCrosshair()
      return
    }
    const tick = tickRef.current
    const price = priceRef.current
    const priceHi = Math.round((price + (TICK_COUNT / 2) * tick) / tick) * tick
    const row = Math.min(TICK_COUNT - 1, Math.max(0, Math.floor(y / (rect.height / TICK_COUNT))))
    const colWidth = cfgRef.current.colWidth
    const visibleCols = Math.min(buf.size, Math.floor(chartW / colWidth))
    const ci = buf.size - visibleCols + Math.min(visibleCols - 1, Math.max(0, Math.floor(x / colWidth)))
    const col = buf.at(ci)
    const hoverPrice = priceHi - row * tick
    const level = col?.levels.get(hoverPrice)
    const line = crossLineRef.current
    if (line) {
      line.hidden = false
      line.style.top = `${y}px`
      line.style.width = `${chartW}px`
    }
    const label = crossPriceRef.current
    if (label) {
      label.hidden = false
      label.style.top = `${y - 8}px`
      label.textContent = fmtPrice(hoverPrice)
    }
    const tip = tipRef.current
    if (tip) {
      tip.hidden = false
      tip.style.left = `${Math.min(Math.max(4, x + 10), Math.max(4, chartW - 150))}px`
      tip.style.top = `${Math.min(Math.max(4, y + 10), Math.max(4, rect.height - 54))}px`
    }
    if (tipPriceRef.current) tipPriceRef.current.textContent = fmtPrice(hoverPrice)
    if (tipVolRef.current) {
      tipVolRef.current.textContent = `Bid ${Math.round(level?.bid ?? 0)} · Ask ${Math.round(level?.ask ?? 0)}`
    }
    if (tipTimeRef.current) {
      tipTimeRef.current.textContent = new Date(col?.ts ?? Date.now()).toLocaleTimeString()
    }
  }, [bufferRef, cfgRef, hideCrosshair, priceRef, tickRef, wrapRef])

  const overlayChartW = Math.max(0, size.w - PRICE_AXIS_W)
  const overlayRowH = size.h / TICK_COUNT
  const overlayTickSize = state?.tick ?? inferTickFromPrice(fallbackPrice)
  const overlayPrice = state?.price ?? fallbackPrice
  const overlayPriceHi = Math.round((overlayPrice + (TICK_COUNT / 2) * overlayTickSize) / overlayTickSize) * overlayTickSize
  const overlayBuffer = state?.buffer ?? null
  const overlayVisibleCols = overlayBuffer
    ? Math.min(overlayBuffer.size, Math.max(1, Math.floor(overlayChartW / colWidth)))
    : 0
  const overlayStartIdx = overlayBuffer ? overlayBuffer.size - overlayVisibleCols : 0
  // 价格轴抽稀（视觉落地 HP3）：旧式 round(8 / rowH) 在 rowH≈6.3px（60 档铺满 379px）时算出 1，
  // 于是 61 个 13px 高的标签挤在 379px 里互相压字——实测该面板价格轴糊成一团。
  // 改为「按标签实际占位向上取整」：间距 ≥ axisLabelMinSpacingPx，相邻标签不再重叠。
  const axisLabelEvery = Math.max(
    1,
    Math.ceil(INTERACTION_TOKENS.density.axisLabelMinSpacingPx / Math.max(1, overlayRowH)),
  )
  const priceLabels = Array.from({ length: Math.floor(TICK_COUNT / axisLabelEvery) + 1 }, (_, index) => {
    const row = index * axisLabelEvery
    return { row, price: overlayPriceHi - row * overlayTickSize }
  })
  const timeLabels = overlayBuffer
    ? Array.from({ length: 4 }, (_, index) => {
      const ci = Math.min(overlayBuffer.size - 1, overlayStartIdx + Math.floor((overlayVisibleCols - 1) * index / 3))
      const col = overlayBuffer.at(ci)
      if (!col) return null
      const d = new Date(col.ts)
      return {
        ci,
        x: overlayChartW - (overlayBuffer.size - ci) * colWidth,
        label: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`,
      }
    }).filter((label): label is { ci: number; x: number; label: string } => label !== null)
      // 可见列 ≤ 3 时多个 index 会塌缩到同一列(ci 相同,x/label 相同)→ 只保留首个,避免重复 key + 叠字
      .filter((label, index, arr) => arr.findIndex((l) => l.ci === label.ci) === index)
    : []
  const newestColumn = overlayBuffer?.newest()
  let bestBidPrice = 0
  let bestBidQuantity = 0
  let bestAskPrice = 0
  let bestAskQuantity = 0
  newestColumn?.levels.forEach(({ bid, ask }, price) => {
    if (bid > bestBidQuantity) {
      bestBidQuantity = bid
      bestBidPrice = price
    }
    if (ask > bestAskQuantity) {
      bestAskQuantity = ask
      bestAskPrice = price
    }
  })
  const lastRow = Math.floor((overlayPriceHi - overlayPrice) / overlayTickSize)
  const lastY = lastRow * overlayRowH + overlayRowH / 2
  return (
      <div
        className="lhm-overlay"
        onMouseMove={handleMouseMove}
        onMouseLeave={hideCrosshair}
        aria-label="流动性热力图标注层"
      >
        <div className="lhm-price-axis">
          {priceLabels.map(({ row, price }) => (
            <span key={row} style={{ top: row * overlayRowH }}>
              <i />
              {fmtPrice(price)}
            </span>
          ))}
          <strong style={{ top: lastY - 8 }}>{fmtPrice(overlayPrice)}</strong>
        </div>
        <div className="lhm-time-axis">
          {timeLabels.map(({ ci, x, label }) => (
            <span key={ci} style={{ left: x }}>{label}</span>
          ))}
        </div>
        <div className="lhm-last-price-line" style={{ top: lastY, width: overlayChartW }} />
        {bestBidQuantity > 0 && bestBidPrice >= overlayPriceHi - TICK_COUNT * overlayTickSize && bestBidPrice <= overlayPriceHi && (
          <span
            className="lhm-wall-marker lhm-wall-bid"
            style={{ left: Math.max(4, overlayChartW - colWidth * 2), top: (overlayPriceHi - bestBidPrice) / overlayTickSize * overlayRowH }}
          >
            买墙 {Math.round(bestBidQuantity)}
          </span>
        )}
        {bestAskQuantity > 0 && bestAskPrice >= overlayPriceHi - TICK_COUNT * overlayTickSize && bestAskPrice <= overlayPriceHi && (
          <span
            className="lhm-wall-marker lhm-wall-ask"
            style={{ left: Math.max(4, overlayChartW - colWidth * 2), top: (overlayPriceHi - bestAskPrice) / overlayTickSize * overlayRowH }}
          >
            卖墙 {Math.round(bestAskQuantity)}
          </span>
        )}
        <div className="lhm-legend" aria-label="流动性密度图例">
          <span>低</span><i /><span>高</span>
        </div>
        {/* 常驻但默认 hidden：内容由 handleMouseMove 直接写，不经 React */}
        <div ref={crossLineRef} className="lhm-crosshair-line" hidden />
        <strong ref={crossPriceRef} className="lhm-crosshair-price" hidden />
        <div ref={tipRef} className="lhm-tooltip" hidden>
          <b ref={tipPriceRef} />
          <span ref={tipVolRef} />
          <time ref={tipTimeRef} />
        </div>
      </div>
  )
}

type HeatStats = { bidVol: number; askVol: number; cols: number; cap: number }
type StatsBus = { last: HeatStats; subs: Set<() => void> }

/**
 * 面板统计的发布总线。列数 / Bid% / Ask% 这三个数字以 2Hz（fixture）到 ~20Hz（Binance @depth@100ms）
 * 更新；原来它们是面板顶层 state，于是每次数据到达都重渲染整棵面板树 —— 而这棵树里有
 * 价格轴 60 档标签、时间轴、以及找买卖墙的全档 Map 遍历这些真正贵的东西。
 * 走总线之后 setState 只发生在 HeaderStats 这一个叶子里。
 */
function emitStats(bus: StatsBus, next: HeatStats | ((prev: HeatStats) => HeatStats)): void {
  bus.last = typeof next === 'function' ? next(bus.last) : next
  for (const cb of bus.subs) cb()
}

/** header 里的三个统计 span，自订阅总线；父组件不再因它们重渲染。 */
function HeaderStats({ bus }: { bus: StatsBus }) {
  const subscribe = useCallback(
    (cb: () => void) => {
      const wrapped = () => cb()
      bus.subs.add(wrapped)
      return () => {
        bus.subs.delete(wrapped)
      }
    },
    [bus],
  )
  const getSnapshot = useCallback(() => bus.last, [bus])
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const imbalance = s.bidVol + s.askVol > 0
    ? Math.round((s.bidVol / (s.bidVol + s.askVol)) * 100)
    : 50
  return (
    <>
      {/* ring buffer debug stat（issue #14 AC：列数封顶可证）——恒 ≤ 上限 */}
      <span
        className="md-typescale-label-small lhm-ring-debug"
        title="ring buffer：历史列数 / 容量上限（封顶可证，无无界累积）"
      >
        列 {s.cols}/{s.cap}
      </span>
      <span className="md-typescale-label-small" style={{ color: 'var(--term-up)' }}>
        Bid {imbalance}%
      </span>
      <span className="md-typescale-label-small" style={{ color: 'var(--term-down)' }}>
        Ask {100 - imbalance}%
      </span>
    </>
  )
}

/** 只订阅 kd-feed seq 的最小组件：把 2Hz 重渲染限制在这一个 <span> 内（视觉落地 HP2.b）。 */
function FeedSeqBadge() {
  const [seq, setSeq] = useState(0)
  useEffect(() => subscribeFeedStatus((s) => setSeq(s.seq)), [])
  return <>{seq}</>
}

// ─── Component ────────────────────────────────────────────────────────────────

export function LiquidityHeatmapPanel({ quote, onClose, config, onConfigChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const gpuCanvasRef = useRef<HTMLCanvasElement>(null)
  const gpuRendererRef = useRef<VgpuHeatmapRenderer | null>(null)
  const gpuReadyRef = useRef(false)
  const gpuDataVersionRef = useRef(1)
  const gpuFullUploadRef = useRef(true)
  const gpuNewestRef = useRef<HeatColumn | null>(null)
  const gpuColumnSlotsRef = useRef(new WeakMap<HeatColumn, number>())
  const wrapRef = useRef<HTMLDivElement>(null)
  const bufferRef = useRef<HeatmapRingBuffer | null>(null)
  const scalerRef = useRef<IntensityScaler | null>(null)
  const [overlayBus] = useState<OverlayBus>(() => ({ state: null, size: { w: 0, h: 0 }, version: 0, subs: new Set() }))
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const animFrameRef = useRef<number>(0)
  // 排帧闸（视觉落地 HP4.a）：rAF 常驻，但只有「数据版本 / 尺寸 / 主题 / 配置」四者之一变了才真正重画。
  // 数据侧 fixture 走 kd-feed 2Hz、实盘走 Binance L2，都远低于 60Hz——此前每 30 帧有 29 帧在重画相同像素。
  const drawnKeyRef = useRef('')
  const sizeVersionRef = useRef(0)
  const themeVersionRef = useRef(0)
  // readColors 每次调用是 getComputedStyle + 7 次 getPropertyValue（强制样式计算），按主题版本 + 色板缓存。
  const colorsCacheRef = useRef<{ key: string; value: HeatmapColors } | null>(null)
  const liveL2 = useBinanceL2(quote.symbol, { levels: BINANCE_DEPTH_REST_LIMIT, fullDepth: true })
  const isBinance = liveL2.binanceSymbol !== null
  const isLive = liveL2.status === 'LIVE'

  const cfg = readLhmConfig(config)
  const cfgRef = useRef(cfg)
  useEffect(() => {
    cfgRef.current = cfg
  }, [cfg])
  // 用 useState 的惰性初始化而不是 useRef：这两个总线要在 render 期作为 prop 传下去，
  // 而 render 期读 ref.current 是 React 明令禁止的（react-hooks/refs）。
  const [statsBus] = useState<StatsBus>(() => ({
    last: { bidVol: 0, askVol: 0, cols: 0, cap: cfg.capacity },
    subs: new Set(),
  }))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)

  const tickRef = useRef(inferTickFromPrice(quote.price))
  // 价格轴锚点：fixture 模式下必须跟随 kd-feed 'liquidity' lane 的 LiquidityFrame.mid
  // （与 dom/tape/footprint 共享同一份 st.mid），不可锚 quote.price——quote.price 由
  // terminal.tsx 的独立 tickQuote 驱动，是另一条随机游走，长期运行会与本面板的热力数据
  // （其 book 价位本身是绕 st.mid 生成）脱锚，轴线滚动方向与实际挂单堆积位置错位。

  // WebGPU is the primary Level 3 renderer; the 2D canvas remains the
  // deterministic fallback for browsers without WebGPU.
  useEffect(() => {
    const canvas = gpuCanvasRef.current
    if (!canvas) return
    const renderer = new VgpuHeatmapRenderer({ report: reportRendererStats, clear: clearRendererStats })
    gpuRendererRef.current = renderer
    let active = true
    queueMicrotask(() => {
      if (!active) return
      void renderer.attach(canvas).then((ready) => {
        if (!active) {
          renderer.detach()
          return
        }
        gpuReadyRef.current = ready
        if (ready) canvas.classList.add('is-ready')
      })
    })
    return () => {
      active = false
      gpuReadyRef.current = false
      renderer.detach()
      gpuRendererRef.current = null
    }
  }, [])
  // isLive（Binance L2 真实数据）路径仍锚 quote.price——真实行情本就该跟随传入的报价。
  const priceRef = useRef(quote.price)
  useEffect(() => {
    if (isLive) priceRef.current = quote.price
  }, [isLive, quote.price])
  function ensureBuffer(): HeatmapRingBuffer {
    let b = bufferRef.current
    if (!b) {
      b = new HeatmapRingBuffer(cfgRef.current.capacity)
      bufferRef.current = b
    }
    return b
  }
  const publishBuffer = useCallback(
    (buffer: HeatmapRingBuffer, price: number, tick: number) => {
      emitOverlayState(overlayBus, { buffer, price, tick })
    },
    [overlayBus],
  )

  function ensureScaler(): IntensityScaler {
    let s = scalerRef.current
    if (!s) {
      s = new IntensityScaler(cfgRef.current.capacity)
      scalerRef.current = s
    }
    return s
  }

  // 设置抽屉改容量 → ring buffer 冷路径调整（缩容保最新列），debug stats 立即跟上
  useEffect(() => {
    const buf = bufferRef.current
    if (buf && buf.capacity !== cfg.capacity) {
      buf.setCapacity(cfg.capacity)
      gpuDataVersionRef.current += 1
      gpuFullUploadRef.current = true
      gpuNewestRef.current = null
      queueMicrotask(() => {
        emitStats(statsBus, (s) => ({ ...s, cols: buf.size, cap: buf.capacity }))
        emitOverlayState(overlayBus, (previous) => previous ? { ...previous, buffer: buf } : { buffer: buf, price: quote.price, tick: tickRef.current })
      })
    }
  }, [cfg.capacity, quote.price, overlayBus, statsBus])
  // Seed only explicitly synthetic/non-Binance symbols. A recognized Binance
  // symbol stays empty until a real payload arrives, including after failures.
  const seededSymbolRef = useRef<string | null>(null)
  useEffect(() => {
    const buf = ensureBuffer()
    if (seededSymbolRef.current === quote.symbol && buf.size > 0) return
    seededSymbolRef.current = quote.symbol
    buf.clear()
    if (isBinance) {
      queueMicrotask(() => {
        emitStats(statsBus, (s) => ({ ...s, bidVol: 0, askVol: 0, cols: buf.size, cap: buf.capacity }))
        publishBuffer(buf, quote.price, tickRef.current)
      })
      return
    }
    const seeded = seedOrderBook(quote.symbol, quote.price, 30)
    const col = buf.push(Date.now(), quote.price)
    for (const [p, q] of seeded.bids) addLevel(col, p, q, 0)
    for (const [p, q] of seeded.asks) addLevel(col, p, 0, q)
    gpuDataVersionRef.current += 1
    gpuFullUploadRef.current = true
    gpuNewestRef.current = col
    queueMicrotask(() => {
      emitStats(statsBus, (s) => ({ ...s, cols: buf.size, cap: buf.capacity }))
      publishBuffer(buf, quote.price, tickRef.current)
    })

  }, [quote.symbol, isBinance, quote.price, publishBuffer, statsBus])
  // Live crypto path: Binance L2 pushes its own snapshots — sample into a
  // column whenever a fresh valid snapshot arrives.
  useEffect(() => {
    if (!isLive) return
    const tick = tickRef.current
    const price = priceRef.current
    const buf = ensureBuffer()
    const col = buf.push(Date.now(), price)
    for (const [p, q] of liveL2.bids) addLevel(col, Math.round(p / tick) * tick, q, 0)
    for (const [p, q] of liveL2.asks) addLevel(col, Math.round(p / tick) * tick, 0, q)
    let bidVol = 0, askVol = 0
    col.levels.forEach(({ bid, ask }) => { bidVol += bid; askVol += ask })
    gpuDataVersionRef.current += 1
    queueMicrotask(() => {
      emitStats(statsBus, { bidVol: Math.round(bidVol), askVol: Math.round(askVol), cols: buf.size, cap: buf.capacity })
      publishBuffer(buf, price, tick)
    })

  }, [isLive, liveL2, publishBuffer, statsBus])
  // Fixture path: subscribe to kd-feed only for non-Binance symbols. A real
  // Binance stream in EMPTY/STALE/ERROR never gets synthetic replacement data.
  useEffect(() => {
    if (isBinance) return
    const unsub = subscribeLane(quote.symbol, 'liquidity', (frame) => {
      const f = frame as LiquidityFrame
      const buf = ensureBuffer()
      const col = buf.push(Date.now(), f.mid)
      for (const [p, q] of f.book.bids) addLevel(col, p, q, 0)
      for (const [p, q] of f.book.asks) addLevel(col, p, 0, q)
      tickRef.current = f.tick
      priceRef.current = f.mid

      let bidVol = 0, askVol = 0
      col.levels.forEach(({ bid, ask }) => { bidVol += bid; askVol += ask })
      gpuDataVersionRef.current += 1
      queueMicrotask(() => {
        emitStats(statsBus, { bidVol: Math.round(bidVol), askVol: Math.round(askVol), cols: buf.size, cap: buf.capacity })
        // 这里原来还有一句 setElapsedTicks((n) => n + 1)：它只在 feedStatus 为 null 时才会被显示，
        // 却每 tick 都递增并触发整块面板重渲染，等于同一个数字有两条 2Hz 驱动。已删，显示由 FeedSeqBadge 自己订阅。
        publishBuffer(buf, f.mid, f.tick)
      })
    })
    return unsub
  }, [isBinance, quote.symbol, publishBuffer, statsBus])

  // Header replay clock tag：seq 只驱动一个 8 字符的徽章，交给 FeedSeqBadge 自己订阅，
  // 不再把整个 FeedStatus 对象塞进本组件 state（否则 kd-feed 2Hz → 整块面板重渲染）。

  // Canvas render loop
  const renderRef = useRef<() => void>(() => undefined)
  const render = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const { w: W, h: H, dpr } = sizeRef.current
    if (W === 0 || H === 0) {
      animFrameRef.current = requestAnimationFrame(() => renderRef.current())
      return
    }
    const cfg = cfgRef.current
    const t = INTERACTION_TOKENS
    const buf = bufferRef.current
    // 排帧闸：四个维度任一变化才重画。早退分支（尺寸为 0 / buffer 空）不写 drawnKey，
    // 否则 buffer 由空变非空的那一帧会被吞掉。
    const wantKey = [
      gpuDataVersionRef.current,
      sizeVersionRef.current,
      themeVersionRef.current,
      cfg.palette, cfg.intensity, cfg.intensityMode, cfg.colWidth, cfg.columnDecay, cfg.capacity,
      buf ? buf.size : -1,
    ].join('|')
    if (drawnKeyRef.current === wantKey) {
      animFrameRef.current = requestAnimationFrame(() => renderRef.current())
      return
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1

    const colorKey = `${cfg.palette}|${themeVersionRef.current}`
    if (!colorsCacheRef.current || colorsCacheRef.current.key !== colorKey) {
      colorsCacheRef.current = { key: colorKey, value: readColors(cfg.palette) }
    }
    const colors = colorsCacheRef.current.value
    const chartW = Math.max(0, W - PRICE_AXIS_W)
    const chartH = H
    const rowH = chartH / TICK_COUNT

    drawnKeyRef.current = wantKey
    if (!buf || buf.size === 0 || chartW <= 0) {
      // 空态仍要铺底色（否则初始瞬间是透明/黑块），铺完记 key——
      // 空→非空时 buf.size 与数据版本都会变，key 必然失效，不会漏掉第一帧数据。
      ctx.fillStyle = colors.bg
      ctx.fillRect(0, 0, W, H)
      animFrameRef.current = requestAnimationFrame(() => renderRef.current())
      return
    }

    const price = priceRef.current
    const tick = tickRef.current
    const halfTicks = Math.floor(TICK_COUNT / 2)
    const priceHi = Math.round((price + halfTicks * tick) / tick) * tick
    const priceLo = priceHi - TICK_COUNT * tick
    const scaler = ensureScaler()
    const scaleBase = scaler.scale(buf, cfg.intensityMode, t.colorIntensity.heatmapIntensityPercentile)
    const colWidth = cfg.colWidth
    const visibleCols = Math.min(buf.size, Math.min(256, Math.floor(chartW / colWidth)))
    const startIdx = buf.size - visibleCols
    const newest = buf.newest()
    const gpuReady = gpuReadyRef.current
    // GPU 就绪时：2D canvas 被 CSS opacity:0 盖住，但 JS 仍会光栅化——所以底色只在 2D 分支铺。
    if (!gpuReady) {
      ctx.fillStyle = colors.bg
      ctx.fillRect(0, 0, W, H)
    }
    const cells: VgpuHeatLevel[] = []
    const dirtySlots = new Set<number>()
    const usedSlots = new Set<number>()
    let maxBid = 0
    let maxAsk = 0

    for (let ci = startIdx; ci < buf.size; ci += 1) {
      const col = buf.at(ci)
      if (!col) continue
      let slot = gpuColumnSlotsRef.current.get(col)
      if (slot === undefined || usedSlots.has(slot)) {
        slot = 0
        while (slot < 256 && usedSlots.has(slot)) slot += 1
        if (slot >= 256) {
          const oldest = buf.at(startIdx)
          slot = oldest ? gpuColumnSlotsRef.current.get(oldest) ?? 0 : 0
          if (oldest) gpuColumnSlotsRef.current.delete(oldest)
        }
        gpuColumnSlotsRef.current.set(col, slot)
        dirtySlots.add(slot)
      }
      usedSlots.add(slot)
      if (newest === col && gpuNewestRef.current !== col) dirtySlots.add(slot)

      col.levels.forEach(({ bid, ask }, p) => {
        if (p < priceLo || p > priceHi) return
        const row = Math.floor((priceHi - p) / tick)
        if (row < 0 || row >= TICK_COUNT) return
        // cells 只有 GPU 分支消费；2D 回退分支自己再遍历一次数据，这里不必攒。
        if (gpuReady) cells.push([slot, row, bid, ask])
        maxBid = Math.max(maxBid, bid)
        maxAsk = Math.max(maxAsk, ask)
      })
    }
    gpuNewestRef.current = newest

    if (gpuReady) {
      gpuRendererRef.current?.render(cells, maxBid, maxAsk, {
        visibleColumns: visibleCols,
        newestColumn: newest ? gpuColumnSlotsRef.current.get(newest) ?? 0 : 0,
        chartRatio: W > 0 ? chartW / W : 1,
        columnDecay: cfg.columnDecay,
        alphaMin: t.colorIntensity.heatmapAlphaMin,
        alphaMax: cfg.intensity,
        intensityMode: cfg.intensityMode,
        intensityBase: scaleBase,
        palette: gpuPalette(colors),
        dataVersion: gpuDataVersionRef.current,
        dirtyColumns: [...dirtySlots],
        fullUpload: gpuFullUploadRef.current,

      })
      gpuFullUploadRef.current = false
      animFrameRef.current = requestAnimationFrame(() => renderRef.current())
      return
    }

    if (scaleBase > 0) {
      const alphaMin = t.colorIntensity.heatmapAlphaMin
      const newestIdx = buf.size - 1
      for (let ci = startIdx; ci < buf.size; ci += 1) {
        const col = buf.at(ci)
        if (!col) continue
        const x = chartW - (buf.size - ci) * colWidth
        const decayMul = cfg.columnDecay >= 1 ? 1 : Math.pow(cfg.columnDecay, newestIdx - ci)
        col.levels.forEach(({ bid, ask }, p) => {
          if (p < priceLo || p > priceHi) return
          const row = Math.floor((priceHi - p) / tick)
          if (row < 0 || row >= TICK_COUNT) return
          const y = row * rowH
          if (bid > 0) {
            const intensity = scaler.normalize(bid, scaleBase)
            const alpha = intensityToAlpha(intensity, alphaMin, cfg.intensity) * decayMul
            if (alpha > 0.004) {
              ctx.globalAlpha = alpha
              ctx.fillStyle = colors.bid
              ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            }
          }
          if (ask > 0) {
            const intensity = scaler.normalize(ask, scaleBase)
            const alpha = intensityToAlpha(intensity, alphaMin, cfg.intensity) * decayMul
            if (alpha > 0.004) {
              ctx.globalAlpha = alpha
              ctx.fillStyle = colors.ask
              ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            }
          }
        })
      }
    }
    ctx.globalAlpha = 1
    animFrameRef.current = requestAnimationFrame(() => renderRef.current())
  }, [])

  // Keep canvas backing store in sync with its container size (DPR-aware)
  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return

    const sync = () => {
      const dpr = window.devicePixelRatio || 1
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      if (w === 0 || h === 0) return
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      gpuRendererRef.current?.resize(w, h, dpr)
      const prev = sizeRef.current
      if (prev.w !== w || prev.h !== h || prev.dpr !== dpr) sizeVersionRef.current += 1
      sizeRef.current = { w, h, dpr }
      emitOverlaySize(overlayBus, w, h)
    }

    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [overlayBus])

  useEffect(() => {
    // 主题切换：readColors 结果与已画像素同时作废（否则排帧闸会把换肤吞掉）
    const onTheme = () => {
      themeVersionRef.current += 1
      colorsCacheRef.current = null
    }
    window.addEventListener('terminal-theme-change', onTheme)
    return () => window.removeEventListener('terminal-theme-change', onTheme)
  }, [])

  useEffect(() => {
    renderRef.current = render
  }, [render])
  useEffect(() => {
    animFrameRef.current = requestAnimationFrame(() => renderRef.current())
    return () => cancelAnimationFrame(animFrameRef.current)
  }, [render])


  return (
    <PanelShell
      title="流动性热力图"
      icon="gradient"
      onClose={onClose}
      headerExtra={
        <>
          {isBinance
            ? (
              <>
                <span className={`live-badge md-typescale-label-small${isLive ? '' : ' is-stale'}`}>
                  {liveL2.status}
                </span>
                <span
                  className="md-typescale-label-small"
                  title={liveL2.error ?? '公共只读 Binance USDS-M Futures L2'}
                >
                  BINANCE USDS-M
                </span>
                <span className="md-typescale-label-small" title={liveL2.reason}>
                  LAST UPDATED {formatBinanceLastUpdated(liveL2.lastUpdated)}
                </span>
                <span className="md-typescale-label-small">REAL L2</span>
              </>
            )
            : (
              <>
                <span className="sim-badge md-typescale-label-small">SIM · FIXTURE</span>
                <span className="md-typescale-label-small">SYNTHETIC FIXTURE</span>
                <span className="md-typescale-label-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                  seq <FeedSeqBadge />
                </span>
              </>
            )}
          <HeaderStats bus={statsBus} />
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="热力图设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover anchorRef={settingsBtnRef} onRequestClose={() => setSettingsOpen(false)}>
              <div className="settings-drawer-title md-typescale-label-large">热力图设置</div>
              <FieldSpecForm
                schema={LHM_SETTINGS}
                values={{
                  capacity: cfg.capacity,
                  intensityMode: cfg.intensityMode,
                  intensity: cfg.intensity,
                  columnDecay: cfg.columnDecay,
                  colWidth: cfg.colWidth,
                  palette: cfg.palette,
                }}
                onChange={(next) => onConfigChange?.(next)}
              />
            </SettingsPopover>
          )}
        </>
      }
    >
      <div className="lhm-body">
        {/* saturationMeaning 语义边界（heatmap-depthmap.md）：密度≠方向，常驻可达 */}
        <div
          className="lhm-wrap"
          ref={wrapRef}
          title="色阶表示相对挂单密度，不构成方向性预测"
        >
          <canvas
            ref={gpuCanvasRef}
            className="lhm-gpu-canvas"
            aria-label="流动性热力图 WebGPU 画布"
          />
          <canvas
            ref={canvasRef}
            className="lhm-canvas"
            aria-label="流动性热力图 2D 画布（GPU fallback）"
          />

          <HeatmapOverlay
            bus={overlayBus}
            wrapRef={wrapRef}
            bufferRef={bufferRef}
            tickRef={tickRef}
            priceRef={priceRef}
            cfgRef={cfgRef}
            colWidth={cfg.colWidth}
            fallbackPrice={quote.price}
          />
        </div>
      </div>
    </PanelShell>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function inferTickFromPrice(price: number): number {
  if (price > 10000) return 0.5
  if (price > 1000) return 0.1
  if (price > 100) return 0.01
  if (price > 10) return 0.001
  return 0.0001
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const LIQUIDITY_HEATMAP_SPEC: PanelSpec<'liquidity'> = {
  type: 'liquidity',
  component: LiquidityHeatmapPanel,
  meta: {
    label: '流动性热力图',
    icon: 'gradient',
    w: 5,
    h: 14,
    minW: 3,
    minH: 8,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['BOOKMAP', 'LHM', 'LHMAP'],
  quoteBound: true,
  multiInstance: true,
  settings: LHM_SETTINGS,
}
