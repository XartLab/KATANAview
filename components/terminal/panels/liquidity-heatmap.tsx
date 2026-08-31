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
 * Real L2 data via useBinanceL2 when available; otherwise uses simulated
 * data from orderflow-data seeded first-frame + kd-feed 'liquidity' lane.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { PanelShell } from '../panel-shell'
import { SettingsPopover, FieldSpecForm } from '../settings-drawer'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import { seedOrderBook } from '@/lib/orderflow-data'
import type { Quote } from '@/lib/market-data'
import { fmtPrice } from '@/lib/market-data'
import { subscribeLane, subscribeFeedStatus, type LiquidityFrame, type FeedStatus } from '@/lib/kd-feed'
import type { PanelSpec, FieldSpec } from '@/lib/panel-spec'
import {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  intensityToAlpha,
  type IntensityMode,
} from '@/lib/heatmap-ring-buffer'
import { VgpuHeatmapRenderer, type VgpuHeatLevel } from '@/lib/vgpu-heatmap-renderer'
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
const BLOCK_RATIO = 0.65      // intensity fraction that triggers bubble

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
  return {
    bid: get(pv.bid) || pv.bidFb,
    ask: get(pv.ask) || pv.askFb,
    price: get('--md-sys-color-on-surface') || '#e0d6c8',
    grid: get('--md-sys-color-outline-variant') || '#3a342a',
    bg: get('--md-sys-color-surface') || '#16120e',
    text: get('--md-sys-color-on-surface-variant') || '#9a8f85',
    crosshair: get('--md-sys-color-primary') || '#7c6af5',
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

export function LiquidityHeatmapPanel({ quote, onClose, config, onConfigChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const gpuCanvasRef = useRef<HTMLCanvasElement>(null)
  const gpuRendererRef = useRef<VgpuHeatmapRenderer | null>(null)
  const gpuReadyRef = useRef(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const bufferRef = useRef<HeatmapRingBuffer | null>(null)
  const scalerRef = useRef<IntensityScaler | null>(null)
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const animFrameRef = useRef<number>(0)
  const liveL2 = useBinanceL2(quote.symbol, 20)
  const isLive = !!liveL2?.live

  const cfg = readLhmConfig(config)
  const cfgRef = useRef(cfg)
  cfgRef.current = cfg

  const [crosshairPrice, setCrosshairPrice] = useState<number | null>(null)
  const [stats, setStats] = useState({
    bidVol: 0,
    askVol: 0,
    cols: 0,
    cap: cfg.capacity,
  })
  const [feedStatus, setFeedStatus] = useState<FeedStatus | null>(null)
  const [elapsedTicks, setElapsedTicks] = useState(0)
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
    const renderer = new VgpuHeatmapRenderer()
    gpuRendererRef.current = renderer
    let active = true
    void renderer.attach(canvas).then((ready) => {
      if (!active) {
        renderer.detach()
        return
      }
      gpuReadyRef.current = ready
      if (ready) canvas.classList.add('is-ready')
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
  if (isLive) priceRef.current = quote.price

  function ensureBuffer(): HeatmapRingBuffer {
    let b = bufferRef.current
    if (!b) {
      b = new HeatmapRingBuffer(cfgRef.current.capacity)
      bufferRef.current = b
    }
    return b
  }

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
      setStats((s) => ({ ...s, cols: buf.size, cap: buf.capacity }))
    }
  }, [cfg.capacity])

  // Seed initial column immediately so the canvas isn't empty before the first lane frame.
  // seededSymbolRef 守卫：只在换标的/空 buffer 时播种——quote.price 每 tick 都变，
  // 不能让它触发整段历史重置（ring buffer 的历史就是本面板的存在意义）。
  const seededSymbolRef = useRef<string | null>(null)
  useEffect(() => {
    if (isLive) return
    const buf = ensureBuffer()
    if (seededSymbolRef.current === quote.symbol && buf.size > 0) return
    seededSymbolRef.current = quote.symbol
    buf.clear()
    const seeded = seedOrderBook(quote.symbol, quote.price, 30)
    const col = buf.push(Date.now(), quote.price)
    for (const [p, q] of seeded.bids) addLevel(col, p, q, 0)
    for (const [p, q] of seeded.asks) addLevel(col, p, 0, q)
    setStats((s) => ({ ...s, cols: buf.size, cap: buf.capacity }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote.symbol, isLive, quote.price])

  // Live crypto path: Binance L2 pushes its own snapshots — sample into a column
  // whenever a fresh snapshot arrives (unrelated to kd-feed's playback clock).
  useEffect(() => {
    if (!isLive || !liveL2?.bids || liveL2.bids.length === 0) return
    const tick = tickRef.current
    const price = priceRef.current
    const buf = ensureBuffer()
    const col = buf.push(Date.now(), price)
    for (const [p, q] of liveL2.bids) addLevel(col, Math.round(p / tick) * tick, q, 0)
    for (const [p, q] of liveL2.asks) addLevel(col, Math.round(p / tick) * tick, 0, q)
    let bidVol = 0, askVol = 0
    col.levels.forEach(({ bid, ask }) => { bidVol += bid; askVol += ask })
    setStats({ bidVol: Math.round(bidVol), askVol: Math.round(askVol), cols: buf.size, cap: buf.capacity })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, liveL2])

  // Fixture path: subscribe to kd-feed 'liquidity' lane — single master clock drives
  // every column push, no panel-owned setInterval.
  useEffect(() => {
    if (isLive) return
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
      setStats({ bidVol: Math.round(bidVol), askVol: Math.round(askVol), cols: buf.size, cap: buf.capacity })
      setElapsedTicks((n) => n + 1)
    })
    return unsub
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, quote.symbol])

  // Header replay clock tag: feed seq / mode for the SIM · FIXTURE badge
  useEffect(() => {
    return subscribeFeedStatus(setFeedStatus)
  }, [])

  // Canvas render loop
  const render = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const { w: W, h: H, dpr } = sizeRef.current
    if (W === 0 || H === 0) { animFrameRef.current = requestAnimationFrame(render); return }
    // 每帧重置变换矩阵，避免 scale 累积；按 dpr 缩放到 CSS 像素坐标系
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1

    const cfg = cfgRef.current
    const t = INTERACTION_TOKENS
    const colors = readColors(cfg.palette)
    const chartW = W - PRICE_AXIS_W
    const chartH = H

    ctx.fillStyle = colors.bg
    ctx.fillRect(0, 0, W, H)

    const buf = bufferRef.current
    if (!buf || buf.size === 0) { animFrameRef.current = requestAnimationFrame(render); return }

    const price = priceRef.current
    const tick = tickRef.current
    const halfTicks = Math.floor(TICK_COUNT / 2)
    const priceHi = Math.round((price + halfTicks * tick) / tick) * tick
    const priceLo = priceHi - TICK_COUNT * tick

    if (gpuReadyRef.current) {
      const cells: VgpuHeatLevel[] = []
      let maxBid = 0
      let maxAsk = 0
      const visibleCols = Math.min(buf.size, 256)
      const startIdx = buf.size - visibleCols
      for (let ci = startIdx; ci < buf.size; ci++) {
        const col = buf.at(ci)
        if (!col) continue
        const x = ci - startIdx
        col.levels.forEach(({ bid, ask }, p) => {
          if (p < priceLo || p > priceHi) return
          const row = Math.floor((priceHi - p) / tick)
          cells.push([x, row, bid, ask])
          maxBid = Math.max(maxBid, bid)
          maxAsk = Math.max(maxAsk, ask)
        })
      }
      gpuRendererRef.current?.render(cells, maxBid, maxAsk)
      animFrameRef.current = requestAnimationFrame(render)
      return
    }
    const rowH = chartH / TICK_COUNT

    // 自适应强度基准（issue #14）：滚动窗口分位数/最大值，替代全窗口全价位绝对 max——
    // 单面大墙自己钳到 1，不再把其余列全部压黑；全零窗口 → 基准 0 → 跳过绘制（不除零）
    const scaler = ensureScaler()
    const scaleBase = scaler.scale(buf, cfg.intensityMode, t.colorIntensity.heatmapIntensityPercentile)
    if (scaleBase <= 0) { animFrameRef.current = requestAnimationFrame(render); return }

    const colWidth = cfg.colWidth
    const alphaMin = t.colorIntensity.heatmapAlphaMin
    const size = buf.size
    const newestIdx = size - 1

    // draw columns right-to-left (newest = rightmost)
    const visibleCols = Math.min(size, Math.floor(chartW / colWidth))
    const startIdx = size - visibleCols

    for (let ci = startIdx; ci < size; ci++) {
      const col = buf.at(ci)
      if (!col) continue
      const x = chartW - (size - ci) * colWidth
      // 列衰减：每老一列 alpha 乘一次 decay（1=不衰减），历史渐隐但不失读
      const decayMul = cfg.columnDecay >= 1 ? 1 : Math.pow(cfg.columnDecay, newestIdx - ci)

      col.levels.forEach(({ bid, ask }, p) => {
        if (p < priceLo || p > priceHi) return
        const row = Math.floor((priceHi - p) / tick)
        const y = row * rowH

        if (bid > 0) {
          const intensity = scaler.normalize(bid, scaleBase)
          const alpha = intensityToAlpha(intensity, alphaMin, cfg.intensity) * decayMul
          if (alpha > 0.004) {
            ctx.globalAlpha = alpha
            ctx.fillStyle = colors.bid
            ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            // large order bubble
            if (intensity > BLOCK_RATIO) {
              const r = Math.min(rowH * 0.45, colWidth * 0.9)
              ctx.globalAlpha = t.colorIntensity.bubbleStrokeAlpha * decayMul
              ctx.beginPath()
              ctx.arc(x + colWidth / 2, y + rowH / 2, r, 0, Math.PI * 2)
              ctx.fill()
            }
          }
        }

        if (ask > 0) {
          const intensity = scaler.normalize(ask, scaleBase)
          const alpha = intensityToAlpha(intensity, alphaMin, cfg.intensity) * decayMul
          if (alpha > 0.004) {
            ctx.globalAlpha = alpha
            ctx.fillStyle = colors.ask
            ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            if (intensity > BLOCK_RATIO) {
              const r = Math.min(rowH * 0.45, colWidth * 0.9)
              ctx.globalAlpha = t.colorIntensity.bubbleStrokeAlpha * decayMul
              ctx.beginPath()
              ctx.arc(x + colWidth / 2, y + rowH / 2, r, 0, Math.PI * 2)
              ctx.fill()
            }
          }
        }
      })
    }
    ctx.globalAlpha = 1

    // last-price line (current price, labeled)
    const lastRow = Math.floor((priceHi - price) / tick)
    const lastY = lastRow * rowH + rowH / 2
    ctx.strokeStyle = colors.crosshair
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    ctx.beginPath(); ctx.moveTo(0, lastY); ctx.lineTo(chartW, lastY); ctx.stroke()
    ctx.setLineDash([])

    // y price axis
    ctx.fillStyle = colors.grid
    ctx.fillRect(chartW, 0, 1, chartH)

    ctx.font = `10px "Roboto Mono", monospace`
    ctx.fillStyle = colors.text
    ctx.textAlign = 'left'
    const labelEvery = Math.max(1, Math.round(8 / rowH))
    for (let r = 0; r <= TICK_COUNT; r += labelEvery) {
      const p = priceHi - r * tick
      const y = r * rowH
      ctx.fillStyle = colors.grid
      ctx.fillRect(chartW, y, 4, 1)
      ctx.fillStyle = colors.text
      ctx.fillText(fmtPrice(p), chartW + 6, y + 4)
    }

    // x time axis (replay time, newest = rightmost) — a handful of gridline labels
    const xLabelEvery = Math.max(1, Math.floor(visibleCols / 4))
    ctx.textAlign = 'center'
    for (let ci = startIdx; ci < size; ci += xLabelEvery) {
      const col = buf.at(ci)
      if (!col) continue
      const x = chartW - (size - ci) * colWidth
      const d = new Date(col.ts)
      const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
      ctx.fillStyle = colors.grid
      ctx.fillRect(x, chartH - 14, 1, 14)
      ctx.fillStyle = colors.text
      ctx.fillText(label, x, chartH - 2)
    }

    // bid/ask wall markers — strongest resting level per side in the newest column
    // （issue #14 wall marker 占位：识别逻辑=每侧 max 挂单，样式复用文本标签，后续可升级）
    const newestCol = buf.newest()
    if (newestCol) {
      let bestBidP = 0, bestBidQ = 0, bestAskP = 0, bestAskQ = 0
      newestCol.levels.forEach(({ bid, ask }, p) => {
        if (bid > bestBidQ) { bestBidQ = bid; bestBidP = p }
        if (ask > bestAskQ) { bestAskQ = ask; bestAskP = p }
      })
      const wallX = chartW - colWidth * 2
      ctx.font = `10px "Roboto Mono", monospace`
      if (bestBidQ > 0 && bestBidP >= priceLo && bestBidP <= priceHi) {
        const row = Math.floor((priceHi - bestBidP) / tick)
        const y = row * rowH + rowH / 2
        ctx.textAlign = 'right'
        ctx.fillStyle = colors.bid
        ctx.fillText(`买墙 ${Math.round(bestBidQ)}`, wallX, y + 3)
      }
      if (bestAskQ > 0 && bestAskP >= priceLo && bestAskP <= priceHi) {
        const row = Math.floor((priceHi - bestAskP) / tick)
        const y = row * rowH + rowH / 2
        ctx.textAlign = 'right'
        ctx.fillStyle = colors.ask
        ctx.fillText(`卖墙 ${Math.round(bestAskQ)}`, wallX, y - 5)
      }
    }

    // current price label
    ctx.fillStyle = colors.crosshair
    ctx.fillRect(chartW, lastY - 8, PRICE_AXIS_W, 16)
    ctx.fillStyle = colors.bg
    ctx.textAlign = 'center'
    ctx.fillText(fmtPrice(price), chartW + PRICE_AXIS_W / 2, lastY + 3.5)

    // crosshair price label
    if (crosshairPrice !== null) {
      const cpRow = Math.floor((priceHi - crosshairPrice) / tick)
      const cpY = cpRow * rowH
      ctx.strokeStyle = colors.crosshair
      ctx.globalAlpha = 0.5
      ctx.lineWidth = 0.5
      ctx.setLineDash([2, 4])
      ctx.beginPath(); ctx.moveTo(0, cpY); ctx.lineTo(chartW, cpY); ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
    }

    // liquidity intensity legend (低→高 gradient bar, bottom-left of chart)
    // 分段小矩形 + globalAlpha 渐变：不做 hex 拼接，色带值可以是任意 CSS 颜色格式
    const legendW = 90, legendH = 8, legendX = 6, legendY = chartH - 20
    const steps = 24
    const stepW = legendW / steps
    ctx.fillStyle = colors.bid
    for (let s = 0; s < steps; s++) {
      const frac = s / (steps - 1)
      ctx.globalAlpha = intensityToAlpha(Math.max(frac, 0.001), alphaMin, cfg.intensity)
      ctx.fillRect(legendX + stepW * s, legendY, stepW + 0.5, legendH)
    }
    ctx.globalAlpha = 1
    ctx.strokeStyle = colors.grid
    ctx.lineWidth = 1
    ctx.strokeRect(legendX, legendY, legendW, legendH)
    ctx.font = `9px "Roboto Mono", monospace`
    ctx.fillStyle = colors.text
    ctx.textAlign = 'left'
    ctx.fillText('低', legendX, legendY - 3)
    ctx.textAlign = 'right'
    ctx.fillText('高', legendX + legendW, legendY - 3)

    animFrameRef.current = requestAnimationFrame(render)
  }, [crosshairPrice])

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
      sizeRef.current = { w, h, dpr }
    }

    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    animFrameRef.current = requestAnimationFrame(render)
    return () => cancelAnimationFrame(animFrameRef.current)
  }, [render])

  // Crosshair on mousemove
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const chartH = rect.height
    const ry = e.clientY - rect.top
    const tick = tickRef.current
    const price = priceRef.current
    const priceHi = Math.round((price + (TICK_COUNT / 2) * tick) / tick) * tick
    const row = Math.floor(ry / (chartH / TICK_COUNT))
    setCrosshairPrice(priceHi - row * tick)
  }, [])

  const imbalance = stats.bidVol + stats.askVol > 0
    ? Math.round((stats.bidVol / (stats.bidVol + stats.askVol)) * 100)
    : 50

  return (
    <PanelShell
      title="流动性热力图"
      icon="gradient"
      onClose={onClose}
      headerExtra={
        <>
          {isLive
            ? <span className="live-badge md-typescale-label-small">LIVE</span>
            : <span className="sim-badge md-typescale-label-small">SIM · FIXTURE</span>}
          {!isLive && (
            <span className="md-typescale-label-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              seq {feedStatus?.seq ?? elapsedTicks}
            </span>
          )}
          {/* ring buffer debug stat（issue #14 AC：列数封顶可证）——恒 ≤ 上限 */}
          <span
            className="md-typescale-label-small lhm-ring-debug"
            title="ring buffer：历史列数 / 容量上限（封顶可证，无无界累积）"
          >
            列 {stats.cols}/{stats.cap}
          </span>
          <span className="md-typescale-label-small" style={{ color: 'var(--term-up)' }}>
            Bid {imbalance}%
          </span>
          <span className="md-typescale-label-small" style={{ color: 'var(--term-down)' }}>
            Ask {100 - imbalance}%
          </span>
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
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setCrosshairPrice(null)}
            aria-label="流动性热力图画布"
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
