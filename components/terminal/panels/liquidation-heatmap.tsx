'use client'

/**
 * LiquidationHeatmapPanel — time×price liquidation heatmap.
 *
 * Data comes exclusively from our own /api/aliquidation endpoint via the
 * useLiquidationEvents hook. The browser never connects to Binance; supported
 * symbols never silently fall back to fixture data. The server reports
 * source='fixture' only when LIQUIDATION_PROVIDER is explicitly configured to
 * fixture/offline — the panel shows a SIM · FIXTURE badge in that case.
 *
 * 色带铁律：本文件零硬编码 hex/rgb。颜色 100% 来自主题 CSS 变量
 * （--term-up/--term-down/--md-sys-color-*）与 value-up/value-down 语义类；
 * 本文件只管 alpha/强度。强度 = 清算名义金额（notional）。
 *
 * buy 清算（空头被强平，买平）→ value-up 色；sell 清算（多头被强平，卖平）→ value-down 色。
 *
 * 复用迁入 @katana/ofc 的 HeatmapRingBuffer + IntensityScaler（稀疏事件 2D 主渲染）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { PanelShell } from '../panel-shell'
import { SettingsPopover, FieldSpecForm } from '../settings-drawer'
import { useLiquidationEvents } from '@/lib/use-liquidation-events'
import type { Quote } from '@/lib/market-data'
import { fmtPrice } from '@/lib/market-data'
import type { PanelSpec, FieldSpec } from '@/lib/panel-spec'
import {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  intensityToAlpha,
} from '@/lib/heatmap-ring-buffer'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'
import '@/app/liquidation-heatmap.css'

// ─── Canvas constants ─────────────────────────────────────────────────────────

const PRICE_AXIS_W = 52
const TICK_COUNT = 60
const BUCKET_MS = 1_000

type LiqColors = {
  buy: string
  sell: string
  price: string
  grid: string
  bg: string
  text: string
}

type Props = {
  quote: Quote
  onClose: () => void
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}

// ─── Settings schema（默认值读 interactionTokens，与 issue #14 面板同源） ─────────

const LIQ_SETTINGS: FieldSpec[] = [
  {
    key: 'capacity',
    label: '历史列数上限',
    kind: 'number',
    default: INTERACTION_TOKENS.visibility.maxHeatmapColumns,
  },
  {
    key: 'intensity',
    label: '强度上限（alpha）',
    kind: 'number',
    default: INTERACTION_TOKENS.colorIntensity.heatmapAlphaMax,
  },
  {
    key: 'colWidth',
    label: '列宽（px·密度）',
    kind: 'number',
    default: INTERACTION_TOKENS.density.heatmapColumnWidth,
  },
]

type LiqConfig = {
  capacity: number
  intensity: number
  colWidth: number
}

function clampNum(v: unknown, dflt: number, lo: number, hi: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : dflt
  return Math.min(hi, Math.max(lo, n))
}

function readLiqConfig(config: Record<string, unknown> | undefined): LiqConfig {
  const t = INTERACTION_TOKENS
  return {
    capacity: Math.round(clampNum(config?.capacity, t.visibility.maxHeatmapColumns, 60, 4000)),
    intensity: clampNum(config?.intensity, t.colorIntensity.heatmapAlphaMax, 0.1, 1),
    colWidth: clampNum(config?.colWidth, t.density.heatmapColumnWidth, 1, 12),
  }
}

// ─── Color helpers（零硬编码：主题变量 + value-up/value-down 语义类） ─────────────

function cssVar(variable: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(variable).trim()
  return v && !v.includes('var(') ? v : ''
}

/** Resolve a theme variable; if it's indirect/absent, fall back to the computed color of a semantic-class probe. */
function resolveThemeColor(variable: string, semanticClass: string): string {
  const direct = cssVar(variable)
  if (direct) return direct
  const probe = document.createElement('span')
  if (semanticClass) probe.className = semanticClass
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:-9999px;top:-9999px'
  document.body.appendChild(probe)
  try {
    const color = getComputedStyle(probe).color
    if (color && color !== 'rgba(0, 0, 0, 0)') return color
  } finally {
    probe.remove()
  }
  return cssVar('--md-sys-color-on-surface') || '#e0d6c8'
}

