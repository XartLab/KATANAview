// render/large-trades.ts —— Large Trades 大单气泡（CERE-346）。
// 视觉依据 PRD large-trades.md（= TapeDelta Indicators → Large Trades）：Flat / 3D 两种风格、过滤窗口内
// 对数半径 6..22px × bubbleScale、气泡内 USD 缩写标签、Min·Max notional 过滤（自动 = 可见成交 80/100 分位）、
// Whale 变体（前 5% notional，alpha 0.95）；ATAS Big Trades 补的三样：marker 形状（圆/方/三角）、
// notional 与手数双阈值、只画可见 bars。
//
// 分两层：layoutLargeTrades 是纯函数（prints → 可见候选 → 窗口 → 半径/标签/whale → 每 bar 上限），
// drawLargeTrades 只消费布局结果落笔。Flat 不调用 createRadialGradient，3D 每个气泡两次
// （主体渐变 + 高光）——engine.render / golden 测试的记录型替身据此区分两种风格。

import type { DrawBackend } from '../draw-backend'
import { fmtNotional, withAlpha } from '../paint'
import type { LargeTradeShape, LargeTradeStyle } from '../options'
import type { BigPrint, EngineTheme } from '../types'
import type { MainView } from './layers'

/** 半径区间（PRD §1：最小可见单 6px、最大 22px），bubbleScale=1 时的像素值 */
export const BUBBLE_RADIUS_MIN = 6
export const BUBBLE_RADIUS_MAX = 22
/** 半径 ≥ 此值才在气泡内写标签（PRD §3） */
export const BUBBLE_LABEL_MIN_RADIUS = 12
/** 自动窗口：下限 = 可见成交 notional 的 80 分位，上限 = 100 分位（最大值） */
export const AUTO_MIN_PERCENTILE = 0.8
/** 自动 whale 阈值：可见成交 notional 前 5%（95 分位） */
export const AUTO_WHALE_PERCENTILE = 0.95
/** Whale 变体 alpha（PRD §1：同色相但更实） */
export const WHALE_ALPHA = 0.95
/** Flat 主体 alpha（哑光实心盘）；3D 主体渐变中心 alpha */
export const FLAT_ALPHA = 0.55
export const BODY_ALPHA_3D = 0.8
/** 买 = 青蓝（暗色主题偏冷）/ 卖 = 红（与 FOOTPRINT_PALETTES.default.sell 同值）；宿主可经 opts.colors 覆盖 */
export const LARGE_TRADE_COLORS = { buy: '#22B4D9', sell: '#F23645' } as const
/** 正方形半边长 / 圆半径：与圆等面积（√π / 2） */
const SQUARE_HALF_SIDE = Math.sqrt(Math.PI) / 2
/** 三角形半底宽 / 圆半径（内接等边三角形 √3 / 2） */
const TRIANGLE_HALF_BASE = Math.sqrt(3) / 2

export type LargeTradesOpts = {
  style: LargeTradeStyle
  shape: LargeTradeShape
  /** 半径倍率（1 = 100%）；≤ 0 视为 1 */
  bubbleScale: number
  /** notional 过滤窗口；0 = 自动（见 AUTO_MIN_PERCENTILE） */
  minNotional: number
  maxNotional: number
  /** 手数阈值（ATAS 双阈值之二）：size < minLots 的成交不画 */
  minLots: number
  showLabels: boolean
  /** whale 阈值（notional）；0 = 自动（见 AUTO_WHALE_PERCENTILE） */
  whaleThreshold: number
  /** 每根 bar 最多画的气泡数（按 notional 取最大者） */
  bubblesPerBar: number
  /** 买/卖色，缺省 LARGE_TRADE_COLORS */
  colors?: { buy: string; sell: string }
}

/** 布局结果：一颗待画的气泡（像素坐标 + 半径 + 变体） */
export type LargeTradeBubble = {
  x: number
  y: number
  r: number
  side: 'buy' | 'sell'
  notional: number
  whale: boolean
  /** showLabels 且半径够大时的 fmtNotional 文本，否则 null */
  label: string | null
  /** 所在可见 bar 下标 */
  barIdx: number
}

/** 解析后的过滤窗口 + whale 阈值 */
export type LargeTradesWindow = { min: number; max: number; whale: number }

/** 布局只需要主图视图的这几个字段（MainView 可直接传入） */
export type LargeTradesView = Pick<MainView, 'vis' | 'plotH' | 'barW' | 'xAt' | 'y'>

