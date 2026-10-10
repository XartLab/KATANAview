import { paneAt, PANE_SEPARATOR } from '../model/panes'
import { formatCrosshairTime } from '../model/time-ticks'
import { px, scaleFont, withAlpha, type Ctx } from './canvas'
import { panesOf, paneTable, scoped, type Crosshair, type Frame, type PaneView } from './frame'
import { axisLabel } from './price-labels'
import { drawPrimitives } from './primitive-layer'
import { drawTableHover } from './study-table'

// 上层：换图型时淡出的旧画面、顶层可画层、分隔线高亮、十字线。有左价格轴时跟主层一样平移到绘图区左边画；
// 十字线的价格标签在光标所在窗格的价格轴那一列（主价格轴在 `priceScale.side` 那边），光标在主图里时副价格轴那边也标一个。

/** 上层的附加物：悬停高亮的分隔线、换图型时淡出的旧画面。 */
export type OverlayExtras = { separator?: number; ghost?: { image: CanvasImageSource; alpha: number } | null }

/** 上层：旧画面淡出、顶层可画层、分隔线高亮、十字线（竖线贯穿所有窗格，横线和价格标签只在光标所在那格，照 TradingView）。 */
export function drawOverlay(ctx: Ctx, frame: Frame, crosshair: Crosshair | null, extras: OverlayExtras = {}) {
  const { layout } = frame
  const { dpr } = layout
  ctx.clearRect(0, 0, px(layout.width, dpr), px(layout.height, dpr))
  const panes = panesOf(frame)
  if (extras.ghost && extras.ghost.alpha > 0) {
    ctx.globalAlpha = extras.ghost.alpha
    ctx.drawImage(extras.ghost.image, 0, 0)
    ctx.globalAlpha = 1
  }
  ctx.save()
  ctx.translate(px(layout.leftWidth, dpr), 0)
  drawShifted(ctx, frame, panes, crosshair, extras)
  drawSecondaryLabel(ctx, frame, panes, crosshair)
  ctx.restore()
}

/** 十字线在主图里时副价格轴上也标价格（照 TradingView 两边的价格轴都有十字线标签）；平移到绘图区之后画。 */
function drawSecondaryLabel(ctx: Ctx, frame: Frame, panes: readonly PaneView[], crosshair: Crosshair | null) {
  const { layout, options } = frame
  const secondary = frame.secondaryAxis
  const main = panes[0]
  if (
    !secondary ||
    !crosshair ||
    crosshair.y === null ||
    options.crosshair.mode === 'hidden' ||
    frame.bars.length === 0 ||
    !main ||
    paneAt(panes, crosshair.y) !== 0 ||
    paneTable(main)
  )
    return
  // 吸附模式下横线在收盘价上，副轴的标签跟着横线。
  const bar = frame.bars[crosshair.index]
  const y = options.crosshair.mode === 'magnet' && bar ? main.price.yOf(bar.close) : crosshair.y - main.top
  ctx.save()
  ctx.translate(0, px(main.top, layout.dpr))
  axisLabel(
    ctx,
    scoped(frame, main),
    y,
    [secondary.format(secondary.price.priceAt(y))],
    options.colors.crosshairLabel,
    options.colors.crosshairLabelText,
    options.priceScale.side === 'right' ? 'left' : 'right',
  )
  ctx.restore()
}

/** 平移到绘图区之后画的：顶层可画层、分隔线高亮、十字线与主价格轴上的标签、时间轴上的标签。 */
function drawShifted(
  ctx: Ctx,
  frame: Frame,
  panes: readonly PaneView[],
  crosshair: Crosshair | null,
  extras: OverlayExtras,
) {
  const { layout, options } = frame
  const { dpr } = layout
  // 指针所在的那一格画成表格时，表格自己提示（行名、写不下的数），画在顶层可画层下面（拖行排序的样子在上面）。
  const pointedY = crosshair?.y ?? null
  const pointed = pointedY !== null && frame.bars.length > 0 ? paneAt(panes, pointedY) : -1
  for (const [index, pane] of panes.entries()) {
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    ctx.beginPath()
    ctx.rect(0, 0, px(layout.paneWidth, dpr), px(pane.height, dpr))
    ctx.clip()
    const table = index === pointed ? paneTable(pane) : null
    if (table && crosshair && pointedY !== null)
      drawTableHover(ctx, scoped(frame, pane), table, crosshair.index, pointedY - pane.top)
    drawPrimitives(ctx, frame, pane, 'top')
    ctx.restore()
  }
  const separator = extras.separator ?? -1
  if (separator >= 0 && separator < panes.length - 1) {
    const pane = panes[separator]
    ctx.fillStyle = withAlpha(options.colors.crosshair, 0.35)
    ctx.fillRect(
      -px(layout.leftWidth, dpr),
      px(pane.top + pane.height - 1, dpr),
      px(layout.width, dpr),
      px(PANE_SEPARATOR + 2, dpr),
    )
  }
  if (!crosshair || options.crosshair.mode === 'hidden' || frame.bars.length === 0) return
  const bar = frame.bars[crosshair.index]
  if (!bar) return
  const x = frame.time.xOf(crosshair.index)
  const colors = options.colors
  // 只有竖线（宿主摆的十字线没给价格）：没有指着的窗格，不画横线与价格标签。
  const hovered = pointedY === null ? -1 : paneAt(panes, pointedY)
  ctx.strokeStyle = colors.crosshair
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.setLineDash([4 * dpr, 4 * dpr])
  ctx.beginPath()
  ctx.moveTo(px(x, dpr) + 0.5, 0)
  ctx.lineTo(px(x, dpr) + 0.5, px(layout.paneHeight, dpr))
  let label: { pane: PaneView; y: number } | null = null
  // 表格那一格不画横线和价格标签。
  if (pointedY !== null && hovered >= 0 && !paneTable(panes[hovered])) {
    const pane = panes[hovered]
    const y = pane.main && options.crosshair.mode === 'magnet' ? pane.price.yOf(bar.close) : pointedY - pane.top
    ctx.moveTo(0, px(pane.top + y, dpr) + 0.5)
    ctx.lineTo(px(layout.paneWidth, dpr), px(pane.top + y, dpr) + 0.5)
    label = { pane, y }
  }
  ctx.stroke()
  ctx.setLineDash([])
  if (label) {
    ctx.save()
    ctx.translate(0, px(label.pane.top, dpr))
    axisLabel(
      ctx,
      scoped(frame, label.pane),
      label.y,
      [label.pane.format(label.pane.price.priceAt(label.y))],
      colors.crosshairLabel,
      colors.crosshairLabelText,
      options.priceScale.side,
    )
    ctx.restore()
  }
  const daily = options.intervalMs !== null && options.intervalMs >= 86_400_000
  // 没有固定周期（非时间柱，一根可能只有几秒）或周期不到一分钟时带秒。
  const text = formatCrosshairTime(
    bar.time,
    options.timeZone,
    daily,
    options.intervalMs === null || options.intervalMs < 60_000,
  )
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
