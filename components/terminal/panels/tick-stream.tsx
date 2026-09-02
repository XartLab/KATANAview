'use client'

// Tick Stream 面板（Phase 2.2，clean-room 重写，参考 tapedelta docs 的行为面）
//
// 三块内容：
//   ① 微盘热图（时间 × 价格，买/卖分色，强度 = 挂单量，现价线）——有界环形存储
//      （MicroHeatmap 复用 @katana/ofc 的 HeatmapRingBuffer/addLevel 语义，列数封顶可证）。
//   ② 逐笔成交流（复用 tape.tsx 的列表行样式语义，自动滚动到最新）。
//   ③ VWAP 摘要（从 prints 窗口纯函数计算）。
//
// 数据源铁律（evidence-chain）：fixture/演示品种订阅 kd-feed 'tape' + 'liquidity' lane；
// 实盘 Binance crypto（quote.universe==='crypto' 或 useBinanceL2 返回 binanceSymbol）走
// useBinanceL2 喂微盘，逐笔诚实留空并显示「无实时逐笔」占位——绝不消费 fixture lane 数据。
//
// 涨跌色铁律：全文件只用 --term-up/--term-down（含既有 value-up/value-down 类与 tape 系列类），
// 画布颜色一律从主题 CSS 变量 getComputedStyle 读取，零硬编码 hex/rgb。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fmtPrice, fmtVolume, type Quote } from '@/lib/market-data'
import { inferTick, type TradePrint } from '@/lib/orderflow-data'
import { subscribeLane, type LiquidityFrame, type TapeFrame } from '@/lib/kd-feed'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import { BINANCE_DEPTH_REST_LIMIT } from '@/lib/binance-depth'
import {
  MicroHeatmap,
  addBookLevels,
  computeVwap,
  pushPrintsBounded,
} from '@/lib/tick-stream-data'
import { classifyTradeMagnitude, formatTapeTime } from '@/lib/smart-tape'
import { intensityToAlpha } from '@/lib/heatmap-ring-buffer'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'
import { TerminalStatus } from '../terminal-status'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'
import '@/app/tick-stream.css'

const TOKENS = INTERACTION_TOKENS
/** 逐笔缓冲上限：复用 tape 的 token（44 行） */
const MAX_ROWS = TOKENS.visibility.maxTapeRows
/** 微盘热图列数上限：固定容量环形缓冲，零无界累积 */
const HEAT_CAPACITY = 120
/** 微盘热图可见价格行数（奇数，现价居中） */
const ROW_COUNT = 21
/** 右侧价格轴宽度（px） */
const PRICE_AXIS_W = 52

type TickView = {
  anchor: number
  tick: number
  size: number
  cap: number
  bidTotal: number
  askTotal: number
}

type ThemeColors = {
  bid: string
  ask: string
  price: string
  grid: string
  bg: string
}

/** 从主题 CSS 变量读取画布颜色（色相真源在 globals.css/terminal.css，这里零硬编码 hex）。 */
function readThemeColors(): ThemeColors {
  const s = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null
  const get = (name: string, ...fallbacks: string[]): string => {
    if (!s) return ''
    const v = s.getPropertyValue(name).trim()
    if (v && !v.includes('var(')) return v
    for (const f of fallbacks) {
      const fv = s.getPropertyValue(f).trim()
      if (fv && !fv.includes('var(')) return fv
    }
    return ''
  }
  return {
    bid: get('--term-up', '--md-sys-color-primary'),
    ask: get('--term-down', '--md-sys-color-primary'),
    price: get('--md-sys-color-primary', '--term-up'),
    grid: get('--md-sys-color-outline-variant', '--md-sys-color-outline'),
    bg: get('--md-sys-color-surface', '--md-sys-color-surface-container-low'),
  }
}