/** 线性插值分位数（q ∈ [0, 1]，输入须升序）；空数组返回 0 */
export function percentile(sortedAsc: readonly number[], q: number): number {
  const n = sortedAsc.length
  if (!n) return 0
  const pos = Math.min(1, Math.max(0, q)) * (n - 1)
  const i = Math.floor(pos)
  const f = pos - i
  return i + 1 < n ? sortedAsc[i] + (sortedAsc[i + 1] - sortedAsc[i]) * f : sortedAsc[i]
}

/**
 * 过滤窗口：显式值（> 0）原样使用；自动下限 = 80 分位（若上限显式则只统计 ≤ 上限的成交），
 * 自动上限 = 最大值；whale 阈值显式或 95 分位。min > max 的窗口视为空（调用方不画）。
 */
export function resolveWindow(
  notionalsAsc: readonly number[],
  opts: Pick<LargeTradesOpts, 'minNotional' | 'maxNotional' | 'whaleThreshold'>,
): LargeTradesWindow {
  const max = opts.maxNotional > 0 ? opts.maxNotional : notionalsAsc.length ? notionalsAsc[notionalsAsc.length - 1] : 0
  let min: number
  if (opts.minNotional > 0) {
    min = opts.minNotional
  } else {
    const pool = opts.maxNotional > 0 ? notionalsAsc.filter((n) => n <= max) : notionalsAsc
    min = percentile(pool, AUTO_MIN_PERCENTILE)
  }
  const whale = opts.whaleThreshold > 0 ? opts.whaleThreshold : percentile(notionalsAsc, AUTO_WHALE_PERCENTILE)
  return { min, max, whale }
}

/** 半径 = (6 + 16 × 对数归一) × scale；归一在 [win.min, win.max] 上取 log 插值并钳到 [0, 1]，退化窗口（max ≤ min）记 1 */
export function bubbleRadius(notional: number, win: Pick<LargeTradesWindow, 'min' | 'max'>, scale: number): number {
  const lo = Math.log(Math.max(win.min, 1e-9))
  const hi = Math.log(Math.max(win.max, 1e-9))
  const norm = hi > lo ? Math.min(1, Math.max(0, (Math.log(Math.max(notional, 1e-9)) - lo) / (hi - lo))) : 1
  const k = scale > 0 ? scale : 1
  return (BUBBLE_RADIUS_MIN + (BUBBLE_RADIUS_MAX - BUBBLE_RADIUS_MIN) * norm) * k
}

/**
 * 纯布局：只看可见 bar 上的 prints，过手数阈值与 notional 窗口，按 bar 取 notional 最大的 bubblesPerBar 笔，
 * 每笔给出像素位置（bar x 中心 / 成交价 y）、对数半径、whale 标记与标签。y 落在主图外的不画。
 */
export function layoutLargeTrades(v: LargeTradesView, prints: readonly BigPrint[], opts: LargeTradesOpts): LargeTradeBubble[] {
  const { vis, xAt, y, barW, plotH } = v
  if (!prints.length || !vis.length) return []
  const visIdx = new Map<number, number>()
  for (let i = 0; i < vis.length; i++) visIdx.set(vis[i].time, i)

  // 1) 候选：可见 bar 上、size ≥ minLots、notional 有效
  const cands: Array<{ p: BigPrint; i: number; n: number }> = []
  for (const p of prints) {
    const i = visIdx.get(p.barTime)
    if (i === undefined) continue
    if (p.size < opts.minLots) continue
    const n = p.size * p.price
    if (!(n > 0) || !Number.isFinite(n)) continue
    cands.push({ p, i, n })
  }
  if (!cands.length) return []

  // 2) 窗口（自动分位数按可见候选统计）
  const asc = cands.map((c) => c.n).sort((a, b) => a - b)
  const win = resolveWindow(asc, opts)
  if (!(win.max >= win.min)) return []

  // 3) 窗口过滤 + 按 bar 分组
  const byBar = new Map<number, Array<{ p: BigPrint; i: number; n: number }>>()
  for (const c of cands) {
    if (c.n < win.min || c.n > win.max) continue
    const arr = byBar.get(c.i)
    if (arr) arr.push(c)
    else byBar.set(c.i, [c])
  }

  // 4) 每 bar 上限（notional 降序，大的先画、小的叠在上面），半径/标签/whale
  const cap = Math.max(0, Math.floor(opts.bubblesPerBar))
  const out: LargeTradeBubble[] = []
  for (const [i, group] of byBar) {
    group.sort((a, b) => b.n - a.n)
    const cx = xAt(i) + barW / 2
    for (const c of group.slice(0, cap)) {
      const cy = y(c.p.price)
      if (!Number.isFinite(cy) || cy < 0 || cy > plotH) continue
      const r = bubbleRadius(c.n, win, opts.bubbleScale)
      out.push({
        x: cx,
        y: cy,
        r,
        side: c.p.side,
        notional: c.n,
        whale: c.n >= win.whale,
        label: opts.showLabels && r >= BUBBLE_LABEL_MIN_RADIUS ? fmtNotional(c.n) : null,
        barIdx: i,
      })
    }
  }
  return out
}