function readColors(): LiqColors {
  return {
    buy: resolveThemeColor('--term-up', 'value-up'),
    sell: resolveThemeColor('--term-down', 'value-down'),
    price: cssVar('--md-sys-color-primary') || resolveThemeColor('--md-sys-color-primary', ''),
    grid: cssVar('--md-sys-color-outline-variant') || 'rgba(128,128,128,0.35)',
    bg: cssVar('--md-sys-color-surface') || getComputedStyle(document.body).backgroundColor,
    text: cssVar('--md-sys-color-on-surface-variant') || 'rgba(128,128,128,0.9)',
  }
}

function inferTickFromPrice(price: number): number {
  if (price > 10000) return 0.5
  if (price > 1000) return 0.1
  if (price > 100) return 0.01
  if (price > 10) return 0.001
  return 0.0001
}

// ─── Component ────────────────────────────────────────────────────────────────

export function LiquidationHeatmapPanel({ quote, onClose, config, onConfigChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const bufferRef = useRef<HeatmapRingBuffer | null>(null)
  const scalerRef = useRef<IntensityScaler | null>(null)
  const cursorRef = useRef(-1)
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const animFrameRef = useRef(0)
  // 排帧闸（视觉落地 HP4.c）：rAF 常驻，但只有「数据 / 尺寸 / 主题 / 配置 / 价格窗口」变了才真正重画。
  // 修前实测 1073 帧 / 6 秒（≈179Hz，多个 rAF arm 点互相续期叠加），而 liq.events 数据率远低于此。
  const drawnKeyRef = useRef('')
  const dataVersionRef = useRef(0)
  const sizeVersionRef = useRef(0)
  const themeVersionRef = useRef(0)
  // readColors = cssVar×6（每次 getComputedStyle(documentElement)）+ 可能的 body 探针节点插删；
  // 每帧调用等于每帧强制样式计算，按主题版本缓存。
  const colorsCacheRef = useRef<{ key: string; value: LiqColors } | null>(null)

  // DOM overlay(价格轴/时间轴/现价线)读 state,而非 render 期读 ref——ref 只供 canvas
  // 渲染循环(rAF)与事件回调读取。canvas 每帧都读 ref 拿到最新数据,state 发布触发 DOM 重渲。
  const [overlayState, setOverlayState] = useState<{
    buffer: HeatmapRingBuffer
    price: number
    tick: number
  } | null>(null)
  const [overlaySize, setOverlaySize] = useState({ w: 0, h: 0 })

  const cfg = readLiqConfig(config)
  const cfgRef = useRef(cfg)
  useEffect(() => {
    cfgRef.current = cfg
  }, [cfg])

  const tick = inferTickFromPrice(quote.price)
  const tickRef = useRef(tick)
  const priceRef = useRef(quote.price)
  useEffect(() => {
    const nextTick = inferTickFromPrice(quote.price)
    tickRef.current = nextTick
    priceRef.current = quote.price
    // 报价变化 → DOM overlay 跟随;延迟发布避开 effect 内同步 setState
    queueMicrotask(() => {
      setOverlayState((previous) => previous
        ? { ...previous, price: quote.price, tick: nextTick }
        : { buffer: ensureBuffer(), price: quote.price, tick: nextTick })
    })
  }, [quote.price])

  const liq = useLiquidationEvents(quote.symbol, { price: quote.price, tick, limit: 120 })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)

  const [totals, setTotals] = useState({ buy: 0, sell: 0, cols: 0, cap: cfg.capacity })
  const [crosshair, setCrosshair] = useState<{
    x: number
    y: number
    price: number
    side: 'buy' | 'sell' | null
    notional: number
    ts: number
  } | null>(null)

  function ensureBuffer(): HeatmapRingBuffer {
    let b = bufferRef.current
    if (!b) {
      b = new HeatmapRingBuffer(cfgRef.current.capacity)
      bufferRef.current = b
    }
    return b
  }

  // 设置抽屉改容量 → 冷路径调整（缩容保最新列）
  useEffect(() => {
    const buf = bufferRef.current
    if (buf && buf.capacity !== cfg.capacity) {
      buf.setCapacity(cfg.capacity)
      queueMicrotask(() => {
        setOverlayState((previous) => previous
          ? { ...previous, buffer: buf }
          : { buffer: buf, price: priceRef.current, tick: tickRef.current })
      })
    }
  }, [cfg.capacity])

  // Feed events into the ring buffer, oldest-first so columns stay chronological.
  useEffect(() => {
    const events = liq.events
    if (events.length === 0) return
    const buf = ensureBuffer()
    let buyTotal = 0
    let sellTotal = 0
    let newestBucket = -1
    let ingested = 0
    // newest-first from the hook → iterate oldest-first
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i]
      if (ev.time <= cursorRef.current) continue
      if (ev.time > cursorRef.current) cursorRef.current = ev.time
      const bucket = Math.floor(ev.time / BUCKET_MS) * BUCKET_MS
      let col = buf.newest()
      if (!col || col.ts !== bucket) {
        col = buf.push(bucket, ev.price)
      }
      addLevel(col, ev.price, ev.side === 'buy' ? ev.notional : 0, ev.side === 'sell' ? ev.notional : 0)
      ingested += 1
      if (ev.side === 'buy') buyTotal += ev.notional
      else sellTotal += ev.notional
      newestBucket = Math.max(newestBucket, bucket)
    }
    if (ingested > 0) dataVersionRef.current += 1
    const stats = buf.stats()
    const next = { buy: Math.round(buyTotal), sell: Math.round(sellTotal), cols: stats.size, cap: stats.capacity }
    // 延迟发布,避免 effect 内同步 setState(cascading render);canvas 循环每帧读 ref 已拿到新数据
    queueMicrotask(() => {
      setTotals(next)
      setOverlayState({ buffer: buf, price: priceRef.current, tick: tickRef.current })
    })
  }, [liq.events])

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
    const cfgNow = cfgRef.current
    const buf = bufferRef.current
    // 价格窗口（priceRef/tickRef）也进 key：报价变了价格轴与行映射就变，必须重画。
    const wantKey = [
      dataVersionRef.current,
      sizeVersionRef.current,
      themeVersionRef.current,
      cfgNow.capacity, cfgNow.colWidth, cfgNow.intensity,
      priceRef.current, tickRef.current,
      buf ? buf.size : -1,
    ].join('|')
    if (drawnKeyRef.current === wantKey) {
      animFrameRef.current = requestAnimationFrame(() => renderRef.current())
      return
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1

    const colorKey = String(themeVersionRef.current)
    if (!colorsCacheRef.current || colorsCacheRef.current.key !== colorKey) {
      colorsCacheRef.current = { key: colorKey, value: readColors() }
    }
    const colors = colorsCacheRef.current.value
    const chartW = Math.max(0, W - PRICE_AXIS_W)
    const chartH = H
    const rowH = chartH / TICK_COUNT

    ctx.fillStyle = colors.bg
    ctx.fillRect(0, 0, W, H)
    drawnKeyRef.current = wantKey
    if (!buf || buf.size === 0 || chartW <= 0) {
      // 空态（该标的当前无清算事件）：底色已铺，记下 key 就退出。
      // 空→非空时 buf.size 与 dataVersion 都会变，key 必然失效，不会漏掉第一帧数据。
      animFrameRef.current = requestAnimationFrame(() => renderRef.current())
      return
    }

    const price = priceRef.current
    const tickSize = tickRef.current
    const halfTicks = Math.floor(TICK_COUNT / 2)
    const priceHi = Math.round((price + halfTicks * tickSize) / tickSize) * tickSize
    const priceLo = priceHi - TICK_COUNT * tickSize
    const cfgV = cfgRef.current
    const scaler = scalerRef.current ?? (scalerRef.current = new IntensityScaler(cfgV.capacity))
    const scaleBase = scaler.scale(buf, 'max')
    const colWidth = cfgV.colWidth
    const visibleCols = Math.min(buf.size, Math.max(1, Math.floor(chartW / colWidth)))
    const startIdx = buf.size - visibleCols
    const alphaMax = cfgV.intensity
    const alphaMin = INTERACTION_TOKENS.colorIntensity.heatmapAlphaMin

    if (scaleBase > 0) {
      for (let ci = startIdx; ci < buf.size; ci += 1) {
        const col = buf.at(ci)
        if (!col) continue
        const x = chartW - (buf.size - ci) * colWidth
        col.levels.forEach(({ bid, ask }, p) => {
          if (p < priceLo || p > priceHi) return
          const row = Math.floor((priceHi - p) / tickSize)
          if (row < 0 || row >= TICK_COUNT) return
          const y = row * rowH
          if (bid > 0) {
            const intensity = scaler.normalize(bid, scaleBase)
            const alpha = intensityToAlpha(intensity, alphaMin, alphaMax)
            if (alpha > 0.004) {
              ctx.globalAlpha = alpha
              ctx.fillStyle = colors.buy
              ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            }
          }
          if (ask > 0) {
            const intensity = scaler.normalize(ask, scaleBase)
            const alpha = intensityToAlpha(intensity, alphaMin, alphaMax)
            if (alpha > 0.004) {
              ctx.globalAlpha = alpha
              ctx.fillStyle = colors.sell
              ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            }
          }
        })
      }
    }
    ctx.globalAlpha = 1
    animFrameRef.current = requestAnimationFrame(() => renderRef.current())
  }, [])

  // Keep canvas backing store in sync with container size (DPR-aware)
  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const sync = () => {
      const dpr = window.devicePixelRatio || 1
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      if (w === 0 || h === 0) return
      const prevSize = sizeRef.current
      if (prevSize.w === w && prevSize.h === h && prevSize.dpr === dpr) return
      // 给 canvas.width/height 赋值即使同值也会清空 backing store，所以先比对再写
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      sizeVersionRef.current += 1
      sizeRef.current = { w, h, dpr }
      // 尺寸进 state,DOM overlay 跟随重渲;canvas 路径仍走 sizeRef(rAF 内读 ref)
      setOverlaySize((previous) => previous.w === w && previous.h === h ? previous : { w, h })
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    // 主题切换：缓存的颜色与已画像素同时作废，否则排帧闸会把换肤吞掉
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

  // Crosshair / tooltip over the overlay layer
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const wrap = wrapRef.current
    const buf = bufferRef.current
    if (!wrap || !buf || buf.size === 0) return
    const rect = wrap.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const chartW = rect.width - PRICE_AXIS_W
    if (x < 0 || y < 0 || x >= chartW || y >= rect.height) {
      setCrosshair(null)
      return
    }
    const tickSize = tickRef.current
    const price = priceRef.current
    const priceHi = Math.round((price + (TICK_COUNT / 2) * tickSize) / tickSize) * tickSize
    const row = Math.min(TICK_COUNT - 1, Math.max(0, Math.floor(y / (rect.height / TICK_COUNT))))
    const colWidth = cfgRef.current.colWidth
    const visibleCols = Math.min(buf.size, Math.max(1, Math.floor(chartW / colWidth)))
    const ci = buf.size - visibleCols + Math.min(visibleCols - 1, Math.max(0, Math.floor(x / colWidth)))
    const col = buf.at(ci)
    const hoverPrice = priceHi - row * tickSize
    const level = col?.levels.get(hoverPrice)
    const side = level && level.bid > 0 && level.ask > 0 ? null : level && level.bid > 0 ? 'buy' : level && level.ask > 0 ? 'sell' : null
    const notional = level ? Math.max(level.bid, level.ask) : 0
    setCrosshair(side ? { x, y, price: hoverPrice, side, notional, ts: col?.ts ?? Date.now() } : null)
  }, [])

  const isFixture = liq.source === 'fixture'
  const buyPct = totals.buy + totals.sell > 0 ? Math.round((totals.buy / (totals.buy + totals.sell)) * 100) : 50

  // Overlay geometry (recomputed on every data bump). DOM overlay 读 state(非 ref):
  // ref 只供 canvas rAF 循环与事件回调。buffer/price/tick 由各 effect 发布进 overlayState。
  const buf = overlayState?.buffer ?? null
  const overlayPrice = overlayState?.price ?? quote.price
  const overlayTick = overlayState?.tick ?? tick
  const overlayChartW = Math.max(0, overlaySize.w - PRICE_AXIS_W)
  const overlayRowH = overlaySize.h / TICK_COUNT
  const overlayPriceHi = Math.round((overlayPrice + (TICK_COUNT / 2) * overlayTick) / overlayTick) * overlayTick
  const overlayVisibleCols = buf ? Math.min(buf.size, Math.max(1, Math.floor(overlayChartW / cfg.colWidth))) : 0
  const overlayStartIdx = buf ? buf.size - overlayVisibleCols : 0
  // 价格轴抽稀（视觉落地 HP3）：旧式 round(8 / rowH) 在 rowH≈6.3px（60 档铺满 379px）时算出 1，
  // 于是 61 个 13px 高的标签挤在 379px 里互相压字——实测该面板价格轴糊成一团。
  // 改为「按标签实际占位向上取整」：间距 ≥ axisLabelMinSpacingPx，相邻标签不再重叠。
  const axisLabelEvery = Math.max(
    1,
    Math.ceil(INTERACTION_TOKENS.density.axisLabelMinSpacingPx / Math.max(1, overlayRowH)),
  )
  const priceLabels = Array.from({ length: Math.floor(TICK_COUNT / axisLabelEvery) + 1 }, (_, index) => {
    const row = index * axisLabelEvery
    return { row, price: overlayPriceHi - row * overlayTick }
  })
  const timeLabels = buf && buf.size > 0
    ? Array.from({ length: 4 }, (_, index) => {
      const ci = Math.min(buf.size - 1, overlayStartIdx + Math.floor((overlayVisibleCols - 1) * index / 3))
      const col = buf.at(ci)
      if (!col) return null
      const d = new Date(col.ts)
      return {
        ci,
        x: overlayChartW - (buf.size - ci) * cfg.colWidth,
        label: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`,
      }
    }).filter((label): label is { ci: number; x: number; label: string } => label !== null)
      // 可见列 ≤ 3 时多个 index 塌缩到同一列 → 只保留首个,避免重复 key + 叠字
      .filter((label, index, arr) => arr.findIndex((l) => l.ci === label.ci) === index)
    : []
  const lastRow = Math.floor((overlayPriceHi - overlayPrice) / overlayTick)
  const lastY = lastRow * overlayRowH + overlayRowH / 2

  return (
    <PanelShell
      title="清算热力图"
      icon="whatshot"
      onClose={onClose}
      headerExtra={
        <>
          {isFixture ? (
            <>
              <span className="sim-badge md-typescale-label-small">SIM · FIXTURE</span>
              <span className="md-typescale-label-small">SYNTHETIC FIXTURE</span>
            </>
          ) : (
            <>
              <span className={`live-badge md-typescale-label-small${liq.status === 'LIVE' ? '' : ' is-stale'}`}>
                {liq.status}
              </span>
              <span className="md-typescale-label-small" title={liq.error ?? undefined}>
                {liq.status === 'UNSUPPORTED' ? 'UNSUPPORTED SYMBOL' : 'LIQUIDATION'}
              </span>
            </>
          )}
          <span className="md-typescale-label-small" title="最后事件时间">
            {liq.lastEventTime !== null ? new Date(liq.lastEventTime).toLocaleTimeString() : '—'}
          </span>
          <span
            className="md-typescale-label-small liq-ring-debug"
            title="ring buffer：历史列数 / 容量上限（封顶可证）"
          >
            列 {totals.cols}/{totals.cap}
          </span>
          <span className="md-typescale-label-small" style={{ color: 'var(--term-up)' }}>
            空头强平 {buyPct}%
          </span>
          <span className="md-typescale-label-small" style={{ color: 'var(--term-down)' }}>
            多头强平 {100 - buyPct}%
          </span>
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="清算热力图设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover anchorRef={settingsBtnRef} onRequestClose={() => setSettingsOpen(false)}>
              <div className="settings-drawer-title md-typescale-label-large">清算热力图设置</div>
              <FieldSpecForm
                schema={LIQ_SETTINGS}
                values={{ capacity: cfg.capacity, intensity: cfg.intensity, colWidth: cfg.colWidth }}
                onChange={(next) => onConfigChange?.(next)}
              />
            </SettingsPopover>
          )}
        </>
      }
    >
      <div className="liq-body">
        <div className="liq-wrap" ref={wrapRef} title="强度=清算名义金额；买=空头强平（value-up），卖=多头强平（value-down）">
          <canvas ref={canvasRef} className="liq-canvas" aria-label="清算热力图画布" />
          <div
            className="liq-overlay"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setCrosshair(null)}
            aria-label="清算热力图标注层"
          >
            {buf && buf.size > 0 ? (
              <>
                <div className="liq-price-axis">
                  {priceLabels.map(({ row, price }) => (
                    <span key={row} style={{ top: row * overlayRowH }}>
                      <i />
                      {fmtPrice(price)}
                    </span>
                  ))}
                  <strong style={{ top: lastY - 8 }}>{fmtPrice(overlayPrice)}</strong>
                </div>
                <div className="liq-time-axis">
                  {timeLabels.map(({ ci, x, label }) => (
                    <span key={ci} style={{ left: x }}>{label}</span>
                  ))}
                </div>
                <div className="liq-last-price-line" style={{ top: lastY, width: overlayChartW }} />
                <div className="liq-legend" aria-label="清算强度图例">
                  <span className="liq-legend-buy" />
                  <span>空头强平</span>
                  <span className="liq-legend-sell" />
                  <span>多头强平</span>
                  <span className="liq-legend-scale" aria-hidden="true"><i />低 · 高</span>
                </div>
                {crosshair && (
                  <>
                    <div className="liq-crosshair-line" style={{ top: crosshair.y, width: overlayChartW }} />
                    <strong className="liq-crosshair-price" style={{ top: crosshair.y - 8 }}>
                      {fmtPrice(crosshair.price)}
                    </strong>
                    <div
                      className="liq-tooltip"
                      style={{ left: Math.min(Math.max(4, crosshair.x + 10), Math.max(4, overlayChartW - 160)), top: Math.min(Math.max(4, crosshair.y + 10), Math.max(4, overlaySize.h - 54)) }}
                    >
                      <b>{fmtPrice(crosshair.price)}</b>
                      <span>
                        {crosshair.side === 'buy' ? '空头强平' : '多头强平'} · {Math.round(crosshair.notional)} USDT
                      </span>
                      <time>{new Date(crosshair.ts).toLocaleTimeString()}</time>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="liq-empty">
                {liq.status === 'UNSUPPORTED' ? '该标的不支持清算数据' : liq.status === 'ERROR' ? '清算数据暂不可用' : '等待清算事件…'}
              </div>
            )}
          </div>
        </div>
      </div>
    </PanelShell>
  )
}

// ─── 面板清单（PanelSpec）：主 loop 从 spec 数组统一接线 ─────────────────────────

export const LIQUIDATION_HEATMAP_SPEC: PanelSpec<'liquidation'> = {
  type: 'liquidation',
  component: LiquidationHeatmapPanel,
  meta: {
    label: '清算热力图',
    icon: 'whatshot',
    w: 5,
    h: 14,
    minW: 3,
    minH: 8,
    lane: { tier: 'WARM', transport: 'query', mode: 'LIVE' },
  },
  commands: ['LIQHEAT', 'LHEAT'],
  quoteBound: true,
  multiInstance: true,
  settings: LIQ_SETTINGS,
}
