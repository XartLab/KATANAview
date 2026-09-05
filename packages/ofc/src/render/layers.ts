// render/layers.ts —— 主图上 footprint 之外的独立图层（CERE-327 从 engine.draw() 搬出）：
// VRPOC 侧栏、影线/蜡烛、大单气泡、VWAP/现价线、价格轴、时间轴。每个函数只依赖传入的 view，不读引擎私有状态。

import { fmt, label, line, line2, pricePill, withAlpha } from '../paint'
import { niceSteps } from '../scale'
import type { BigPrint, EngineTheme, FootprintBar } from '../types'
import { VRVP_POC_GOLD, type VolumeProfile } from '../volume-profile'

/** 主图像素视图（draw() 每帧算一次，各图层共享） */
export type MainView = {
  t: EngineTheme
  vis: FootprintBar[]
  lo: number
  hi: number
  plotW: number
  plotH: number
  barW: number
  tick: number
  rawCellH: number
  y: (price: number) => number
  xAt: (i: number) => number
}

export type VrvpDrawOpts = {
  /** 量柱横向最大长度（px），叠在绘图区右缘 */
  width: number
  /** POC 行之外再画一条跨图虚线 */
  showPocLine: boolean
  /** HVN / LVN 行左缘 ▲▼ 标记 */
  showNodes: boolean
}

/** 三档饱和的 fill alpha：普通 / 高量 / POC 邻近 */
export const VRVP_TIER_ALPHA: readonly [number, number, number] = [0.16, 0.3, 0.46]
/** 价值区底带 / VAH·VAL 沿线 alpha */
const VRVP_VA_BAND_ALPHA = 0.05
const VRVP_VA_EDGE_ALPHA = 0.4

/**
 * VRVP 量分布侧栏（CERE-347）——画在足迹格之下：
 * 行条按 profile type 着色（volume 灰 / delta 按符号 / bidAsk 买右卖左分色 / trades accent），三档饱和，
 * POC 行金带（VRVP_POC_GOLD）+ 可选跨图虚线，价值区底带 + VAH/VAL 沿线，HVN ▲ / LVN ▼ 在 profile 左缘。
 */
