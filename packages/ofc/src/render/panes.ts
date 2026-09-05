// render/panes.ts —— 主图下方子面板（RENDERING-SPEC §5：Delta strip / CVD / Volume）的布局与绘制（CERE-327 从 engine.ts 搬出）。
// 与主图共用 xAt，天然同步；分隔手柄可拖（拖动逻辑在 engine 指针事件里，这里只画）。

import type { CvdPoint } from '../cvd'
import type { DrawBackend } from '../draw-backend'
import { fmtDelta, fmtQty, line, withAlpha } from '../paint'
import type { Signal } from '../signals'
import type { EngineTheme, FootprintBar } from '../types'

export type PaneKind = 'delta' | 'cvd' | 'volume'
export type OfcPane = { kind: PaneKind; dividerTop: number; top: number; height: number }
export type OfcLayout = { w: number; h: number; plotW: number; mainH: number; panes: OfcPane[]; axisTop: number; axisW: number; axisH: number }

/** 子面板分隔手柄高度（RENDERING-SPEC §5：4px 可拖动） */
export const PANE_DIVIDER_H = 4
/** 子面板最小高度（拖动下限） */
export const PANE_MIN_H = 40
/** 子面板合计最多占（画布高 − 时间轴）的比例：主图永远是主角 */
export const PANE_MAX_RATIO = 0.45

/** 按画布尺寸算出主图/子面板/轴的像素布局。子面板总高封顶 PANE_MAX_RATIO，超出按比例压缩。 */
export function layoutPanes(
  w: number,
  h: number,
  axisW: number,
  axisH: number,
  enabled: Array<{ kind: PaneKind; height: number }>,
): OfcLayout {
  const plotW = w - axisW
  const avail = h - axisH
  const defs = enabled.map((d) => ({ ...d }))
  const dividers = defs.length * PANE_DIVIDER_H
  let sub = defs.reduce((s, d) => s + d.height, 0)
  const maxSub = Math.max(0, avail * PANE_MAX_RATIO - dividers)
  if (sub > maxSub && sub > 0) {
    const k = maxSub / sub
    for (const d of defs) d.height = Math.max(PANE_MIN_H, Math.floor(d.height * k))
    sub = defs.reduce((s, d) => s + d.height, 0)
  }
  const mainH = avail - sub - dividers
  const panes: OfcPane[] = []
  let top = mainH
  for (const d of defs) {
    panes.push({ kind: d.kind, dividerTop: top, top: top + PANE_DIVIDER_H, height: d.height })
    top += PANE_DIVIDER_H + d.height
  }
  return { w, h, plotW, mainH, panes, axisTop: avail, axisW, axisH }
}

export type PaneParams = {
  t: EngineTheme
  vis: FootprintBar[]
  startIdx: number
  plotW: number
  axisW: number
  w: number
  barW: number
  xAt: (i: number) => number
  hoverIdx: number
  cvd: CvdPoint[]
  signals: Array<{ s: Signal; i: number }>
  yMain: (price: number) => number
  /** 正在拖动的手柄（高亮） */
  dragDivider: PaneKind | null
}

