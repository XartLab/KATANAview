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
import { seedOrderBook, walkOrderBook } from '@/lib/orderflow-data'
import type { Quote } from '@/lib/market-data'
import { fmtPrice } from '@/lib/market-data'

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

  // Simulated orderbook for non-crypto symbols
  const simRef = useRef<ReturnType<typeof seedOrderBook> | null>(null)
  const [crosshairPrice, setCrosshairPrice] = useState<number | null>(null)
  const [stats, setStats] = useState({ bidVol: 0, askVol: 0 })

  const tickRef = useRef(inferTickFromPrice(quote.price))
  const priceRef = useRef(quote.price)
  priceRef.current = quote.price

  // Seed simulated orderbook once per symbol
  useEffect(() => {
    if (!isLive) {
      simRef.current = seedOrderBook(quote.symbol, quote.price, 30)
    }
  }, [quote.symbol, isLive, quote.price])

  // Push a new column every 100ms
  useEffect(() => {
    let seed = Date.now()
    const iv = setInterval(() => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const tick = tickRef.current
      const price = priceRef.current
      const col: Column = { ts: Date.now(), levels: new Map(), lastPrice: price }

      if (liveL2?.bids && liveL2.bids.length > 0) {
        // Real L2: read from live snapshot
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
      } else if (simRef.current) {
        // Simulated: walk and read
        simRef.current = walkOrderBook(simRef.current, seed, price, tick)
        for (const [p, q] of simRef.current.bids) {
          col.levels.set(p, { bid: q, ask: 0 })
        }
        for (const [p, q] of simRef.current.asks) {
          const prev = col.levels.get(p) ?? { bid: 0, ask: 0 }
          col.levels.set(p, { bid: prev.bid, ask: q })
        }
      }

      const cols = columnsRef.current
      cols.push(col)
      if (cols.length > MAX_COLS) cols.splice(0, cols.length - MAX_COLS)

      // quick stats for header
      let bidVol = 0, askVol = 0
      col.levels.forEach(({ bid, ask }) => { bidVol += bid; askVol += ask })
      setStats({ bidVol: Math.round(bidVol), askVol: Math.round(askVol) })
    }, 100)
    return () => clearInterval(iv)
  }, [liveL2, quote.symbol])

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

    // last-price line
    const lastRow = Math.floor((priceHi - price) / tick)
    const lastY = lastRow * rowH + rowH / 2
    ctx.strokeStyle = colors.crosshair
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    ctx.beginPath(); ctx.moveTo(0, lastY); ctx.lineTo(chartW, lastY); ctx.stroke()
    ctx.setLineDash([])

    // price axis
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
            : <span className="sim-badge md-typescale-label-small">SIM</span>}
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