/** 紧凑价格轴格式化：>1000 不带小数（BTC 等），中价 1 位小数，低价保留两位。 */
function fmtAxisPrice(v: number): string {
  if (!Number.isFinite(v)) return '—'
  const abs = Math.abs(v)
  if (abs >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (abs >= 100) return v.toFixed(1)
  if (abs >= 10) return v.toFixed(2)
  return v.toFixed(3)
}

export function TickStreamPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const binanceL2 = useBinanceL2(quote.symbol, { levels: BINANCE_DEPTH_REST_LIMIT, fullDepth: true })
  // 实盘 crypto 面：即使 Binance 连接中/失败/不支持，也保持为空而不是让 fixture lane 泄漏进来。
  const isBinanceCrypto = quote.universe === 'crypto' || binanceL2.binanceSymbol !== null
  const cryptoL2Live = isBinanceCrypto && binanceL2.status === 'LIVE' && binanceL2.live
  const cryptoStatusLabel =
    binanceL2.status === 'EMPTY' && binanceL2.reason === 'connecting' ? 'CONNECTING' : binanceL2.status

  const heatRef = useRef<MicroHeatmap | null>(null)
  const tickRef = useRef(inferTick(quote.price))

  const [view, setView] = useState<TickView>(() => ({
    anchor: quote.price,
    tick: inferTick(quote.price),
    size: 0,
    cap: HEAT_CAPACITY,
    bidTotal: 0,
    askTotal: 0,
  }))
  const viewRef = useRef(view)
  useEffect(() => {
    viewRef.current = view
  }, [view])

  const [prints, setPrints] = useState<TradePrint[]>([])
  const symRef = useRef(quote.symbol)

  const ensureHeat = useCallback(() => {
    if (!heatRef.current) heatRef.current = new MicroHeatmap(HEAT_CAPACITY)
    return heatRef.current
  }, [])

  const publishView = useCallback((heat: MicroHeatmap) => {
    const newest = heat.newest()
    setView((prev) => ({
      anchor: newest?.lastPrice ?? prev.anchor,
      tick: tickRef.current,
      size: heat.size,
      cap: heat.capacity,
      bidTotal: newest?.bidTotal ?? prev.bidTotal,
      askTotal: newest?.askTotal ?? prev.askTotal,
    }))
  }, [])

  // 切换标的：清空环形缓冲与逐笔缓冲，回到确定性空首帧（真实标的保持空直到提供方出数）。
  useEffect(() => {
    if (symRef.current !== quote.symbol) {
      symRef.current = quote.symbol
      heatRef.current?.clear()
      tickRef.current = inferTick(quote.price)
      setPrints([])
      setView({
        anchor: quote.price,
        tick: inferTick(quote.price),
        size: 0,
        cap: HEAT_CAPACITY,
        bidTotal: 0,
        askTotal: 0,
      })
    }
  }, [quote.symbol, quote.price])

  // Fixture 路径：仅非实盘 crypto 标的订阅 kd-feed 'liquidity'（微盘）+ 'tape'（逐笔）。
  useEffect(() => {
    if (isBinanceCrypto) return
    const heat = ensureHeat()
    const unsubLiquidity = subscribeLane(quote.symbol, 'liquidity', (frame) => {
      const f = frame as LiquidityFrame
      tickRef.current = f.tick
      heat.push(Date.now(), f.mid)
      addBookLevels(heat, f.book.bids, 'bid', f.tick)
      addBookLevels(heat, f.book.asks, 'ask', f.tick)
      publishView(heat)
    })
    const unsubTape = subscribeLane(quote.symbol, 'tape', (frame) => {
      const f = frame as TapeFrame
      if (!f.prints || f.prints.length === 0) return
      setPrints((prev) => pushPrintsBounded(prev, f.prints, MAX_ROWS))
    })
    return () => {
      unsubLiquidity()
      unsubTape()
    }
  }, [isBinanceCrypto, quote.symbol, ensureHeat, publishView])

  // 实盘 crypto 路径：useBinanceL2 快照喂微盘（对齐 tick 网格）；逐笔诚实留空。
  useEffect(() => {
    if (!isBinanceCrypto || !cryptoL2Live) return
    const heat = ensureHeat()
    const tick = inferTick(quote.price)
    tickRef.current = tick
    const lastPrice = binanceL2.bids[0]?.[0] ?? binanceL2.asks[0]?.[0] ?? quote.price
    heat.push(Date.now(), lastPrice)
    addBookLevels(heat, binanceL2.bids, 'bid', tick)
    addBookLevels(heat, binanceL2.asks, 'ask', tick)
    publishView(heat)
  }, [isBinanceCrypto, cryptoL2Live, binanceL2.bids, binanceL2.asks, quote.price, ensureHeat, publishView])

  // ---------- 微盘热图画布渲染（2D，颜色全部来自主题 CSS 变量） ----------
  const heatWrapRef = useRef<HTMLDivElement>(null)
  const heatCanvasRef = useRef<HTMLCanvasElement>(null)

  const renderHeat = useCallback(() => {
    const canvas = heatCanvasRef.current
    const wrap = heatWrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const W = wrap.clientWidth
    const H = wrap.clientHeight
    if (W <= 0 || H <= 0) return
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    canvas.style.width = `${W}px`
    canvas.style.height = `${H}px`
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const colors = readThemeColors()
    ctx.globalAlpha = 1
    ctx.fillStyle = colors.bg || 'transparent'
    ctx.fillRect(0, 0, W, H)

    const heat = heatRef.current
    const v = viewRef.current
    if (!heat || heat.size === 0) return

    const tick = v.tick
    const anchor = v.anchor
    if (!Number.isFinite(tick) || tick <= 0) return
    const chartW = Math.max(0, W - PRICE_AXIS_W)
    const rowH = H / ROW_COUNT
    const halfTicks = Math.floor(ROW_COUNT / 2)
    const priceHi = Math.round((anchor + halfTicks * tick) / tick) * tick
    const priceLo = priceHi - ROW_COUNT * tick
    const colWidth = TOKENS.density.heatmapColumnWidth
    const visibleCols = Math.min(heat.size, Math.max(1, Math.floor(chartW / colWidth)))
    const startIdx = heat.size - visibleCols
    const scaleBase = heat.scale('adaptive', TOKENS.colorIntensity.heatmapIntensityPercentile)
    const alphaMin = TOKENS.colorIntensity.heatmapAlphaMin
    const alphaMax = TOKENS.colorIntensity.heatmapAlphaMax
    const newestIdx = heat.size - 1

    // 水平网格
    if (colors.grid) {
      ctx.strokeStyle = colors.grid
      ctx.lineWidth = 1
      ctx.globalAlpha = 0.28
      for (let r = 1; r < ROW_COUNT; r++) {
        const y = Math.round(r * rowH) + 0.5
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(chartW, y)
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }

    if (scaleBase > 0) {
      for (let ci = startIdx; ci < heat.size; ci++) {
        const col = heat.at(ci)
        if (!col) continue
        const x = chartW - (heat.size - ci) * colWidth
        const decay = Math.pow(TOKENS.colorIntensity.heatmapColumnDecay, newestIdx - ci)
        for (const row of col.rows) {
          if (row.price < priceLo || row.price > priceHi) continue
          const r = Math.floor((priceHi - row.price) / tick)
          if (r < 0 || r >= ROW_COUNT) continue
          const y = r * rowH
          if (row.bid > 0 && colors.bid) {
            const a = intensityToAlpha(heat.normalize(row.bid, scaleBase), alphaMin, alphaMax) * decay
            if (a > 0.004) {
              ctx.globalAlpha = a
              ctx.fillStyle = colors.bid
              ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            }
          }
          if (row.ask > 0 && colors.ask) {
            const a = intensityToAlpha(heat.normalize(row.ask, scaleBase), alphaMin, alphaMax) * decay
            if (a > 0.004) {
              ctx.globalAlpha = a
              ctx.fillStyle = colors.ask
              ctx.fillRect(x, y, colWidth, Math.max(1, rowH - 0.5))
            }
          }
        }
      }
    }

    // 现价线
    const lastRow = Math.floor((priceHi - anchor) / tick)
    if (lastRow >= 0 && lastRow < ROW_COUNT && colors.price) {
      const lastY = lastRow * rowH + rowH / 2
      ctx.globalAlpha = 0.9
      ctx.strokeStyle = colors.price
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, lastY)
      ctx.lineTo(chartW, lastY)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }, [])

  useEffect(() => {
    renderHeat()
  }, [renderHeat, view])

  useEffect(() => {
    const wrap = heatWrapRef.current
    if (!wrap) return
    const ro = new ResizeObserver(() => renderHeat())
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [renderHeat])

  // ---------- DOM 覆盖层（价格轴 / 现价线）从 view 派生 ----------
  const tick = view.tick
  const anchor = view.anchor
  const priceHi = Math.round((anchor + Math.floor(ROW_COUNT / 2) * tick) / tick) * tick
  const axisStep = Math.max(1, Math.round(ROW_COUNT / 6))
  const priceLabels = useMemo(() => {
    const labels: Array<{ row: number; price: number }> = []
    for (let i = 0; i * axisStep <= ROW_COUNT; i++) {
      const row = Math.min(ROW_COUNT - 1, i * axisStep)
      labels.push({ row, price: +(priceHi - i * axisStep * tick).toFixed(6) })
    }
    return labels
  }, [priceHi, axisStep, tick])
  const lastRow = Math.min(ROW_COUNT - 1, Math.max(0, Math.floor((priceHi - anchor) / tick)))
  const lastPct = (lastRow / ROW_COUNT) * 100

  // ---------- 逐笔流 + VWAP ----------
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = 0
  }, [prints])

  const vwap = useMemo(() => computeVwap(prints), [prints])
  const totalVol = useMemo(() => prints.reduce((s, p) => s + p.size, 0), [prints])
  const buyVol = useMemo(() => prints.reduce((s, p) => s + (p.side === 'buy' ? p.size : 0), 0), [prints])
  const buyPct = totalVol > 0 ? (buyVol / totalVol) * 100 : 50
  const sellPct = 100 - buyPct
  const maxSize = useMemo(() => Math.max(1, ...prints.map((p) => p.size)), [prints])

  const microImb = view.bidTotal + view.askTotal > 0
    ? Math.round((view.bidTotal / (view.bidTotal + view.askTotal)) * 100)
    : 50

  return (
    <PanelShell
      icon="stream"
      title="Tick Stream"
      metadata={<span className="panel-header-instrument num">{quote.symbol}</span>}
      status={
        isBinanceCrypto ? (
          <TerminalStatus
            status={cryptoStatusLabel}
            label={`BINANCE USDS-M · ${cryptoStatusLabel}`}
            detail={binanceL2.reason}
            title={binanceL2.error ?? binanceL2.reason}
          />
        ) : (
          <TerminalStatus status="FIXTURE" label="FIXTURE PLAYBACK" />
        )
      }
      headerExtra={
        <>
          <span
            className="tick-ring-debug md-typescale-label-small"
            title="微盘热图 ring buffer：列数 / 容量上限（封顶可证，无无界累积）"
          >
            列 {view.size}/{view.cap}
          </span>
          <span className="md-typescale-label-small" aria-label="微盘买卖挂单失衡">
            <span className="value-up">买 {microImb}%</span>
            <span className="tick-imb-sep" aria-hidden="true">·</span>
            <span className="value-down">卖 {100 - microImb}%</span>
          </span>
        </>
      }
      onClose={onClose}
      bodyClassName="tick-body"
      density="compact"
    >
      <div className="tick-heat-wrap" ref={heatWrapRef}>
        <canvas
          ref={heatCanvasRef}
          className="tick-heat-canvas"
          aria-label="Tick Stream 微盘热力图（时间 × 价格，买卖分色）"
        />
        <div className="tick-heat-axis" aria-hidden="true">
          {priceLabels.map(({ row, price }) => (
            <span key={row} className="tick-heat-axis-label num" style={{ top: `${(row / ROW_COUNT) * 100}%` }}>
              <i />
              {fmtAxisPrice(price)}
            </span>
          ))}
          <strong
            className="tick-heat-axis-last num"
            style={{ top: `${Math.max(2, Math.min(98, lastPct))}%` }}
          >
            {fmtAxisPrice(anchor)}
          </strong>
        </div>
        <div className="tick-heat-price-line" style={{ top: `${lastPct}%`, right: PRICE_AXIS_W }} />
      </div>

      <div className="tick-list">
        <div className="tick-head md-typescale-label-small" aria-hidden="true">
          <span>时间</span>
          <span className="num">价格</span>
          <span className="num">手数</span>
          <span className="tick-col-dir">方向</span>
        </div>
        <div className="tick-scroll" ref={scrollRef} role="log" aria-label={`${quote.symbol} 逐笔成交`}>
          {isBinanceCrypto ? (
            <div className="tick-no-prints md-typescale-body-small" role="status">
              无实时逐笔 — 实盘 crypto 走 Binance L2 微盘，本面板不消费 fixture 逐笔 · {binanceL2.status}
            </div>
          ) : prints.length === 0 ? (
            <div className="tick-no-prints md-typescale-body-small" role="status">
              等待逐笔数据…
            </div>
          ) : null}
          {prints.map((r) => {
            const buy = r.side === 'buy'
            const magnitude = classifyTradeMagnitude(r.size, TOKENS.tape.largeTradeThreshold)
            const w = `${Math.min(100, (r.size / maxSize) * 100)}%`
            const cls = [
              'tape-row',
              buy ? 'is-buy' : 'is-sell',
              magnitude > 0 ? `is-lg${magnitude}` : '',
            ]
              .filter(Boolean)
              .join(' ')
            return (
              <div key={r.id} className={cls} role="row">
                <span className="tape-size-bar" style={{ width: w }} aria-hidden="true" />
                <span className="tape-time num md-typescale-label-small">
                  {formatTapeTime(r.time, r.eventTime, false)}
                </span>
                <span className={`tape-price num ${buy ? 'value-up' : 'value-down'}`}>
                  {fmtPrice(r.price)}
                </span>
                <span className="tape-qty num">{fmtVolume(r.size)}</span>
                <span className="tape-dir" aria-label={buy ? '主动买' : '主动卖'}>
                  <md-icon aria-hidden="true">{buy ? 'arrow_upward' : 'arrow_downward'}</md-icon>
                </span>
              </div>
            )
          })}
        </div>
      </div>

      <div className="tick-vwap md-typescale-label-small" role="status" aria-label="VWAP 摘要">
        <span>VWAP <b className="num">{vwap !== null ? fmtPrice(vwap) : '—'}</b></span>
        <span>窗口量 <b className="num">{fmtVolume(totalVol)}</b></span>
        <span>
          <b className="value-up">买 {Math.round(buyPct)}%</b>
          <span className="tick-vwap-sep" aria-hidden="true">/</span>
          <b className="value-down">卖 {Math.round(sellPct)}%</b>
        </span>
        <span>行 {prints.length}</span>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// 主 loop 已统一接线注册。'TS' 别名与 TAPE_SPEC 的 'TS' 重名——tape 是更早建立的别名（golden 表
// 映射 'TS'→'tape'），故这里只保留 'TICKSTREAM'，避免命令表静默覆盖。
export const TICK_STREAM_SPEC: PanelSpec<'tickstream'> = {
  type: 'tickstream',
  component: TickStreamPanel,
  meta: {
    label: 'Tick Stream',
    icon: 'stream',
    w: 4,
    h: 16,
    minW: 3,
    minH: 10,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['TICKSTREAM'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
