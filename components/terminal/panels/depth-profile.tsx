'use client'

// 深度分布（Depth Profile）面板 —— Phase 2.3，clean-room 自写实现（不读闭源编译产物）。
// Canvas 2D 渲染累计 bid/ask 深度曲线：横轴价格、纵轴累计量；bid 曲线向盘口中心累计、
// ask 曲线向盘口中心累计（曲线在 best 价处达到该侧最大累计量）。悬停十字线显示该价格
// 两侧累计量；现价竖线 + 价格标签；DOM 图例。
//
// 数据源铁律（证据链诚实）：
// - 实盘 crypto（activeQuote.universe === 'crypto' 或 useBinanceL2 返回 binanceSymbol）
//   只走 useBinanceL2（20 档 bids/asks），绝不消费 kd-feed fixture lane；
//   Binance 连接中/失败/不支持时保持显式状态与空数据，不回退 fixture。
// - 演示品种（非 crypto）订阅 kd-feed 'liquidity' lane 的合成 OrderBook。
// - A 股实盘（live 轮询中的 .SS/.SZ/.BJ）本期不接真实五档深度——明确显示
//   "A股实盘深度未接入"，不把 fixture 深度伪装成实盘（文档化局限，见 plan §2.3）。
//
// 颜色铁律：全文件只从主题 CSS 变量读色（--term-up/--term-down/--md-sys-*），
// DOM 图例/标注只用 value-up/value-down 既有语义类；不硬编码任何 hex/rgb。

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { PanelShell } from '../panel-shell'
import { TerminalStatus } from '../terminal-status'
import { SettingsPopover, FieldSpecForm } from '../settings-drawer'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { useBinanceL2 } from '@/lib/use-binance-l2'
import { subscribeLane, type LiquidityFrame } from '@/lib/kd-feed'
import { isAShareSymbol } from '@/lib/dom-live-book'
import { isLivePolling } from '@/lib/live-source'
import {
  buildDepthProfile,
  cumulativeAtDepth,
  type DepthProfile,
  type DepthLevel,
  type DepthProfilePoint,
} from '@/lib/depth-profile'
import type { PanelSpec, FieldSpec } from '@/lib/panel-spec'

import '@/app/depth-profile.css'

// ─── 常量 ───────────────────────────────────────────────────────────────────

const CHART_PAD = { top: 12, right: 12, bottom: 24, left: 56 }
const DEFAULT_MAX_LEVELS = 20
const MAX_LEVELS_HARD_CAP = 100

// ─── 设置 schema（issue #8 契约，随 PanelInstance.config 持久化） ────────────

const DEPTH_PROFILE_SETTINGS: FieldSpec[] = [
  {
    key: 'maxLevels',
    label: '每侧档位数上限',
    kind: 'number',
    default: DEFAULT_MAX_LEVELS,
  },
  {
    key: 'logScale',
    label: '对数纵轴（累计量）',
    kind: 'boolean',
    default: false,
  },
]

function readConfig(config: Record<string, unknown> | undefined): { maxLevels: number; logScale: boolean } {
  const raw = config?.maxLevels
  const maxLevels =
    typeof raw === 'number' && Number.isFinite(raw)
      ? Math.max(1, Math.min(MAX_LEVELS_HARD_CAP, Math.floor(raw)))
      : DEFAULT_MAX_LEVELS
  const logScale = Boolean(config?.logScale)
  return { maxLevels, logScale }
}

// ─── 类型 ───────────────────────────────────────────────────────────────────

type Hover = { x: number; y: number; price: number; bid: number; ask: number }

type CanvasColors = {
  bid: string
  ask: string
  price: string
  text: string
  grid: string
  bg: string
}