/** 子面板：分隔手柄 + 面板底 + 标签 + 内容 + 右轴刻度 */
export function renderPane(ctx: DrawBackend, pane: OfcPane, P: PaneParams) {
  const { t, vis, startIdx, plotW, barW, xAt, hoverIdx } = P
  const { top, height } = pane
  // 分隔手柄（4px 可拖动）
  ctx.fillStyle = t.paneBorder
  ctx.fillRect(0, pane.dividerTop, P.w, PANE_DIVIDER_H)
  ctx.fillStyle = withAlpha(t.text, P.dragDivider === pane.kind ? 0.6 : 0.25)
  ctx.fillRect(plotW / 2 - 12, pane.dividerTop + 1, 24, 2)
  // 面板底 + 上边框
  ctx.fillStyle = t.paneBg
  ctx.fillRect(0, top, P.w, height)
  ctx.fillStyle = t.paneBorder
  ctx.fillRect(0, top, P.w, 1)
  // 标签
  ctx.font = '500 10px system-ui, sans-serif'
  ctx.fillStyle = t.labelText
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(pane.kind === 'delta' ? 'DELTA' : pane.kind === 'cvd' ? 'CVD' : 'VOLUME', 8, top + 5)
  const padTop = 18
  const padBot = 4
  const innerTop = top + padTop
  const innerH = Math.max(4, height - padTop - padBot)
  const axisLabel = (yy: number, txt: string) => {
    ctx.font = '9px "JetBrains Mono", ui-monospace, monospace'
    ctx.fillStyle = t.labelText
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(txt, plotW + 6, yy)
  }

  if (pane.kind === 'delta') {
    let maxAbs = 0
    for (const b of vis) maxAbs = Math.max(maxAbs, Math.abs(b.delta))
    const half = innerH / 2
    const y0 = innerTop + half
    for (let i = 0; i < vis.length; i++) {
      const d = vis[i].delta
      if (!d || !maxAbs) continue
      const hgt = Math.max(1, (Math.abs(d) / maxAbs) * (half - 2))
      const x = xAt(i) + 0.5
      ctx.fillStyle = withAlpha(d > 0 ? t.up : t.down, i === hoverIdx ? 1 : 0.8)
      if (d > 0) ctx.fillRect(x, y0 - hgt, barW - 1, hgt)
      else ctx.fillRect(x, y0, barW - 1, hgt)
      if (i === hoverIdx) {
        ctx.strokeStyle = withAlpha(t.text, 0.9)
        ctx.lineWidth = 1
        ctx.strokeRect(x + 0.5, (d > 0 ? y0 - hgt : y0) + 0.5, barW - 2, hgt - 1)
      }
    }
    ctx.strokeStyle = t.zeroLine
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    line(ctx, 0, Math.round(y0) + 0.5, plotW, Math.round(y0) + 0.5)
    ctx.setLineDash([])
    if (maxAbs) {
      axisLabel(innerTop + 4, `+${fmtQty(maxAbs)}`)
      axisLabel(y0, '0')
      axisLabel(innerTop + innerH - 4, `-${fmtQty(maxAbs)}`)
    }
    return
  }

  if (pane.kind === 'volume') {
    let maxVol = 0
    for (const b of vis) maxVol = Math.max(maxVol, b.totalVolume)
    const base = innerTop + innerH
    for (let i = 0; i < vis.length; i++) {
      const b = vis[i]
      if (!b.totalVolume || !maxVol) continue
      const hgt = Math.max(1, (b.totalVolume / maxVol) * (innerH - 2))
      ctx.fillStyle = withAlpha(b.delta > 0 ? t.up : b.delta < 0 ? t.down : t.fpNeutral, i === hoverIdx ? 0.95 : 0.7)
      ctx.fillRect(xAt(i) + 0.5, base - hgt, barW - 1, hgt)
    }
    if (maxVol) axisLabel(innerTop + 4, fmtQty(maxVol))
    return
  }

  // CVD：折线（可靠段实线 / 不可靠段虚线 alpha 0.4，颜色随 delta 方向）+ 零线 + DIV 标记
  const pts: Array<{ x: number; y: number; c: CvdPoint }> = []
  let vmin = Infinity
  let vmax = -Infinity
  for (let i = 0; i < vis.length; i++) {
    const c = P.cvd[startIdx + i]
    if (!c) continue
    if (c.cvd < vmin) vmin = c.cvd
    if (c.cvd > vmax) vmax = c.cvd
  }
  if (!Number.isFinite(vmin)) return
  // 零线尽量居中（PRD §3.3）：0 落在 [min,max] 附近时按对称范围取，否则按数据范围取
  let rlo = vmin
  let rhi = vmax
  const span = Math.max(vmax - vmin, 1e-9)
  if (vmin <= span * 0.5 && vmax >= -span * 0.5) {
    const m = Math.max(Math.abs(vmin), Math.abs(vmax), 1e-9)
    rlo = -m
    rhi = m
  }
  const padV = (rhi - rlo) * 0.08 || 1
  rlo -= padV
  rhi += padV
  const yv = (v: number) => innerTop + (1 - (v - rlo) / (rhi - rlo)) * innerH
  for (let i = 0; i < vis.length; i++) {
    const c = P.cvd[startIdx + i]
    if (!c) continue
    pts.push({ x: xAt(i) + barW / 2, y: yv(c.cvd), c })
  }
  if (rlo < 0 && rhi > 0) {
    ctx.strokeStyle = t.cvdZero
    ctx.lineWidth = 1
    ctx.setLineDash([8, 4])
    line(ctx, 0, Math.round(yv(0)) + 0.5, plotW, Math.round(yv(0)) + 0.5)
    ctx.setLineDash([])
  }
  ctx.lineWidth = 1.5
  let lastColor = t.up
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]
    const b = pts[k]
    const col = b.c.delta > 0 ? t.up : b.c.delta < 0 ? t.down : lastColor
    lastColor = col
    ctx.strokeStyle = withAlpha(col, b.c.reliable ? 1 : 0.4)
    ctx.setLineDash(b.c.reliable ? [] : [4, 4])
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
  ctx.setLineDash([])
  ctx.lineWidth = 1
  // DIV 标记：黄色三角在 CVD 点上 + 价格分叉处到 CVD 点的虚线连接（红=看跌 / 绿=看涨）
  for (const { s, i } of P.signals) {
    if (s.kind !== 'DIV' || i < 0 || i >= pts.length) continue
    const p = pts[i]
    const col = s.side === 'bear' ? t.sigDivBear : t.sigDivBull
    ctx.strokeStyle = withAlpha(col, 0.7)
    ctx.setLineDash([2, 2])
    line(ctx, p.x + 0.5, P.yMain(s.price), p.x + 0.5, p.y)
    ctx.setLineDash([])
    ctx.fillStyle = t.sigUa
    ctx.beginPath()
    if (s.side === 'bear') {
      ctx.moveTo(p.x, p.y - 2)
      ctx.lineTo(p.x - 4, p.y - 9)
      ctx.lineTo(p.x + 4, p.y - 9)
    } else {
      ctx.moveTo(p.x, p.y + 2)
      ctx.lineTo(p.x - 4, p.y + 9)
      ctx.lineTo(p.x + 4, p.y + 9)
    }
    ctx.closePath()
    ctx.fill()
  }
  if (hoverIdx >= 0 && hoverIdx < pts.length) {
    const p = pts[hoverIdx]
    ctx.fillStyle = t.text
    ctx.beginPath()
    ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2)
    ctx.fill()
  }
  axisLabel(innerTop + 4, fmtDelta(rhi - padV))
  axisLabel(innerTop + innerH - 4, fmtDelta(rlo + padV))
}

/** 子面板悬停 tooltip 文案（engine 十字光标层调用） */
export function paneTooltipLines(pane: OfcPane, b: FootprintBar, gi: number, cvd: CvdPoint[]): string[] {
  const lines: string[] = []
  if (pane.kind === 'delta') {
    lines.push(`Bar ${gi} | Delta: ${fmtDelta(b.delta)} | Buy: ${fmtQty(b.askVolume)} | Sell: ${fmtQty(b.bidVolume)}`)
  } else if (pane.kind === 'cvd') {
    const c = cvd[gi]
    if (c) {
      const d = new Date(b.time * 1000)
      lines.push(
        `CVD: ${fmtDelta(c.cvd)}`,
        `Delta: ${fmtDelta(c.delta)}`,
        `Reliable: ${c.reliable ? 'Yes' : 'No'}`,
        `Bar: #${gi}`,
        `Time: ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      )
    }
  } else {
    lines.push(`Bar ${gi} | Volume: ${fmtQty(b.totalVolume)} | Δ ${fmtDelta(b.delta)}`)
  }
  return lines
}
