import { paneAt, PANE_SEPARATOR } from '../model/panes'
import { formatCrosshairTime } from '../model/time-ticks'
import { px, scaleFont, withAlpha, type Ctx } from './canvas'
import { panesOf, paneTable, scoped, type Crosshair, type Frame, type PaneView } from './frame'
import { axisLabel } from './price-labels'
import { drawPrimitives } from './primitive-layer'
import { drawTableHover } from './study-table'

// 上层：换图型时淡出的旧画面、顶层可画层、分隔线高亮、十字线。

/** 上层的附加物：悬停高亮的分隔线、换图型时淡出的旧画面。 */
export type OverlayExtras = { separator?: number; ghost?: { image: CanvasImageSource; alpha: number } | null }

/** 上层：旧画面淡出、顶层可画层、分隔线高亮、十字线（竖线贯穿所有窗格，横线和价格标签只在光标所在那格，照 TradingView）。 */
export function drawOverlay(ctx: Ctx, frame: Frame, crosshair: Crosshair | null, extras: OverlayExtras = {}) {
  const { layout, options } = frame
  const { dpr } = layout
  ctx.clearRect(0, 0, px(layout.width, dpr), px(layout.height, dpr))
  const panes = panesOf(frame)
  if (extras.ghost && extras.ghost.alpha > 0) {
    ctx.globalAlpha = extras.ghost.alpha
    ctx.drawImage(extras.ghost.image, 0, 0)
    ctx.globalAlpha = 1
  }
  for (const pane of panes) {
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    ctx.beginPath()
    ctx.rect(0, 0, px(layout.paneWidth, dpr), px(pane.height, dpr))
    ctx.clip()
    drawPrimitives(ctx, frame, pane, 'top')
    ctx.restore()
  }
  const separator = extras.separator ?? -1
  if (separator >= 0 && separator < panes.length - 1) {
    const pane = panes[separator]
    ctx.fillStyle = withAlpha(options.colors.crosshair, 0.35)
    ctx.fillRect(0, px(pane.top + pane.height - 1, dpr), px(layout.width, dpr), px(PANE_SEPARATOR + 2, dpr))
  }
  if (!crosshair || options.crosshair.mode === 'hidden' || frame.bars.length === 0) return
  const bar = frame.bars[crosshair.index]
  if (!bar) return
  const x = frame.time.xOf(crosshair.index)
  const colors = options.colors
  const hovered = paneAt(panes, crosshair.y)
  ctx.strokeStyle = colors.crosshair
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.setLineDash([4 * dpr, 4 * dpr])
  ctx.beginPath()
  ctx.moveTo(px(x, dpr) + 0.5, 0)
  ctx.lineTo(px(x, dpr) + 0.5, px(layout.paneHeight, dpr))
  let label: { pane: PaneView; y: number } | null = null
  // 表格那一格不画横线和价格标签：指着的那格由表格自己提示（行名、写不下的数）。
  const table = hovered >= 0 ? paneTable(panes[hovered]) : null
  if (hovered >= 0 && !table) {
    const pane = panes[hovered]
    const y = pane.main && options.crosshair.mode === 'magnet' ? pane.price.yOf(bar.close) : crosshair.y - pane.top
    ctx.moveTo(0, px(pane.top + y, dpr) + 0.5)
    ctx.lineTo(px(layout.paneWidth, dpr), px(pane.top + y, dpr) + 0.5)
    label = { pane, y }
  }
  ctx.stroke()
  ctx.setLineDash([])
  if (table) {
    const pane = panes[hovered]
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    ctx.beginPath()
    ctx.rect(0, 0, px(layout.paneWidth, dpr), px(pane.height, dpr))
    ctx.clip()
    drawTableHover(ctx, scoped(frame, pane), table, crosshair.index, crosshair.y - pane.top)
    ctx.restore()
  }
  if (label) {
    ctx.save()
    ctx.translate(0, px(label.pane.top, dpr))
    axisLabel(ctx, scoped(frame, label.pane), label.y, [label.pane.format(label.pane.price.priceAt(label.y))], colors.crosshairLabel, colors.crosshairLabelText)
    ctx.restore()
  }
  const daily = options.intervalMs !== null && options.intervalMs >= 86_400_000
  // 没有固定周期（非时间柱，一根可能只有几秒）或周期不到一分钟时带秒。
  const text = formatCrosshairTime(bar.time, options.timeZone, daily, options.intervalMs === null || options.intervalMs < 60_000)
  ctx.font = scaleFont(options.font, dpr)
  const width = ctx.measureText(text).width / dpr + 16
  const left = Math.min(Math.max(0, x - width / 2), layout.paneWidth - width)
  ctx.fillStyle = colors.crosshairLabel
  ctx.fillRect(px(left, dpr), px(layout.paneHeight, dpr), px(width, dpr), px(layout.axisHeight, dpr))
  ctx.fillStyle = colors.crosshairLabelText
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, px(left + width / 2, dpr), px(layout.paneHeight + layout.axisHeight / 2, dpr))
}