function readCanvasColors(): CanvasColors {
  const s = getComputedStyle(document.documentElement)
  const get = (v: string) => s.getPropertyValue(v).trim()
  return {
    bid: get('--term-up'),
    ask: get('--term-down'),
    price: get('--md-sys-color-primary'),
    text: get('--md-sys-color-on-surface-variant'),
    grid: get('--md-sys-color-outline-variant'),
    bg: get('--md-sys-color-surface'),
  }
}

function fmtK(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(0) + 'K'
  return String(Math.round(n))
}

/** 画一侧曲线：面积填充 + 顶部曲线描边。points 已按 buildDepthProfile 语义排序。 */
function drawDepthSide(
  ctx: CanvasRenderingContext2D,
  points: DepthProfilePoint[],
  xFor: (price: number) => number,
  yFor: (cum: number) => number,
  color: string,
  bottom: number,
) {
  if (points.length === 0) return
  ctx.beginPath()
  ctx.moveTo(xFor(points[0].price), bottom)
  for (const pt of points) ctx.lineTo(xFor(pt.price), yFor(pt.cumulative))
  ctx.lineTo(xFor(points[points.length - 1].price), bottom)
  ctx.closePath()
  ctx.globalAlpha = 0.32
  ctx.fillStyle = color
  ctx.fill()
  ctx.globalAlpha = 1

  ctx.beginPath()
  ctx.moveTo(xFor(points[0].price), yFor(points[0].cumulative))
  for (const pt of points) ctx.lineTo(xFor(pt.price), yFor(pt.cumulative))
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.lineWidth = 1
}

// ─── 组件 ───────────────────────────────────────────────────────────────────

