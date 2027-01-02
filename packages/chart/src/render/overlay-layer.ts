// SPDX-License-Identifier: AGPL-3.0-only
import { formatRelativeTime } from '../model/format'
import { paneAt, PANE_SEPARATOR } from '../model/panes'
import { formatBarTime } from '../model/time-ticks'
import type { LineStyle } from '../model/types'
import { crosshairAxisColors, px, scaleFont, withAlpha, type Ctx, writeText } from './canvas'
import { panesOf, paneTable, scoped, type Crosshair, type Frame, type PaneView } from './frame'
import { crosshairAxisLabel } from './price-labels'
import { drawPrimitives, onPane } from './primitive-layer'
import { drawTableHover } from './study-table'

// 上层：换图型时淡出的旧画面、顶层可画层、分隔线高亮、十字线。有左价格轴时跟主层一样平移到绘图区左边画；
// 十字线的价格标签在光标所在窗格的价格轴那一列（主价格轴在 `priceScale.side` 那边），光标在主图里时副价格轴那边也标一个。

/** 上层的附加物：悬停高亮的分隔线、换图型时淡出的旧画面。 */
export type OverlayExtras = { separator?: number; ghost?: { image: CanvasImageSource; alpha: number } | null }

/**
 * 十字线的线型（CSS 像素的线宽 width，设备像素的线宽 line）：虚线 4 + 4、点线 1 + 2，都按线宽放大；实线没有间隔。
 * 默认 1px 虚线是 [4 × dpr, 4 × dpr]，跟加线型选项之前画的一样。
 */
function crosshairDash(style: LineStyle, width: number, line: number, dpr: number): number[] {
  if (style === 'solid') return []
  return style === 'dotted' ? [line, 2 * line] : [4 * dpr * width, 4 * dpr * width]
}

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
    options.crosshair.mode !== 'normal' ||
    frame.bars.length === 0 ||
    !main ||
    main.collapsed ||
    paneAt(panes, crosshair.y) !== 0 ||
    paneTable(main)
  )
    return
  // 吸附时传进来的 y 已经是吸附后的（chart-view 的 snapped），副价格轴的标签跟着横线。
  const y = crosshair.y - main.top
  const tag = crosshairAxisColors(options.colors)
  ctx.save()
  ctx.translate(0, px(main.top, layout.dpr))
  crosshairAxisLabel(
    ctx,
    scoped(frame, main),
    y,
    secondary.format(secondary.price.priceAt(y)),
    tag.background,
    tag.text,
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
    if (pane.collapsed) continue
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    ctx.beginPath()
    ctx.rect(0, 0, px(layout.paneWidth, dpr), px(pane.height, dpr))
    ctx.clip()
    const table = index === pointed ? paneTable(pane) : null
    if (table && crosshair && crosshair.index !== null && pointedY !== null)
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
  if (!crosshair || options.crosshair.mode !== 'normal' || frame.bars.length === 0) return
  const bar = crosshair.index === null ? undefined : frame.bars[crosshair.index]
  if (crosshair.index !== null && !bar) return
  if (crosshair.index === null && pointedY === null) return
  const x = crosshair.index === null ? null : frame.time.xOf(crosshair.index)
  const colors = options.colors
  const tag = crosshairAxisColors(colors)
  // 只有竖线（宿主摆的十字线没给价格）：没有指着的窗格，不画横线与价格标签。
  const hovered = pointedY === null ? -1 : paneAt(panes, pointedY)
  // 线宽取整到设备像素，对齐照网格（+0.5）；线宽 1 时跟之前一样。
  const { width: lineCss, style } = options.crosshair
  const line = Math.max(1, Math.floor(lineCss * dpr))
  ctx.save()
  clipGaps(ctx, frame, panes)
  ctx.strokeStyle = colors.crosshair
  ctx.lineWidth = line
  ctx.setLineDash(crosshairDash(style, lineCss, line, dpr))
  ctx.beginPath()
  if (x !== null) {
    ctx.moveTo(px(x, dpr) + 0.5, 0)
    ctx.lineTo(px(x, dpr) + 0.5, px(layout.paneHeight, dpr))
  }
  let label: { pane: PaneView; y: number } | null = null
  // 表格那一格、收成细条的格不画横线和价格标签。
  if (pointedY !== null && hovered >= 0 && !paneTable(panes[hovered]) && !panes[hovered].collapsed) {
    const pane = panes[hovered]
    const y = pointedY - pane.top
    ctx.moveTo(0, px(pane.top + y, dpr) + 0.5)
    ctx.lineTo(px(layout.paneWidth, dpr), px(pane.top + y, dpr) + 0.5)
    label = { pane, y }
  }
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()
  if (label) {
    ctx.save()
    ctx.translate(0, px(label.pane.top, dpr))
    crosshairAxisLabel(
      ctx,
      scoped(frame, label.pane),
      label.y,
      label.pane.format(label.pane.price.priceAt(label.y)),
      tag.background,
      tag.text,
      options.priceScale.side,
    )
    ctx.restore()
  }
  if (x !== null && bar) {
    // 宿主给了时间写法（类目轴）：标签写类目名，没有「多久之前」。
    const { timeFormatter } = options
    drawTimeLabel(
      ctx,
      frame,
      x,
      timeFormatter ? timeFormatter(bar.time) : formatBarTime(bar.time, options),
      timeFormatter ? '' : formatRelativeTime(frame.now - bar.time, options.localization.locale),
      tag,
    )
  }
}