/** 按 shape 走一条闭合路径（circle = arc；square/triangle = moveTo/lineTo/closePath；triangle 买朝上、卖朝下） */
function tracePath(ctx: DrawBackend, b: LargeTradeBubble, shape: LargeTradeShape) {
  ctx.beginPath()
  if (shape === 'square') {
    const s = b.r * SQUARE_HALF_SIDE
    ctx.moveTo(b.x - s, b.y - s)
    ctx.lineTo(b.x + s, b.y - s)
    ctx.lineTo(b.x + s, b.y + s)
    ctx.lineTo(b.x - s, b.y + s)
    ctx.closePath()
  } else if (shape === 'triangle') {
    const dir = b.side === 'buy' ? -1 : 1
    const apexY = b.y + dir * b.r
    const baseY = b.y - dir * b.r * 0.5
    const hw = b.r * TRIANGLE_HALF_BASE
    ctx.moveTo(b.x, apexY)
    ctx.lineTo(b.x + hw, baseY)
    ctx.lineTo(b.x - hw, baseY)
    ctx.closePath()
  } else {
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2)
  }
}

/**
 * 落笔：Flat = 实心哑光盘 + 细描边；3D = 径向渐变主体 + 柔光粗描边 + 左上白色高光（两次 createRadialGradient）。
 * 标签白色粗体等宽、居中；结束时把 lineWidth 复位为 1（后续 VWAP/现价线不设线宽）。返回本帧画出的气泡。
 */
export function drawLargeTrades(
  ctx: DrawBackend,
  v: LargeTradesView & { t: Pick<EngineTheme, 'fpText'> },
  prints: readonly BigPrint[],
  opts: LargeTradesOpts,
): LargeTradeBubble[] {
  const bubbles = layoutLargeTrades(v, prints, opts)
  if (!bubbles.length) return bubbles
  const colors = opts.colors ?? LARGE_TRADE_COLORS
  const threeD = opts.style === '3d'
  for (const b of bubbles) {
    const color = b.side === 'buy' ? colors.buy : colors.sell
    const alpha = b.whale ? WHALE_ALPHA : threeD ? BODY_ALPHA_3D : FLAT_ALPHA
    tracePath(ctx, b, opts.shape)
    if (threeD) {
      const body = ctx.createRadialGradient(b.x - b.r * 0.3, b.y - b.r * 0.3, b.r * 0.1, b.x, b.y, b.r)
      body.addColorStop(0, withAlpha(color, Math.min(1, alpha + 0.1)))
      body.addColorStop(1, withAlpha(color, alpha * 0.55))
      ctx.fillStyle = body
      ctx.fill()
      ctx.strokeStyle = withAlpha(color, 0.35)
      ctx.lineWidth = 2
      ctx.stroke()
      const hx = b.x - b.r * 0.35
      const hy = b.y - b.r * 0.35
      const hr = Math.max(1, b.r * 0.45)
      const glint = ctx.createRadialGradient(hx, hy, 0, hx, hy, hr)
      glint.addColorStop(0, 'rgba(255, 255, 255, 0.55)')
      glint.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.beginPath()
      ctx.arc(hx, hy, hr, 0, Math.PI * 2)
      ctx.fillStyle = glint
      ctx.fill()
    } else {
      ctx.fillStyle = withAlpha(color, alpha)
      ctx.fill()
      ctx.strokeStyle = withAlpha(color, 0.85)
      ctx.lineWidth = 1
      ctx.stroke()
    }
    if (b.label) {
      const px = Math.max(8, Math.min(11, Math.round(b.r * 0.62)))
      ctx.font = `bold ${px}px ui-monospace, monospace`
      ctx.fillStyle = v.t.fpText
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(b.label, b.x, b.y)
    }
  }
  ctx.lineWidth = 1
  return bubbles
}