export function drawVolumeProfileSidebar(ctx: CanvasRenderingContext2D, v: MainView, vp: VolumeProfile, o: VrvpDrawOpts) {
  const { t, plotW, plotH, y } = v
  const { bins, pocPrice, maxVol, binSize } = vp
  if (!bins.length || !(maxVol > 0)) return
  const paneW = o.width
  const left = plotW - paneW
  let binPxH = v.rawCellH
  if (binSize > 0) {
    const y0 = y(bins[0].price)
    const y1 = y(bins[0].price + binSize)
    if (Number.isFinite(y0) && Number.isFinite(y1)) binPxH = Math.max(1, Math.abs(y1 - y0))
  }
  const rowH = Math.max(1, binPxH - 1)

  // 价值区底带 + 上下沿
  const yVah = y(vp.vah)
  const yVal = y(vp.val)
  if (Number.isFinite(yVah) && Number.isFinite(yVal)) {
    const top = Math.max(0, Math.min(yVah, yVal))
    const bot = Math.min(plotH, Math.max(yVah, yVal))
    if (bot > top) {
      ctx.fillStyle = withAlpha(t.text, VRVP_VA_BAND_ALPHA)
      ctx.fillRect(left, top, paneW, bot - top)
    }
    ctx.strokeStyle = withAlpha(t.text, VRVP_VA_EDGE_ALPHA)
    ctx.lineWidth = 1
    ctx.setLineDash([])
    if (yVah >= 0 && yVah <= plotH) line(ctx, left, Math.round(yVah) + 0.5, plotW, Math.round(yVah) + 0.5)
    if (yVal >= 0 && yVal <= plotH) line(ctx, left, Math.round(yVal) + 0.5, plotW, Math.round(yVal) + 0.5)
  }

  const nodes: Array<{ cy: number; hvn: boolean }> = []
  for (const bin of bins) {
    const cy = y(bin.price)
    if (!Number.isFinite(cy) || cy < -binPxH || cy > plotH + binPxH) continue
    const bw = Math.round((bin.value / maxVol) * paneW)
    if (bw < 1) continue
    const top = cy - binPxH / 2
    if (bin.isPoc) {
      ctx.fillStyle = withAlpha(VRVP_POC_GOLD, 0.55)
      ctx.fillRect(plotW - bw, top, bw, rowH)
    } else if (vp.type === 'bidAsk') {
      // 买右卖左：ask（主动买）贴轴，bid（主动卖）在外侧
      const alpha = VRVP_TIER_ALPHA[bin.tier]
      const buyW = bin.volume > 0 ? Math.round((bin.ask / bin.volume) * bw) : 0
      const sellW = bw - buyW
      if (sellW > 0) {
        ctx.fillStyle = withAlpha(t.down, alpha)
        ctx.fillRect(plotW - bw, top, sellW, rowH)
      }
      if (buyW > 0) {
        ctx.fillStyle = withAlpha(t.up, alpha)
        ctx.fillRect(plotW - buyW, top, buyW, rowH)
      }
    } else {
      const color = vp.type === 'delta' ? (bin.delta > 0 ? t.up : bin.delta < 0 ? t.down : t.fpNeutral) : vp.type === 'trades' ? t.accent : t.text
      ctx.fillStyle = withAlpha(color, VRVP_TIER_ALPHA[bin.tier])
      ctx.fillRect(plotW - bw, top, bw, rowH)
    }
    if (o.showNodes && (bin.hvn || bin.lvn)) nodes.push({ cy, hvn: bin.hvn })
  }

  // HVN ▲ / LVN ▼：profile 左缘外侧 6px
  if (nodes.length) {
    const r = Math.max(2, Math.min(4, binPxH / 2))
    const cx = left - 6
    for (const n of nodes) {
      ctx.fillStyle = n.hvn ? withAlpha(t.sigHvn, 0.9) : withAlpha(t.text, 0.55)
      ctx.beginPath()
      if (n.hvn) {
        ctx.moveTo(cx, n.cy - r)
        ctx.lineTo(cx - r, n.cy + r)
        ctx.lineTo(cx + r, n.cy + r)
      } else {
        ctx.moveTo(cx, n.cy + r)
        ctx.lineTo(cx - r, n.cy - r)
        ctx.lineTo(cx + r, n.cy - r)
      }
      ctx.closePath()
      ctx.fill()
    }
  }

  const pocY = y(pocPrice)
  if (o.showPocLine && Number.isFinite(pocY)) {
    ctx.strokeStyle = withAlpha(VRVP_POC_GOLD, 0.45)
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    line(ctx, 0, pocY, plotW, pocY)
    ctx.setLineDash([])
  }
}

/** 影线（贯穿 high..low，画在 chip 之下）；candles LOD 时再画细实体框 */
export function drawWicks(ctx: CanvasRenderingContext2D, v: MainView, candlesOnly: boolean) {
  const { t, vis, y, xAt, barW } = v
  for (let i = 0; i < vis.length; i++) {
    const b = vis[i]
    const cx = Math.round(xAt(i) + barW / 2) + 0.5
    const col = b.close >= b.open ? t.up : t.down
    ctx.strokeStyle = withAlpha(col, 0.9)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(cx, y(b.high))
    ctx.lineTo(cx, y(b.low))
    ctx.stroke()
    if (candlesOnly) {
      const bw = Math.max(2, Math.round(barW * 0.6))
      const top = y(Math.max(b.open, b.close))
      const bot = y(Math.min(b.open, b.close))
      ctx.strokeRect(cx - bw / 2, Math.round(top) + 0.5, bw, Math.max(1, Math.round(bot - top)))
    }
  }
}

