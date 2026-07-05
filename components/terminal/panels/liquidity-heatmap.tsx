'use client'

/**
 * LiquidityHeatmapPanel  —  Bookmap-style orderbook liquidity heatmap
 *
 * Price axis: vertical (right side), scrolls with price.
 * Time axis: horizontal (newest on right, scrolls leftward).
 *
 * Each column = one 100ms snapshot.  Each row = one price tick.
 * Cell color intensity = bid/ask order size at that price (hot=large order).
 * Large orders (≥ block threshold) are drawn as solid circles (bubbles).
 * Bid side: green tones.  Ask side: red tones.
 *
 * Real L2 data via useBinanceL2 when available; otherwise uses simulated
 * data from orderflow-data that evolves every 200ms.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { PanelShell } from '../panel-shell'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import { seedOrderBook } from '@/lib/orderflow-data'
import type { Quote } from '@/lib/market-data'
import { fmtPrice } from '@/lib/market-data'
import { subscribeLane, subscribeFeedStatus, type LiquidityFrame, type FeedStatus } from '@/lib/kd-feed'
import type { PanelSpec } from '@/lib/panel-spec'

// ─── Types ───────────────────────────────────────────────────────────────────

type HeatmapColors = {
  bidLow: string
  bidHigh: string
  askLow: string
  askHigh: string
  bubble: string
  price: string
  grid: string
  bg: string
  text: string
  crosshair: string
}

type Column = {
  ts: number
  levels: Map<number, { bid: number; ask: number }>
  lastPrice: number
}

type Props = { quote: Quote; onClose: () => void }

// ─── Canvas constants ─────────────────────────────────────────────────────────

const COL_WIDTH = 3           // px per 100ms column
const MAX_COLS = 600          // ~60s of history
const PRICE_AXIS_W = 52       // px for price labels on right
const TICK_COUNT = 60         // visible price rows
const BLOCK_RATIO = 0.65      // cell size fraction that triggers bubble

// ─── Color helpers ────────────────────────────────────────────────────────────

function readColors(): HeatmapColors {
  const s = getComputedStyle(document.documentElement)
  const get = (v: string) => s.getPropertyValue(v).trim()
  return {
    bidLow: get('--term-hm-bid') || '#1a6f44',
    bidHigh: get('--term-hm-bid') || '#4ee38a',
    askLow: get('--term-hm-ask') || '#a01515',
    askHigh: get('--term-hm-ask') || '#ff5449',
    bubble: get('--md-sys-color-primary') || '#7c6af5',
    price: get('--md-sys-color-on-surface') || '#e0d6c8',
    grid: get('--md-sys-color-outline-variant') || '#3a342a',
    bg: get('--md-sys-color-surface') || '#16120e',
    text: get('--md-sys-color-on-surface-variant') || '#9a8f85',
    crosshair: get('--md-sys-color-primary') || '#7c6af5',
  }
}

function interpolateColor(hex: string, intensity: number): string {
  // intensity 0..1 → opacity
  const alpha = 0.08 + intensity * 0.92
  return hex + Math.round(alpha * 255).toString(16).padStart(2, '0')
}

// ─── Component ────────────────────────────────────────────────────────────────

export function LiquidityHeatmapPanel({ quote, onClose }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const columnsRef = useRef<Column[]>([])
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const animFrameRef = useRef<number>(0)
  const liveL2 = useBinanceL2(quote.symbol, 20)
  const isLive = !!liveL2?.live

  // Simulated orderbook seed for non-crypto symbols (first-frame only; kd-feed 'liquidity'
  // lane owns the walk from here on)
  const [crosshairPrice, setCrosshairPrice] = useState<number | null>(null)
  const [stats, setStats] = useState({ bidVol: 0, askVol: 0 })
  const [feedStatus, setFeedStatus] = useState<FeedStatus | null>(null)
  const [elapsedTicks, setElapsedTicks] = useState(0)

  const tickRef = useRef(inferTickFromPrice(quote.price))
  // 价格轴锚点：fixture 模式下必须跟随 kd-feed 'liquidity' lane 的 LiquidityFrame.mid
  // （与 dom/tape/footprint 共享同一份 st.mid），不可锚 quote.price——quote.price 由
  // terminal.tsx 的独立 tickQuote 驱动，是另一条随机游走，长期运行会与本面板的热力数据
  // （其 book 价位本身是绕 st.mid 生成）脱锚，轴线滚动方向与实际挂单堆积位置错位。
  // isLive（Binance L2 真实数据）路径仍锚 quote.price——真实行情本就该跟随传入的报价。
  const priceRef = useRef(quote.price)
  if (isLive) priceRef.current = quote.price

  // Seed initial column immediately so the canvas isn't empty before the first lane frame
  useEffect(() => {
    if (isLive) return
    const seeded = seedOrderBook(quote.symbol, quote.price, 30)
    const col: Column = { ts: Date.now(), levels: new Map(), lastPrice: quote.price }
    for (const [p, q] of seeded.bids) col.levels.set(p, { bid: q, ask: 0 })
    for (const [p, q] of seeded.asks) {
      const prev = col.levels.get(p) ?? { bid: 0, ask: 0 }
      col.levels.set(p, { bid: prev.bid, ask: q })
    }
    columnsRef.current = [col]
  }, [quote.symbol, isLive, quote.price])

  // Live crypto path: Binance L2 pushes its own snapshots — sample into a column
  // whenever a fresh snapshot arrives (unrelated to kd-feed's playback clock).
  useEffect(() => {
    if (!isLive || !liveL2?.bids || liveL2.bids.length === 0) return
    const tick = tickRef.current
    const price = priceRef.current
    const col: Column = { ts: Date.now(), levels: new Map(), lastPrice: price }
    for (const [p, q] of liveL2.bids) {
      const alignedP = Math.round(p / tick) * tick
      const prev = col.levels.get(alignedP) ?? { bid: 0, ask: 0 }
      col.levels.set(alignedP, { ...prev, bid: prev.bid + q })
    }
    for (const [p, q] of liveL2.asks) {
      const alignedP = Math.round(p / tick) * tick
      const prev = col.levels.get(alignedP) ?? { bid: 0, ask: 0 }
      col.levels.set(alignedP, { ...prev, ask: prev.ask + q })
    }
    const cols = columnsRef.current
    cols.push(col)
    if (cols.length > MAX_COLS) cols.splice(0, cols.length - MAX_COLS)
    let bidVol = 0, askVol = 0
    col.levels.forEach(({ bid, ask }) => { bidVol += bid; askVol += ask })
    setStats({ bidVol: Math.round(bidVol), askVol: Math.round(askVol) })
  }, [isLive, liveL2])

  // Fixture path: subscribe to kd-feed 'liquidity' lane — single master clock drives
  // every column push, no panel-owned setInterval.
  useEffect(() => {
    if (isLive) return
    const unsub = subscribeLane(quote.symbol, 'liquidity', (frame) => {
      const f = frame as LiquidityFrame
      const col: Column = { ts: Date.now(), levels: new Map(), lastPrice: f.mid }
      for (const [p, q] of f.book.bids) col.levels.set(p, { bid: q, ask: 0 })
      for (const [p, q] of f.book.asks) {
        const prev = col.levels.get(p) ?? { bid: 0, ask: 0 }
        col.levels.set(p, { bid: prev.bid, ask: q })
      }
      tickRef.current = f.tick
      priceRef.current = f.mid
      const cols = columnsRef.current
      cols.push(col)
      if (cols.length > MAX_COLS) cols.splice(0, cols.length - MAX_COLS)

      let bidVol = 0, askVol = 0
      col.levels.forEach(({ bid, ask }) => { bidVol += bid; askVol += ask })
      setStats({ bidVol: Math.round(bidVol), askVol: Math.round(askVol) })
      setElapsedTicks((n) => n + 1)
    })
    return unsub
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

    const colors = readColors()
    const chartW = W - PRICE_AXIS_W
    const chartH = H

    ctx.fillStyle = colors.bg
    ctx.fillRect(0, 0, W, H)

    const cols = columnsRef.current
    if (cols.length === 0) { animFrameRef.current = requestAnimationFrame(render); return }

    const price = priceRef.current
    const tick = tickRef.current
    const halfTicks = Math.floor(TICK_COUNT / 2)
    const priceHi = Math.round((price + halfTicks * tick) / tick) * tick
    const priceLo = priceHi - TICK_COUNT * tick
    const rowH = chartH / TICK_COUNT

    // find global max for color scaling
    let globalMax = 0
    for (const col of cols) {
      col.levels.forEach(({ bid, ask }) => { globalMax = Math.max(globalMax, bid, ask) })
    }
    if (globalMax === 0) { animFrameRef.current = requestAnimationFrame(render); return }

    // draw columns right-to-left (newest = rightmost)
    const visibleCols = Math.min(cols.length, Math.floor(chartW / COL_WIDTH))
    const startIdx = cols.length - visibleCols

    for (let ci = startIdx; ci < cols.length; ci++) {
      const col = cols[ci]
      const x = chartW - (cols.length - ci) * COL_WIDTH

      col.levels.forEach(({ bid, ask }, p) => {
        if (p < priceLo || p > priceHi) return
        const row = Math.floor((priceHi - p) / tick)
        const y = row * rowH

        if (bid > 0) {
          const intensity = Math.min(1, bid / globalMax) ** 0.5
          ctx.fillStyle = interpolateColor(colors.bidHigh, intensity)
          ctx.fillRect(x, y, COL_WIDTH, Math.max(1, rowH - 0.5))
          // large order bubble
          if (intensity > BLOCK_RATIO) {
            const r = Math.min(rowH * 0.45, COL_WIDTH * 0.9)
            ctx.fillStyle = colors.bidHigh + 'cc'
            ctx.beginPath()
            ctx.arc(x + COL_WIDTH / 2, y + rowH / 2, r, 0, Math.PI * 2)
            ctx.fill()
          }
        }

        if (ask > 0) {
          const intensity = Math.min(1, ask / globalMax) ** 0.5
          ctx.fillStyle = interpolateColor(colors.askHigh, intensity)
          ctx.fillRect(x, y, COL_WIDTH, Math.max(1, rowH - 0.5))
          if (intensity > BLOCK_RATIO) {
            const r = Math.min(rowH * 0.45, COL_WIDTH * 0.9)
            ctx.fillStyle = colors.askHigh + 'cc'
            ctx.beginPath()
            ctx.arc(x + COL_WIDTH / 2, y + rowH / 2, r, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      })
    }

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
    for (let ci = startIdx; ci < cols.length; ci += xLabelEvery) {
      const col = cols[ci]
      const x = chartW - (cols.length - ci) * COL_WIDTH
      const d = new Date(col.ts)
      const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
      ctx.fillStyle = colors.grid
      ctx.fillRect(x, chartH - 14, 1, 14)
      ctx.fillStyle = colors.text
      ctx.fillText(label, x, chartH - 2)
    }

    // bid/ask wall labels — strongest resting level per side in the newest column
    const newestCol = cols[cols.length - 1]
    let bestBidP = 0, bestBidQ = 0, bestAskP = 0, bestAskQ = 0
    newestCol.levels.forEach(({ bid, ask }, p) => {
      if (bid > bestBidQ) { bestBidQ = bid; bestBidP = p }
      if (ask > bestAskQ) { bestAskQ = ask; bestAskP = p }
    })
    const wallX = chartW - COL_WIDTH * 2
    ctx.font = `10px "Roboto Mono", monospace`
    if (bestBidQ > 0 && bestBidP >= priceLo && bestBidP <= priceHi) {
      const row = Math.floor((priceHi - bestBidP) / tick)
      const y = row * rowH + rowH / 2
      ctx.textAlign = 'right'
      ctx.fillStyle = colors.bidHigh
      ctx.fillText(`买墙 ${Math.round(bestBidQ)}`, wallX, y + 3)
    }
    if (bestAskQ > 0 && bestAskP >= priceLo && bestAskP <= priceHi) {
      const row = Math.floor((priceHi - bestAskP) / tick)
      const y = row * rowH + rowH / 2
      ctx.textAlign = 'right'
      ctx.fillStyle = colors.askHigh
      ctx.fillText(`卖墙 ${Math.round(bestAskQ)}`, wallX, y - 5)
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
      ctx.strokeStyle = colors.crosshair + '80'
      ctx.lineWidth = 0.5
      ctx.setLineDash([2, 4])
      ctx.beginPath(); ctx.moveTo(0, cpY); ctx.lineTo(chartW, cpY); ctx.stroke()
      ctx.setLineDash([])
    }

    // liquidity intensity legend (低→高 gradient bar, bottom-left of chart)
    const legendW = 90, legendH = 8, legendX = 6, legendY = chartH - 20
    const grad = ctx.createLinearGradient(legendX, 0, legendX + legendW, 0)
    grad.addColorStop(0, interpolateColor(colors.bidHigh, 0.08))
    grad.addColorStop(1, interpolateColor(colors.bidHigh, 1))
    ctx.fillStyle = grad
    ctx.fillRect(legendX, legendY, legendW, legendH)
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
          <span className="md-typescale-label-small" style={{ color: 'var(--term-up)' }}>
            Bid {imbalance}%
          </span>
          <span className="md-typescale-label-small" style={{ color: 'var(--term-down)' }}>
            Ask {100 - imbalance}%
          </span>
        </>
      }
    >
      <div className="lhm-body">
        <div className="lhm-wrap" ref={wrapRef}>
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
  settings: [],
}
