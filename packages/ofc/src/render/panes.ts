// render/panes.ts —— 主图下方子面板（RENDERING-SPEC §5：Delta strip / CVD）的布局与绘制（CERE-327 从 engine.ts 搬出）。
// 与主图共用 xAt，天然同步；分隔手柄可拖（拖动逻辑在 engine 指针事件里，这里只画）。
// v1 的 Volume 子面板已删除（CERE-347）：Volume 改为主图底部 20% 叠加层，见 render/volume-overlay.ts。
// Delta strip（CERE-333）：72px 薄面板，bars / ATAS delta candles + 可选累计线，几何与绘制在 render/delta-strip.ts。
// `stats` 底部统计行（CERE-345）：内容定高的表格条，紧贴主图之下；标题/行/单元格在 render/statistic-row.ts。

import type { CvdCandle, CvdDivergence, CvdPoint, CvdSource, CvdStyle } from '../cvd'
import { fmtDelta, fmtQty, line, withAlpha } from '../paint'
import { drawDeltaStrip, layoutDeltaStrip, type DeltaCandle, type DeltaStripStyle } from './delta-strip'
import type { Signal } from '../signals'
import type { EngineTheme, FootprintBar } from '../types'

export type PaneKind = 'stats' | 'delta' | 'cvd'
export type OfcPane = { kind: PaneKind; dividerTop: number; top: number; height: number }
export type OfcLayout = { w: number; h: number; plotW: number; mainH: number; panes: OfcPane[]; axisTop: number; axisW: number; axisH: number }

/** 子面板分隔手柄高度（RENDERING-SPEC §5：4px 可拖动） */
export const PANE_DIVIDER_H = 4
/** 子面板最小高度（拖动下限） */
export const PANE_MIN_H = 40
/** 子面板合计最多占（画布高 − 时间轴）的比例：主图永远是主角 */
export const PANE_MAX_RATIO = 0.45
/** 统计面板（stats，CERE-345）最多占（画布高 − 时间轴）的比例：作为固定条先扣，不参与 PANE_MAX_RATIO 压缩 */
export const STATS_PANE_MAX_RATIO = 0.5

/** 按画布尺寸算出主图/子面板/轴的像素布局。stats 先按 STATS_PANE_MAX_RATIO 封顶扣掉；其余子面板总高在剩余高度内
 *  封顶 PANE_MAX_RATIO，超出按比例压缩（没有 stats 时与 CERE-327 原公式逐字节一致）。 */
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
  let fixed = 0
  for (const d of defs) {
    if (d.kind !== 'stats') continue
    d.height = Math.max(0, Math.min(d.height, Math.floor(avail * STATS_PANE_MAX_RATIO)))
    fixed += d.height
  }
  const flex = defs.filter((d) => d.kind !== 'stats')
  let sub = flex.reduce((s, d) => s + d.height, 0)
  const maxSub = Math.max(0, (avail - fixed) * PANE_MAX_RATIO - dividers)
  if (sub > maxSub && sub > 0) {
    const k = maxSub / sub
    for (const d of flex) d.height = Math.max(PANE_MIN_H, Math.floor(d.height * k))
    sub = flex.reduce((s, d) => s + d.height, 0)
  }
  const mainH = avail - sub - fixed - dividers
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
  /** Delta strip（delta-histogram.md §2 / CERE-333）：画法 bars（默认）/ candles；candles 需要 deltaCandles（缺省退回 bars）；
   *  deltaCum = 运行累计 delta（computeCvd，已按 cumulativeReset 分段），传了才画 1.5px 累计线 */
  deltaStripStyle?: DeltaStripStyle
  deltaCandles?: DeltaCandle[] | null
  deltaCum?: CvdPoint[] | null
  /** CVD 指标（cvd-indicator.md v2 / CERE-339）——全部可选，缺省 = line + futures + 直方图开 + 背离关 + reliable 段关 */
  cvdStyle?: CvdStyle
  cvdSource?: CvdSource
  /** spot 源的 CVD 序列（与 cvd 同 bar 对齐）；宿主暂无 spot 流 → null，spot / both 降级为 futures */
  cvdSpot?: CvdPoint[] | null
  /** candles 画法所需的 bar 级 OHLC（computeCvdCandles）；缺省时 candles 退回 line */
  cvdCandles?: CvdCandle[] | null
  cvdShowDeltaHistogram?: boolean
  cvdShowDivergence?: boolean
  /** 全局 bar 下标的背离（detectCvdDivergences） */
  cvdDivergences?: CvdDivergence[]
  cvdReliableSegments?: boolean
}

