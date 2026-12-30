// SPDX-License-Identifier: AGPL-3.0-only
import { PANE_SEPARATOR } from '../model/panes'
import { backgroundFill, fontSize, px, scaleFont, type Ctx, writeText } from './canvas'
import { visibleExtent, type FadedPriceTick, type FadedTimeTick, type Frame, type Layout, type PaneView } from './frame'
import { labelBand, paintValueLabels, PILL, type PlacedLabel } from './price-labels'

// 网格与坐标轴：轴底色与轴线、窗格分隔线（颜色可单独设，照 TradingView 的 Pane separators）、价格与时间刻度文字（颜色可单独设，
// 照 TradingView 的 Scales text；带淡入淡出的透明度）；副价格轴（有序列放在主价格轴另一边才有）。

/** 价格轴上被标签占着的竖向范围（窗格内的 y）。 */
export type Band = { top: number; bottom: number }

/** 刻度文字（按字号高、以刻度为中线）跟哪个标签重叠就不画：照 lightweight-charts / TradingView，标签优先。 */
export const tickHidden = (y: number, size: number, bands: readonly Band[]) =>
  bands.some((band) => y + size / 2 > band.top && y - size / 2 < band.bottom)

/** 网格线最多画这么多条：自定步长太小会挤成一片，超过就当没给。 */
const MAX_GRID_LINES = 200

/** 自定步长的横线价位：价格范围里步长的整数倍；步长不成立或线太多返回 null（按刻度自动）。 */
export function steppedPrices(low: number, high: number, step: number | null): number[] | null {
  if (step === null || !(step > 0) || !Number.isFinite(low) || !Number.isFinite(high) || high <= low) return null
  if ((high - low) / step > MAX_GRID_LINES) return null
  const prices: number[] = []
  for (let n = Math.ceil(low / step); n * step <= high; n++) prices.push(n * step)
  return prices
}

/**
 * 价格轴上加粗的整数刻度：刻度步长 5 倍的整数倍（TradingView 网页版实测 2026-12-29：步长 4000 时 40000、60000、80000 加粗）。
 * 步长按不在淡入淡出的刻度取；刻度不等距（换步长的当口、百分比坐标）时一个也不加粗。
 */
export function boldPrices(ticks: readonly FadedPriceTick[]): ReadonlySet<number> {
  const prices = ticks
    .filter((tick) => tick.alpha === 1)
    .map((tick) => tick.price)
    .sort((a, b) => a - b)
  const step = prices.length > 1 ? prices[1] - prices[0] : 0
  const near = (value: number) => Math.abs(value - Math.round(value)) < 1e-6
  if (!(step > 0) || !prices.every((price) => near((price - prices[0]) / step))) return new Set()
  return new Set(prices.filter((price) => near(price / (5 * step))))
}

/**
 * 网格。线型 options.gridStyle；main（主图那一格）上横线可以按 options.gridStep 的价格步长画、竖线按 options.gridBars 的 K 线根数画
 * （照 ATAS 的 Custom Step），副图一直按刻度。自定步长的线不淡入淡出。
 */
export function drawGrid(
  ctx: Ctx,
  frame: Frame,
  priceTicks: readonly FadedPriceTick[],
  timeTicks: readonly FadedTimeTick[],
  main = true,
) {
  const { layout, options, price, time } = frame
  const { dpr } = layout
  const paneW = px(layout.paneWidth, dpr)
  const paneH = px(layout.paneHeight, dpr)
  const width = Math.max(1, Math.floor(dpr))
  ctx.lineWidth = width
  ctx.strokeStyle = options.colors.grid
  // 实线不碰虚线设置（一直如此，画布上别处的虚线由各自描边前设置）。
  if (options.gridStyle !== 'solid')
    ctx.setLineDash(options.gridStyle === 'dotted' ? [width, 2 * width] : [2 * dpr, 3 * dpr])
  const line = (alpha: number, draw: () => void) => {
    ctx.globalAlpha = alpha
    ctx.beginPath()
    draw()
    ctx.stroke()
  }
  const range = price.priceRange()
  const prices = main ? steppedPrices(range.low, range.high, options.gridStep) : null
  const horizontal: readonly FadedPriceTick[] = prices
    ? prices.map((value) => ({ price: value, alpha: 1 }))
    : priceTicks
  const every = main && options.gridBars !== null && options.gridBars >= 1 ? Math.floor(options.gridBars) : null
  let vertical: readonly FadedTimeTick[] = timeTicks
  if (every !== null) {
    const extent = visibleExtent(frame)
    const indexes: FadedTimeTick[] = []
    for (let index = Math.ceil(extent.from / every) * every; index <= extent.to; index += every)
      indexes.push({ index, label: '', alpha: 1 })
    vertical = indexes
  }
  if (options.grid === 'both' || options.grid === 'horizontal')
    for (const tick of horizontal)
      line(tick.alpha, () => {
        const y = px(price.yOf(tick.price), dpr) + 0.5
        ctx.moveTo(0, y)
        ctx.lineTo(paneW, y)
      })
  if (options.grid === 'both' || options.grid === 'vertical')
    for (const tick of vertical)
      line(tick.alpha, () => {
        const x = px(time.xOf(tick.index), dpr) + 0.5
        ctx.moveTo(x, 0)
        ctx.lineTo(x, paneH)
      })
  ctx.globalAlpha = 1
  if (options.gridStyle !== 'solid') ctx.setLineDash([])
}

/**
 * 一列价格轴上刻度文字的位置：画在平移到绘图区之后的坐标系里，右列字靠左、从绘图区右边起留三角与内边距；左列字靠右、
 * 靠绘图区那边（左列在整张图里从 0 到 leftWidth，位置按整张图取整再平移回来）。
 */