export function DepthProfilePanel({
  quote,
  onClose,
  config,
  onConfigChange,
}: {
  quote: Quote
  onClose?: () => void
  /** 面板实例设置（issue #8）：maxLevels / logScale，随工作区持久化 */
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  const cfg = readConfig(config)
  const binanceL2 = useBinanceL2(quote.symbol, 20)
  // crypto quote 即使 Binance 连接中/失败/不支持也是真实来源面：保持空数据而非 fixture 泄漏。
  const isBinanceCrypto = quote.universe === 'crypto' || binanceL2.binanceSymbol !== null
  const cryptoL2Live = isBinanceCrypto && binanceL2.status === 'LIVE' && binanceL2.live
  const cryptoStatusLabel =
    binanceL2.status === 'EMPTY' && binanceL2.reason === 'connecting' ? 'CONNECTING' : binanceL2.status
  const ashareLive = isAShareSymbol(quote.symbol) && isLivePolling()

  const [fixtureBook, setFixtureBook] = useState<{ bids: DepthLevel[]; asks: DepthLevel[]; mid: number } | null>(null)
  const [hover, setHover] = useState<Hover | null>(null)

  // 演示品种订阅 kd-feed 'liquidity' lane；实盘 crypto 与 A 股实盘态不订阅 fixture。
  useEffect(() => {
    if (isBinanceCrypto || ashareLive) return
    const unsub = subscribeLane(quote.symbol, 'liquidity', (frame) => {
      const f = frame as LiquidityFrame
      setFixtureBook({ bids: f.book.bids, asks: f.book.asks, mid: f.mid })
    })
    return unsub
  }, [isBinanceCrypto, ashareLive, quote.symbol])

  // 有效盘口：crypto → Binance L2（仅 LIVE）；fixture → liquidity lane；A 股实盘 → 显式 null。
  const liveBook = useMemo(() => {
    if (isBinanceCrypto) {
      if (!cryptoL2Live) return null
      return { bids: binanceL2.bids as DepthLevel[], asks: binanceL2.asks as DepthLevel[], mid: quote.price }
    }
    return fixtureBook
  }, [isBinanceCrypto, cryptoL2Live, binanceL2.bids, binanceL2.asks, quote.price, fixtureBook])

  const profile = useMemo<DepthProfile | null>(
    () => (liveBook ? buildDepthProfile(liveBook.bids, liveBook.asks, cfg.maxLevels) : null),
    [liveBook, cfg.maxLevels],
  )
  const markPrice = liveBook?.mid ?? profile?.mid ?? quote.price

  const emptyMessage = useMemo(() => {
    if (isBinanceCrypto) {
      if (!cryptoL2Live) return `NO REAL DATA — ${cryptoStatusLabel}`
      if (!profile || profile.bids.length + profile.asks.length === 0) return 'NO DEPTH'
      return null
    }
    if (ashareLive) return 'A股实盘深度未接入（本期仅 crypto + fixture）'
    if (!profile || profile.bids.length + profile.asks.length === 0) return 'WAITING FOR FEED'
    return null
  }, [isBinanceCrypto, cryptoL2Live, cryptoStatusLabel, ashareLive, profile])

  // ─── canvas 尺寸 / 渲染 ───────────────────────────────────────────────────
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 })

  const profileRef = useRef<DepthProfile | null>(null)
  const markPriceRef = useRef(markPrice)
  const cfgRef = useRef(cfg)
  const hoverRef = useRef<Hover | null>(null)
  const emptyRef = useRef<string | null>(null)
  useEffect(() => {
    profileRef.current = profile
  }, [profile])
  useEffect(() => {
    markPriceRef.current = markPrice
  }, [markPrice])
  useEffect(() => {
    cfgRef.current = cfg
  }, [cfg])
  useEffect(() => {
    emptyRef.current = emptyMessage
  }, [emptyMessage])
  useEffect(() => {
    hoverRef.current = hover
  }, [hover])

  const render = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const { w, h, dpr } = sizeRef.current
    if (w === 0 || h === 0) return

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.lineWidth = 1
    const colors = readCanvasColors()

    ctx.fillStyle = colors.bg
    ctx.fillRect(0, 0, w, h)

    const prof = profileRef.current
    const hover = hoverRef.current
    if (!prof || prof.bids.length + prof.asks.length === 0 || prof.maxCumulative <= 0) {
      ctx.fillStyle = colors.text
      ctx.font = '12px ui-sans-serif, system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(emptyRef.current ?? 'NO DATA', w / 2, h / 2)
      return
    }

    const PAD = CHART_PAD
    const chartW = Math.max(10, w - PAD.left - PAD.right)
    const chartH = Math.max(10, h - PAD.top - PAD.bottom)
    const bottom = PAD.top + chartH

    const allPrices = [...prof.bids.map((p) => p.price), ...prof.asks.map((p) => p.price)]
    const minPrice = Math.min(...allPrices)
    const maxPrice = Math.max(...allPrices)
    const priceSpan = maxPrice - minPrice
    const xFor = (price: number) =>
      priceSpan > 0 ? PAD.left + ((price - minPrice) / priceSpan) * chartW : PAD.left + chartW / 2

    const maxCum = prof.maxCumulative
    const log = cfgRef.current.logScale
    const yFor = (cum: number) => {
      const denom = log ? Math.log10(1 + maxCum) : maxCum
      const ratio = log ? Math.log10(1 + Math.max(0, cum)) / denom : cum / denom
      return PAD.top + chartH * (1 - ratio)
    }

    // 水平网格 + 纵轴累计量标签
    ctx.font = '10px ui-sans-serif, system-ui, sans-serif'
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    const GRID_LINES = 5
    for (let i = 0; i <= GRID_LINES; i++) {
      const cum = (maxCum * i) / GRID_LINES
      const y = yFor(cum)
      ctx.globalAlpha = 0.5
      ctx.strokeStyle = colors.grid
      ctx.beginPath()
      ctx.moveTo(PAD.left, y)
      ctx.lineTo(PAD.left + chartW, y)
      ctx.stroke()
      ctx.globalAlpha = 1
      ctx.fillStyle = colors.text
      ctx.fillText(fmtK(cum), PAD.left - 4, y)
    }

    // 垂直网格 + 横轴价格标签
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    const PRICE_TICKS = 4
    for (let i = 0; i <= PRICE_TICKS; i++) {
      const price = minPrice + (priceSpan * i) / PRICE_TICKS
      const x = xFor(price)
      ctx.globalAlpha = 0.5
      ctx.strokeStyle = colors.grid
      ctx.beginPath()
      ctx.moveTo(x, PAD.top)
      ctx.lineTo(x, bottom)
      ctx.stroke()
      ctx.globalAlpha = 1
      ctx.fillStyle = colors.text
      ctx.fillText(fmtPrice(price), x, bottom + 4)
    }

    // 两侧深度曲线
    drawDepthSide(ctx, prof.bids, xFor, yFor, colors.bid, bottom)
    drawDepthSide(ctx, prof.asks, xFor, yFor, colors.ask, bottom)

    // best 买/卖虚线（价差边缘）
    if (prof.bestBid != null) {
      const x = xFor(prof.bestBid)
      ctx.strokeStyle = colors.bid
      ctx.globalAlpha = 0.55
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(x, PAD.top)
      ctx.lineTo(x, bottom)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
    }
    if (prof.bestAsk != null) {
      const x = xFor(prof.bestAsk)
      ctx.strokeStyle = colors.ask
      ctx.globalAlpha = 0.55
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(x, PAD.top)
      ctx.lineTo(x, bottom)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
    }

    // 现价竖线 + 价格标注
    const markX = xFor(markPriceRef.current)
    ctx.strokeStyle = colors.price
    ctx.lineWidth = 1.5
    ctx.globalAlpha = 0.9
    ctx.beginPath()
    ctx.moveTo(markX, PAD.top)
    ctx.lineTo(markX, bottom)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.lineWidth = 1
    const label = fmtPrice(markPriceRef.current)
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif'
    const tagW = ctx.measureText(label).width + 10
    const tagX = Math.max(PAD.left, Math.min(PAD.left + chartW - tagW, markX - tagW / 2))
    ctx.fillStyle = colors.price
    ctx.fillRect(tagX, PAD.top - 2, tagW, 16)
    ctx.fillStyle = colors.bg
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, tagX + tagW / 2, PAD.top + 6)

    // 十字线
    if (hover) {
      ctx.strokeStyle = colors.text
      ctx.globalAlpha = 0.6
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(hover.x, PAD.top)
      ctx.lineTo(hover.x, bottom)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(PAD.left, hover.y)
      ctx.lineTo(PAD.left + chartW, hover.y)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
      ctx.lineWidth = 1
    }
  }, [])

  const renderRef = useRef(render)
  useEffect(() => {
    renderRef.current = render
  }, [render])

  // 尺寸同步（DPR-aware）+ 触发重绘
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
      setViewSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
      renderRef.current()
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  // 数据/悬停变化时重绘
  useEffect(() => {
    render()
  }, [render, profile, markPrice, hover])

  // ─── 悬停十字线（DOM 工具提示 + canvas 线） ──────────────────────────────
  const handleMouseMove = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const wrap = wrapRef.current
    const prof = profileRef.current
    if (!wrap || !prof || prof.bids.length + prof.asks.length === 0) {
      setHover(null)
      return
    }
    const rect = wrap.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const PAD = CHART_PAD
    const chartW = Math.max(10, rect.width - PAD.left - PAD.right)
    const chartH = Math.max(10, rect.height - PAD.top - PAD.bottom)
    if (x < PAD.left || x > PAD.left + chartW || y < PAD.top || y > PAD.top + chartH) {
      setHover(null)
      return
    }
    const allPrices = [...prof.bids.map((p) => p.price), ...prof.asks.map((p) => p.price)]
    const minPrice = Math.min(...allPrices)
    const maxPrice = Math.max(...allPrices)
    const priceSpan = maxPrice - minPrice
    const price = priceSpan > 0 ? minPrice + ((x - PAD.left) / chartW) * priceSpan : minPrice
    const { bid, ask } = cumulativeAtDepth(prof, price)
    setHover({ x, y, price, bid, ask })
  }, [])

  // ─── 设置抽屉 ─────────────────────────────────────────────────────────────
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const tooltipLeft = hover ? Math.min(Math.max(4, hover.x + 10), Math.max(4, viewSize.w - 170)) : 0
  const tooltipTop = hover ? Math.min(Math.max(4, hover.y + 10), Math.max(4, viewSize.h - 54)) : 0

  return (
    <PanelShell
      icon="show_chart"
      title="深度分布"
      hint={quote.symbol}
      headerExtra={
        <>
          {isBinanceCrypto ? (
            <TerminalStatus
              status={cryptoStatusLabel}
              label={`BINANCE USDS-M · ${cryptoStatusLabel}`}
              detail={binanceL2.reason}
              className="dp-source-badge"
              title={binanceL2.error ?? binanceL2.reason}
            />
          ) : ashareLive ? (
            <TerminalStatus
              status="UNSUPPORTED"
              label="A股实盘深度未接入"
              detail="本期仅 crypto + fixture 两态"
              className="dp-source-badge"
            />
          ) : (
            <TerminalStatus status="FIXTURE" label="FIXTURE PLAYBACK" className="dp-source-badge" />
          )}
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="深度分布设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover anchorRef={settingsBtnRef} onRequestClose={() => setSettingsOpen(false)}>
              <div className="settings-drawer-title md-typescale-label-large">深度分布设置</div>
              <FieldSpecForm
                schema={DEPTH_PROFILE_SETTINGS}
                values={{ maxLevels: cfg.maxLevels, logScale: cfg.logScale }}
                onChange={(next) => onConfigChange?.(next)}
              />
            </SettingsPopover>
          )}
        </>
      }
      onClose={onClose}
      bodyClassName="dp-body"
    >
      <div className="dp-wrap" ref={wrapRef} onMouseMove={handleMouseMove} onMouseLeave={() => setHover(null)}>
        <canvas ref={canvasRef} className="dp-canvas" aria-label="深度分布累计曲线图" />
        {hover && profile && (
          <div className="dp-tooltip no-drag" style={{ left: tooltipLeft, top: tooltipTop }}>
            <b>{fmtPrice(hover.price)}</b>
            <div className="dp-tooltip-row">
              <span className="value-up">买 {fmtK(hover.bid)}</span>
              <span className="value-down">卖 {fmtK(hover.ask)}</span>
            </div>
          </div>
        )}
      </div>
      <div className="dp-legend" aria-label="深度分布图例">
        <span className="dp-legend-bid value-up">
          <i className="dp-swatch dp-swatch-bid" aria-hidden="true" />
          买 {profile ? fmtK(profile.totalBid) : '—'}
        </span>
        <span className="dp-legend-ask value-down">
          <i className="dp-swatch dp-swatch-ask" aria-hidden="true" />
          卖 {profile ? fmtK(profile.totalAsk) : '—'}
        </span>
        <span>价差 {profile?.spread != null ? fmtPrice(profile.spread) : '—'}</span>
        {profile && (
          <span>
            档 {profile.bids.length}买/{profile.asks.length}卖
          </span>
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// 接线由主 loop 统一完成（本任务不编辑 panel-registry.tsx）。
export const DEPTH_PROFILE_SPEC: PanelSpec<'depthprofile'> = {
  type: 'depthprofile',
  component: DepthProfilePanel,
  meta: {
    label: '深度分布',
    icon: 'show_chart',
    w: 5,
    h: 14,
    minW: 3,
    minH: 8,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['DEPTHPROFILE', 'DP'],
  quoteBound: true,
  multiInstance: true,
  settings: DEPTH_PROFILE_SETTINGS,
}