/** 子面板：分隔手柄 + 面板底 + 标签 + 内容 + 右轴刻度 */
export function renderPane(ctx: CanvasRenderingContext2D, pane: OfcPane, P: PaneParams) {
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
  // CERE-345 统计面板：标题 / 行 / 单元格由 render/statistic-row.ts#drawStatisticPane 画（引擎在本函数之后调用）
  if (pane.kind === 'stats') return
  // 标签
  ctx.font = '500 10px system-ui, sans-serif'
  ctx.fillStyle = t.labelText
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  const label = pane.kind === 'delta' ? 'DELTA' : cvdPaneLabel(P.cvdSource ?? 'futures', !!(P.cvdSpot && P.cvdSpot.length))
  ctx.fillText(label, 8, top + 5)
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
    // Delta strip（delta-histogram.md §2 / CERE-333）：柱或 ATAS delta candles → 零线 1px #262635 → 可选累计线（render/delta-strip.ts）
    const g = layoutDeltaStrip({
      vis,
      startIdx,
      style: P.deltaStripStyle ?? 'bars',
      candles: P.deltaCandles,
      cum: P.deltaCum,
      innerTop,
      innerH,
      barW,
      xAt,
      hoverIdx,
    })
    drawDeltaStrip(ctx, g, t, plotW)
    // 悬停且累计线开：面板头右侧 "Σ +1.2k"（tooltip 文案保持 Bar n | Delta | Buy | Sell 不变）
    const cumAt = P.deltaCum && hoverIdx >= 0 ? P.deltaCum[startIdx + hoverIdx] : undefined
    if (cumAt) {
      ctx.font = '9px "JetBrains Mono", ui-monospace, monospace'
      ctx.fillStyle = t.labelText
      ctx.textAlign = 'right'
      ctx.textBaseline = 'top'
      ctx.fillText(`Σ ${fmtDelta(cumAt.cvd)}`, plotW - 8, top + 5)
    }
    if (g.maxAbs) {
      axisLabel(innerTop + 4, `+${fmtQty(g.maxAbs)}`)
      axisLabel(g.y0, '0')
      axisLabel(innerTop + innerH - 4, `-${fmtQty(g.maxAbs)}`)
    }
    return
  }

  // CVD（cvd-indicator.md v2 / CERE-339）：底部 delta 直方图（alpha 0.5）→ 零线 → 曲线（line / candles / bars，
  // 颜色随 delta 方向）→ spot 副线（both）→ 背离线（1px dashed，bull 买色 / bear 卖色）→ DIV 信号标记 → 悬停点 + Delta% 行。
  // reliable 段（Flowsurface 附加）默认关：开时不可靠段虚线 alpha 0.4；关时整条实线。
  const style: CvdStyle = P.cvdStyle ?? 'line'
  const source: CvdSource = P.cvdSource ?? 'futures'
  const spotSeries = P.cvdSpot && P.cvdSpot.length ? P.cvdSpot : null
  // spot 源有数据时主序列换成 spot（candles 需要 spot 档位数据，宿主接入 spot 流前退回 line）
  const primary = source === 'spot' && spotSeries ? spotSeries : P.cvd
  const secondary = source === 'both' && spotSeries ? spotSeries : null
  const candles = style === 'candles' && primary === P.cvd && P.cvdCandles ? P.cvdCandles : null
  const effStyle: CvdStyle = style === 'candles' && !candles ? 'line' : style
  const showHist = P.cvdShowDeltaHistogram ?? true
  const reliableSeg = P.cvdReliableSegments ?? false
  const pts: Array<{ x: number; y: number; c: CvdPoint }> = []
  let vmin = Infinity
  let vmax = -Infinity
  const seen = (v: number) => {
    if (v < vmin) vmin = v
    if (v > vmax) vmax = v
  }
  for (let i = 0; i < vis.length; i++) {
    const gi = startIdx + i
    if (candles) {
      const c = candles[gi]
      if (c) {
        seen(c.high)
        seen(c.low)
      }
    } else {
      const c = primary[gi]
      if (c) seen(c.cvd)
    }
    if (secondary) {
      const s = secondary[gi]
      if (s) seen(s.cvd)
    }
  }
  if (!Number.isFinite(vmin)) return
  if (effStyle === 'bars') seen(0) // 柱从零线起，范围必须含 0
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
  const clampY = (yy: number) => Math.min(innerTop + innerH, Math.max(innerTop, yy))
  for (let i = 0; i < vis.length; i++) {
    const c = primary[startIdx + i]
    if (!c) continue
    pts.push({ x: xAt(i) + barW / 2, y: yv(c.cvd), c })
  }
  // bar 级 delta 直方图叠在面板底部（高度 ≤ 30% 面板内高，正买色 / 负卖色，alpha 0.5），画在曲线之下
  if (showHist) {
    let maxAbs = 0
    for (let i = 0; i < vis.length; i++) {
      const c = primary[startIdx + i]
      if (c) maxAbs = Math.max(maxAbs, Math.abs(c.delta))
    }
    if (maxAbs) {
      const base = innerTop + innerH
      const hMax = innerH * 0.3
      for (let i = 0; i < vis.length; i++) {
        const c = primary[startIdx + i]
        if (!c || !c.delta) continue
        const hgt = Math.max(1, (Math.abs(c.delta) / maxAbs) * hMax)
        ctx.fillStyle = withAlpha(c.delta > 0 ? t.up : t.down, 0.5)
        ctx.fillRect(xAt(i) + 0.5, base - hgt, Math.max(1, barW - 1), hgt)
      }
    }
  }
  if (rlo < 0 && rhi > 0) {
    ctx.strokeStyle = t.cvdZero
    ctx.lineWidth = 1
    ctx.setLineDash([8, 4])
    line(ctx, 0, Math.round(yv(0)) + 0.5, plotW, Math.round(yv(0)) + 0.5)
    ctx.setLineDash([])
  }
  if (effStyle === 'candles' && candles) {
    // ATAS delta candles：影线 high..low 1px + 实体 open..close（阳买色 / 阴卖色）
    const bodyW = Math.max(1, barW - 2)
    ctx.lineWidth = 1
    for (let i = 0; i < vis.length; i++) {
      const c = candles[startIdx + i]
      if (!c) continue
      const col = c.close >= c.open ? t.up : t.down
      const x = xAt(i)
      const cx = Math.round(x + barW / 2) + 0.5
      ctx.strokeStyle = col
      line(ctx, cx, yv(c.high), cx, yv(c.low))
      const yO = yv(c.open)
      const yC = yv(c.close)
      ctx.fillStyle = withAlpha(col, i === hoverIdx ? 1 : 0.9)
      ctx.fillRect(x + 1, Math.min(yO, yC), bodyW, Math.max(1, Math.abs(yC - yO)))
    }
  } else if (effStyle === 'bars') {
    // 柱：零线到累计值，颜色随 delta 方向
    const y0 = clampY(yv(0))
    for (let i = 0; i < vis.length; i++) {
      const c = primary[startIdx + i]
      if (!c) continue
      const yc = yv(c.cvd)
      ctx.fillStyle = withAlpha(c.delta > 0 ? t.up : c.delta < 0 ? t.down : t.fpNeutral, i === hoverIdx ? 1 : 0.8)
      ctx.fillRect(xAt(i) + 0.5, Math.min(y0, yc), Math.max(1, barW - 1), Math.max(1, Math.abs(yc - y0)))
    }
  } else {
    ctx.lineWidth = 1.5
    let lastColor = t.up
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1]
      const b = pts[k]
      const col = b.c.delta > 0 ? t.up : b.c.delta < 0 ? t.down : lastColor
      lastColor = col
      if (b.c.reset) continue // 新累计段：不与上一段相连
      const unreliable = reliableSeg && !b.c.reliable
      ctx.strokeStyle = withAlpha(col, unreliable ? 0.4 : 1)
      if (reliableSeg) ctx.setLineDash(unreliable ? [4, 4] : [])
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.lineWidth = 1
  }
  if (secondary) {
    // Both：spot 副线（1px，标签色）+ 分歧标记（本 bar 期货 / 现货 delta 方向相反 → accent 小点在 spot 点上）
    ctx.strokeStyle = withAlpha(t.labelText, 0.85)
    ctx.lineWidth = 1
    ctx.beginPath()
    let started = false
    for (let i = 0; i < vis.length; i++) {
      const s = secondary[startIdx + i]
      if (!s) continue
      const x = xAt(i) + barW / 2
      const yy = yv(s.cvd)
      if (!started || s.reset) ctx.moveTo(x, yy)
      else ctx.lineTo(x, yy)
      started = true
    }
    if (started) ctx.stroke()
    ctx.fillStyle = t.accent
    for (let i = 0; i < vis.length; i++) {
      const f = P.cvd[startIdx + i]
      const s = secondary[startIdx + i]
      if (!f || !s || f.delta * s.delta >= 0) continue
      ctx.beginPath()
      ctx.arc(xAt(i) + barW / 2, yv(s.cvd), 2, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  if (P.cvdShowDivergence && P.cvdDivergences && P.cvdDivergences.length) {
    // 背离线：连接两个摆动点（两点都在窗内才画），1px dashed，bull 买色 / bear 卖色
    ctx.lineWidth = 1
    ctx.setLineDash([4, 3])
    for (const d of P.cvdDivergences) {
      const i0 = d.fromIdx - startIdx
      const i1 = d.toIdx - startIdx
      if (i0 < 0 || i1 >= vis.length) continue
      ctx.strokeStyle = d.side === 'bull' ? t.up : t.down
      line(ctx, xAt(i0) + barW / 2, clampY(yv(d.fromCvd)), xAt(i1) + barW / 2, clampY(yv(d.toCvd)))
    }
    ctx.setLineDash([])
  }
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
    // ATAS Delta% 行：面板头右侧 "Δ +300 (+12.5%)"
    ctx.font = '9px "JetBrains Mono", ui-monospace, monospace'
    ctx.fillStyle = t.labelText
    ctx.textAlign = 'right'
    ctx.textBaseline = 'top'
    ctx.fillText(`Δ ${fmtDelta(p.c.delta)} (${p.c.deltaPct > 0 ? '+' : ''}${p.c.deltaPct.toFixed(1)}%)`, plotW - 8, top + 5)
  }
  axisLabel(innerTop + 4, fmtDelta(rhi - padV))
  axisLabel(innerTop + innerH - 4, fmtDelta(rlo + padV))
}

/** CVD 面板标签：源降级要在标签上注明（宿主无 spot 流：spot / both → "CVD (futures)"） */
export function cvdPaneLabel(source: CvdSource, hasSpot: boolean): string {
  if (source === 'futures') return 'CVD'
  if (!hasSpot) return 'CVD (futures)'
  return source === 'spot' ? 'CVD (spot)' : 'CVD (futures + spot)'
}

export type PaneTooltipExtras = {
  cvdSource?: CvdSource
  cvdSpot?: CvdPoint[] | null
  cvdReliableSegments?: boolean
}

/** 子面板悬停 tooltip 文案（engine 十字光标层调用）。CVD：`CVD: +550 · Delta: +300 · Bar #42 · 12:35`（单行；
 *  Both 且有 spot 数据时 Futures / Spot 两行；reliable 段开关开时不可靠点追加 " · Unreliable"） */
export function paneTooltipLines(pane: OfcPane, b: FootprintBar, gi: number, cvd: CvdPoint[], extras?: PaneTooltipExtras): string[] {
  // CERE-345 统计面板的 tooltip 走 render/statistic-row.ts#statisticTooltipLines（引擎分流）
  if (pane.kind === 'stats') return []
  const lines: string[] = []
  if (pane.kind === 'delta') {
    lines.push(`Bar ${gi} | Delta: ${fmtDelta(b.delta)} | Buy: ${fmtQty(b.askVolume)} | Sell: ${fmtQty(b.bidVolume)}`)
  } else {
    const c = cvd[gi]
    if (c) {
      const d = new Date(b.time * 1000)
      const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      const spot = extras?.cvdSource === 'both' ? extras.cvdSpot?.[gi] : undefined
      if (spot) {
        lines.push(`Futures · CVD: ${fmtDelta(c.cvd)} · Delta: ${fmtDelta(c.delta)} · Bar #${gi} · ${hhmm}`)
        lines.push(`Spot · CVD: ${fmtDelta(spot.cvd)} · Delta: ${fmtDelta(spot.delta)}`)
      } else {
        const tail = extras?.cvdReliableSegments && !c.reliable ? ' · Unreliable' : ''
        lines.push(`CVD: ${fmtDelta(c.cvd)} · Delta: ${fmtDelta(c.delta)} · Bar #${gi} · ${hhmm}${tail}`)
      }
    }
  }
  return lines
}