/** 可画层说十字线要让开的地方挖掉（奇偶规则：整块绘图区减去这些矩形）；没有就不裁。 */
function clipGaps(ctx: Ctx, frame: Frame, panes: readonly PaneView[]) {
  const { dpr, paneWidth, paneHeight } = frame.layout
  const gaps = panes.flatMap((pane) =>
    pane.collapsed
      ? []
      : (frame.primitives ?? [])
          .filter((primitive) => primitive.crosshairGaps && onPane(primitive, pane))
          .flatMap((primitive) => primitive.crosshairGaps!())
          .map((gap) => ({ ...gap, top: gap.top + pane.top, bottom: gap.bottom + pane.top })),
  )
  if (gaps.length === 0) return
  ctx.beginPath()
  ctx.rect(0, 0, px(paneWidth, dpr), px(paneHeight, dpr))
  for (const gap of gaps)
    ctx.rect(px(gap.left, dpr), px(gap.top, dpr), px(gap.right - gap.left, dpr), px(gap.bottom - gap.top, dpr))
  ctx.clip('evenodd')
}

/**
 * 时间轴上十字线的时间标签：第一行完整时间，第二行小字写这根柱离「现在」多久（frame.now：实时是墙上时间，回放是回放时刻，宿主经 setNow 给）。
 * 照 OpenMarket（2026-10-17 实测：时间下面一行淡色小字「5d 8h ago」），两行都放在时间轴那一块的高度里；小字比正文小两成（取整，不小于 8px）、字色淡到六成多（都是我们定的）。
 */
function drawTimeLabel(
  ctx: Ctx,
  frame: Frame,
  x: number,
  text: string,
  ago: string,
  tag: { background: string; text: string },
) {
  const { layout, options } = frame
  const { dpr } = layout
  const small = options.font.replace(
    /(\d+(?:\.\d+)?)px/,
    (_, size) => `${Math.max(8, Math.round(Number(size) * 0.82))}px`,
  )
  ctx.font = scaleFont(options.font, dpr)
  const first = ctx.measureText(text).width / dpr
  ctx.font = scaleFont(small, dpr)
  const second = ago ? ctx.measureText(ago).width / dpr : 0
  const width = Math.max(first, second) + 16
  const left = Math.min(Math.max(0, x - width / 2), layout.paneWidth - width)
  ctx.fillStyle = tag.background
  ctx.fillRect(px(left, dpr), px(layout.paneHeight, dpr), px(width, dpr), px(layout.axisHeight, dpr))
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const centre = px(left + width / 2, dpr)
  ctx.font = scaleFont(options.font, dpr)
  ctx.fillStyle = tag.text
  writeText(
    ctx,
    text,
    centre,
    px(layout.paneHeight + layout.axisHeight * (ago ? 0.36 : 0.5), dpr),
    frame.options.snapText,
  )
  if (!ago) return
  ctx.font = scaleFont(small, dpr)
  ctx.fillStyle = withAlpha(tag.text, 0.62)
  writeText(ctx, ago, centre, px(layout.paneHeight + layout.axisHeight * 0.76, dpr), frame.options.snapText)
}