/** 大单气泡——每根 bar 只画最大的 bubblesPerBar 笔；淡填充 + 细描边 */
export function drawBubbles(ctx: CanvasRenderingContext2D, v: MainView, prints: readonly BigPrint[], bubblesPerBar: number, bubbleMinSize: number) {
  const { t, vis, y, xAt, barW } = v
  const visTimes = new Map(vis.map((b, i) => [b.time, i]))
  const printsByBar = new Map<number, BigPrint[]>()
  for (const p of prints) {
    if (!visTimes.has(p.barTime)) continue
    const arr = printsByBar.get(p.barTime)
    if (arr) arr.push(p)
    else printsByBar.set(p.barTime, [p])
  }
  for (const [barTime, group] of printsByBar) {
    const i = visTimes.get(barTime)!
    const top = group.sort((a, b) => b.size - a.size).slice(0, bubblesPerBar)
    for (const p of top) {
      const r = Math.min(12, 3 + Math.sqrt(Math.max(0, p.size - bubbleMinSize)) * 0.4)
      ctx.beginPath()
      ctx.arc(xAt(i) + barW / 2, y(p.price), r, 0, Math.PI * 2)
      ctx.fillStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.16)
      ctx.fill()
      ctx.strokeStyle = withAlpha(p.side === 'buy' ? t.up : t.down, 0.6)
      ctx.lineWidth = 1
      ctx.stroke()
    }
  }
}

/** VWAP 虚线 + 现价虚线 + 价格 pill */
export function drawVwapAndLast(ctx: CanvasRenderingContext2D, v: MainView, vwap: number, last: number) {
  const { t, lo, hi, plotW, y, tick } = v
  if (vwap > lo && vwap < hi) {
    ctx.strokeStyle = withAlpha(t.text, 0.7)
    ctx.setLineDash([2, 3])
    line(ctx, 0, y(vwap), plotW, y(vwap))
    ctx.setLineDash([])
    label(ctx, 'VWAP', plotW - 40, y(vwap) - 6, t.text)
  }
  if (last > lo && last < hi) {
    const yl = y(last)
    ctx.strokeStyle = t.accent
    ctx.setLineDash([4, 3])
    line(ctx, 0, yl, plotW, yl)
    ctx.setLineDash([])
    pricePill(ctx, plotW, yl, fmt(last, tick), t.accent, t.bg)
  }
}

/** 右侧价格轴列（贯穿主图 + 子面板）+ 主图价格刻度/网格 */
export function drawPriceAxis(ctx: CanvasRenderingContext2D, v: MainView, axisW: number, h: number, axisTop: number) {
  const { t, lo, hi, plotW, plotH, y, tick } = v
  ctx.fillStyle = t.bg
  ctx.fillRect(plotW, 0, axisW, h)
  ctx.strokeStyle = t.grid
  line(ctx, plotW + 0.5, 0, plotW + 0.5, axisTop)
  ctx.fillStyle = t.text
  ctx.font = '10px ui-monospace, monospace'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const steps = niceSteps(lo, hi, Math.max(3, Math.floor(plotH / 46)))
  for (const p of steps) {
    const yy = y(p)
    if (yy < 0 || yy > plotH) continue
    line2(ctx, 0, yy, plotW, yy, withAlpha(t.grid, 0.35))
    ctx.fillStyle = t.text
    ctx.fillText(fmt(p, tick), plotW + 6, yy)
  }
}

/** 底部时间轴 */
export function drawTimeAxis(ctx: CanvasRenderingContext2D, v: MainView, w: number, axisTop: number, axisH: number) {
  const { t, vis, xAt, barW } = v
  ctx.fillStyle = t.bg
  ctx.fillRect(0, axisTop, w, axisH)
  ctx.strokeStyle = t.grid
  line(ctx, 0, axisTop + 0.5, w, axisTop + 0.5)
  ctx.fillStyle = t.text
  ctx.font = '10px ui-monospace, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  const every = Math.max(1, Math.ceil(64 / barW))
  for (let i = 0; i < vis.length; i += every) {
    const d = new Date(vis[i].time * 1000)
    const tl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    ctx.fillText(tl, xAt(i) + barW / 2, axisTop + 5)
  }
}

/** 十字光标时间标签（bar 时间，跨面板共享） */
export function drawTimeTag(ctx: CanvasRenderingContext2D, t: EngineTheme, b: FootprintBar, x: number, plotW: number, axisTop: number, axisH: number) {
  const d = new Date(b.time * 1000)
  const tl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  ctx.font = '10px ui-monospace, monospace'
  const tw = ctx.measureText(tl).width + 10
  ctx.fillStyle = t.text
  ctx.fillRect(Math.min(plotW - tw, Math.max(0, x - tw / 2)), axisTop, tw, axisH)
  ctx.fillStyle = t.bg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText(tl, Math.min(plotW - tw / 2, Math.max(tw / 2, x)), axisTop + 5)
}
