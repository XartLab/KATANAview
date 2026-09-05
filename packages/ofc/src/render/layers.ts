// render/layers.ts —— 主图上 footprint 之外的独立图层（CERE-327 从 engine.draw() 搬出）：
// VRPOC 侧栏、影线/蜡烛、大单气泡、VWAP/现价线、价格轴、时间轴。每个函数只依赖传入的 view，不读引擎私有状态。

import { fmt, label, line, line2, pricePill, withAlpha } from '../paint'
import { niceSteps } from '../scale'
import type { BigPrint, EngineTheme, FootprintBar } from '../types'
import type { VolumeProfile } from '../volume-profile'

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

/** VRPOC 量分布侧栏（Phase 1.3）——画在足迹格之下、低透明度 */
export function drawVolumeProfileSidebar(ctx: CanvasRenderingContext2D, v: MainView, vp: VolumeProfile, paneW: number) {
  const { t, plotW, plotH, y } = v
  const { bins, pocPrice, maxVol } = vp
  let binPxH = v.rawCellH
  if (bins.length >= 2) {
    const y0 = y(bins[0].price)
    const y1 = y(bins[1].price)
    if (Number.isFinite(y0) && Number.isFinite(y1)) binPxH = Math.max(1, Math.abs(y1 - y0))
  }
  for (const bin of bins) {
    const cy = y(bin.price)
    if (!Number.isFinite(cy) || cy < -binPxH || cy > plotH + binPxH) continue
    const bw = Math.round((bin.volume / maxVol) * paneW)
    if (bw < 1) continue
    ctx.fillStyle = bin.isPoc ? withAlpha(t.poc, 0.35) : bin.isVa ? withAlpha(t.up, 0.16) : withAlpha(t.text, 0.08)
    ctx.fillRect(plotW - bw, cy - binPxH / 2, bw, Math.max(1, binPxH - 1))
  }
  const pocY = y(pocPrice)
  if (Number.isFinite(pocY)) {
    ctx.strokeStyle = withAlpha(t.poc, 0.45)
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