function tickText(layout: Layout, side: 'left' | 'right') {
  const { dpr } = layout
  return side === 'right'
    ? { align: 'left' as const, x: px(layout.paneWidth + PILL.notch + PILL.padding, dpr) }
    : {
        align: 'right' as const,
        x: px(layout.leftWidth - PILL.notch - PILL.padding, dpr) - px(layout.leftWidth, dpr),
      }
}

/**
 * 坐标轴：两列价格轴（右、左，没有的那列宽是 0 不画）与时间轴的底色、轴线、窗格分隔线，主价格轴的刻度文字（在 `priceScale.side`
 * 那一列，管全部窗格）与时间刻度；副价格轴的在 drawSecondaryAxis。occupied：每格价格轴上被标签占着的范围，那里的刻度文字不画。
 */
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
  const hasRight = layout.axisWidth > 0
  const leftWidth = px(layout.leftWidth, dpr)
  ctx.fillStyle = colors.axisBackground ?? backgroundFill(ctx, frame)
  if (hasRight) ctx.fillRect(px(layout.paneWidth, dpr), 0, px(layout.axisWidth, dpr) + 1, px(layout.height, dpr))
  if (leftWidth > 0) ctx.fillRect(-leftWidth, 0, leftWidth, px(layout.height, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), px(layout.axisHeight, dpr) + 1)
  ctx.fillStyle = colors.axisLine
  if (options.axisBorders) {
    if (hasRight) ctx.fillRect(px(layout.paneWidth, dpr), 0, line, px(layout.paneHeight, dpr))
    if (leftWidth > 0) ctx.fillRect(-line, 0, line, px(layout.paneHeight, dpr))
    ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), line)
    if (leftWidth > 0) ctx.fillRect(-leftWidth, px(layout.paneHeight, dpr), leftWidth, line)
  }
  ctx.fillStyle = colors.paneSeparator ?? colors.axisLine
  for (const pane of panes.slice(0, -1)) {
    const y = px(pane.top + pane.height, dpr)
    const thick = Math.max(line, px(PANE_SEPARATOR, dpr))
    ctx.fillRect(0, y, px(layout.width, dpr), thick)
    if (leftWidth > 0) ctx.fillRect(-leftWidth, y, leftWidth, thick)
  }
  ctx.font = scaleFont(options.font, dpr)
  ctx.fillStyle = colors.axisText ?? colors.text
  ctx.textBaseline = 'middle'
  const text = tickText(layout, options.priceScale.side)
  ctx.textAlign = text.align
  const size = fontSize(options.font)
  const normal = scaleFont(options.font, dpr)
  panes.forEach((pane, index) => {
    const bold = boldPrices(priceTicks[index] ?? [])
    for (const tick of priceTicks[index] ?? []) {
      const y = pane.price.yOf(tick.price)
      if (y < 6 || y > pane.height - 6 || tickHidden(y, size, occupied[index] ?? [])) continue
      ctx.globalAlpha = tick.alpha
      ctx.font = bold.has(tick.price) ? `bold ${normal}` : normal
      writeText(ctx, pane.format(tick.price), text.x, px(pane.top + y, dpr), frame.options.snapText)
    }
  })
  ctx.font = normal
  ctx.textAlign = 'center'
  for (const tick of timeTicks) {
    const x = time.xOf(tick.index)
    // 居中写的字伸出绘图区左右边就整个不写，不画被裁掉一半的字（分时最左那天的「2日」只剩「日」，K16 截图评审）。
    const half = ctx.measureText(tick.label).width / dpr / 2
    if (x - half < 0 || x + half > layout.paneWidth) continue
    ctx.globalAlpha = tick.alpha
    writeText(ctx, tick.label, px(x, dpr), px(layout.paneHeight + layout.axisHeight / 2, dpr), frame.options.snapText)
  }
  ctx.globalAlpha = 1
}

/**
 * 副价格轴（#144，有序列放在主价格轴另一边的价格轴上才有）：跟主价格轴镜像，在主价格轴的另一边那一列里（列的底色与轴线
 * 在 drawAxes 里画）。刻度与标签只在主图那一格（加上的序列只在主图上），被标签盖住的刻度不画。画在平移到绘图区之后的坐标系里。
 */
export function drawSecondaryAxis(
  ctx: Ctx,
  frame: Frame,
  panes: readonly PaneView[],
  ticks: readonly FadedPriceTick[],
  labels: readonly PlacedLabel[],
) {
  const { layout, options } = frame
  const axis = frame.secondaryAxis
  const side = options.priceScale.side === 'right' ? 'left' : 'right'
  if (!axis || (side === 'left' ? layout.leftWidth : layout.axisWidth) <= 0) return
  const { dpr } = layout
  const colors = options.colors
  const main = panes[0]
  ctx.font = scaleFont(options.font, dpr)
  ctx.fillStyle = colors.axisText ?? colors.text
  ctx.textBaseline = 'middle'
  const text = tickText(layout, side)
  ctx.textAlign = text.align
  const size = fontSize(options.font)
  const bands = labels.map(labelBand)
  for (const tick of ticks) {
    const y = axis.price.yOf(tick.price)
    if (y < 6 || y > main.height - 6 || tickHidden(y, size, bands)) continue
    ctx.globalAlpha = tick.alpha
    writeText(ctx, axis.format(tick.price), text.x, px(main.top + y, dpr), frame.options.snapText)
  }
  ctx.globalAlpha = 1
  ctx.save()
  ctx.translate(0, px(main.top, dpr))
  paintValueLabels(ctx, frame, labels, side)
  ctx.restore()
}
