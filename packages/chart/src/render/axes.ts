import { PANE_SEPARATOR } from '../model/panes'
import { fontSize, px, scaleFont, type Ctx } from './canvas'
import type { FadedPriceTick, FadedTimeTick, Frame, PaneView } from './frame'
import { labelBand, paintValueLabels, PILL, type PlacedLabel } from './price-labels'

// 网格与坐标轴：轴底色与轴线、窗格分隔线（颜色可单独设，照 TradingView 的 Pane separators）、价格与时间刻度文字（颜色可单独设，
// 照 TradingView 的 Scales text；带淡入淡出的透明度）；左价格轴（有序列放在左轴上才有）。

/** 价格轴上被标签占着的竖向范围（窗格内的 y）。 */
export type Band = { top: number; bottom: number }

/** 刻度文字（按字号高、以刻度为中线）跟哪个标签重叠就不画：照 lightweight-charts / TradingView，标签优先。 */
export const tickHidden = (y: number, size: number, bands: readonly Band[]) =>
  bands.some((band) => y + size / 2 > band.top && y - size / 2 < band.bottom)

export function drawGrid(
  ctx: Ctx,
  frame: Frame,
  priceTicks: readonly FadedPriceTick[],
  timeTicks: readonly FadedTimeTick[],
) {
  const { layout, options, price, time } = frame
  const { dpr } = layout
  const paneW = px(layout.paneWidth, dpr)
  const paneH = px(layout.paneHeight, dpr)
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.strokeStyle = options.colors.grid
  const line = (alpha: number, draw: () => void) => {
    ctx.globalAlpha = alpha
    ctx.beginPath()
    draw()
    ctx.stroke()
  }
  if (options.grid === 'both' || options.grid === 'horizontal')
    for (const tick of priceTicks)
      line(tick.alpha, () => {
        const y = px(price.yOf(tick.price), dpr) + 0.5
        ctx.moveTo(0, y)
        ctx.lineTo(paneW, y)
      })
  if (options.grid === 'both' || options.grid === 'vertical')
    for (const tick of timeTicks)
      line(tick.alpha, () => {
        const x = px(time.xOf(tick.index), dpr) + 0.5
        ctx.moveTo(x, 0)
        ctx.lineTo(x, paneH)
      })
  ctx.globalAlpha = 1
}

/** occupied：每格价格轴上被标签占着的范围，那里的刻度文字不画。 */
export function drawAxes(
  ctx: Ctx,
  frame: Frame,
  panes: readonly PaneView[],
  priceTicks: readonly (readonly FadedPriceTick[])[],
  timeTicks: readonly FadedTimeTick[],
  occupied: readonly (readonly Band[])[] = [],
) {
  const { layout, options, time } = frame
  const { dpr } = layout
  const colors = options.colors
  const line = Math.max(1, Math.floor(dpr))
  ctx.fillStyle = colors.background
  ctx.fillRect(px(layout.paneWidth, dpr), 0, px(layout.axisWidth, dpr) + 1, px(layout.height, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), px(layout.axisHeight, dpr) + 1)
  ctx.fillStyle = colors.axisLine
  ctx.fillRect(px(layout.paneWidth, dpr), 0, line, px(layout.paneHeight, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), line)
  ctx.fillStyle = colors.paneSeparator ?? colors.axisLine
  for (const pane of panes.slice(0, -1))
    ctx.fillRect(0, px(pane.top + pane.height, dpr), px(layout.width, dpr), Math.max(line, px(PANE_SEPARATOR, dpr)))
  ctx.font = scaleFont(options.font, dpr)
  ctx.fillStyle = colors.axisText ?? colors.text
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const size = fontSize(options.font)
  panes.forEach((pane, index) => {
    for (const tick of priceTicks[index] ?? []) {
      const y = pane.price.yOf(tick.price)
      if (y < 6 || y > pane.height - 6 || tickHidden(y, size, occupied[index] ?? [])) continue
      ctx.globalAlpha = tick.alpha
      ctx.fillText(
        pane.format(tick.price),
        px(layout.paneWidth + PILL.notch + PILL.padding, dpr),
        px(pane.top + y, dpr),
      )
    }
  })
  ctx.textAlign = 'center'
  for (const tick of timeTicks) {
    const x = time.xOf(tick.index)
    if (x < 0 || x > layout.paneWidth) continue
    ctx.globalAlpha = tick.alpha
    ctx.fillText(tick.label, px(x, dpr), px(layout.paneHeight + layout.axisHeight / 2, dpr))
  }
  ctx.globalAlpha = 1
}

/**
 * 左价格轴（#144）：跟右轴镜像，在整张图的坐标系里画（左轴从 0 到 leftWidth）。底色铺满整列，靠绘图区那边一条轴线；
 * 时间轴的线与窗格分隔线接过来。刻度与标签只在主图那一格（加上的序列只在主图上），字靠绘图区右对齐；被标签盖住的刻度不画。
 */
export function drawLeftAxis(
  ctx: Ctx,
  frame: Frame,
  panes: readonly PaneView[],
  ticks: readonly FadedPriceTick[],
  labels: readonly PlacedLabel[],
) {
  const { layout, options } = frame
  const axis = frame.leftAxis
  if (!axis || layout.leftWidth <= 0) return
  const { dpr } = layout
  const colors = options.colors
  const line = Math.max(1, Math.floor(dpr))
  const width = px(layout.leftWidth, dpr)
  ctx.fillStyle = colors.background
  ctx.fillRect(0, 0, width, px(layout.height, dpr))
  ctx.fillStyle = colors.axisLine
  ctx.fillRect(width - line, 0, line, px(layout.paneHeight, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), width, line)
  ctx.fillStyle = colors.paneSeparator ?? colors.axisLine
  for (const pane of panes.slice(0, -1))
    ctx.fillRect(0, px(pane.top + pane.height, dpr), width, Math.max(line, px(PANE_SEPARATOR, dpr)))
  const main = panes[0]
  ctx.font = scaleFont(options.font, dpr)
  ctx.fillStyle = colors.axisText ?? colors.text
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  const size = fontSize(options.font)
  const bands = labels.map(labelBand)
  for (const tick of ticks) {
    const y = axis.price.yOf(tick.price)
    if (y < 6 || y > main.height - 6 || tickHidden(y, size, bands)) continue
    ctx.globalAlpha = tick.alpha
    ctx.fillText(axis.format(tick.price), px(layout.leftWidth - PILL.notch - PILL.padding, dpr), px(main.top + y, dpr))
  }
  ctx.globalAlpha = 1
  ctx.save()
  ctx.translate(0, px(main.top, dpr))
  paintValueLabels(ctx, frame, labels, 'left')
  ctx.restore()
}
