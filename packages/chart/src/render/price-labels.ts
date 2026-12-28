// SPDX-License-Identifier: AGPL-3.0-only
import { isTransparent, px, readableOn, scaleFont, withAlpha, type Ctx, writeText } from './canvas'
import { formatCountdown } from '../model/format'
import { barEndTime } from '../studies/bar-time'
import { hasLabel, lastColor, type Frame, type PaneView } from './frame'
import { onPane, primitiveScope } from './primitive-layer'
import type { Plot, StudyOutput } from '../studies/types'

// 价格轴上的标签：指标最新值、可画层的标签、加上的序列的最新值、现价（带倒计时），互相让位；十字线的价格标签也用这里的胶囊。

/** title：价格前面的名字（如「最高」），往左伸进图里，照 OpenMarket 的 High / Low 标签。 */
type AxisLabel = {
  y: number
  lines: string[]
  title?: string
  background: string
  color: string
  fade?: Frame['labelFade']
}

const LABEL_LINE = 14
const labelHeight = (lines: readonly string[]) => LABEL_LINE * lines.length + 4
/** 价格轴标签照 OpenMarket 的价格胶囊：左边一个指向价格线的小三角（6px），圆角 3px，字 600 粗、左右留 5px。 */
export const PILL = { notch: 6, radius: 3, inset: 3, padding: 5, weight: 600 }

/** 价格轴要多宽：最宽的胶囊文字（粗体）加三角、两边留白和右侧间隙。 */
export const axisWidthFor = (textWidth: number) => Math.ceil(textWidth + PILL.notch + PILL.padding * 2 + PILL.inset)
export const pillFont = (font: string, dpr: number) => `${PILL.weight} ${scaleFont(font, dpr)}`

/** 价格轴标签互相让位（照 lightweight-charts 的 fixLabelOverlap）：按 y 排序，从上往下推开，超出底边再往上推回。返回各标签顶边。 */
export function placeLabels(labels: readonly { y: number; lines: readonly string[] }[], height: number): number[] {
  const order = labels
    .map((label, index) => ({ index, height: labelHeight(label.lines), top: label.y - labelHeight(label.lines) / 2 }))
    .sort((a, b) => a.top - b.top)
  let bottom = 0
  for (const item of order) {
    item.top = Math.max(item.top, bottom)
    bottom = item.top + item.height
  }
  let limit = height
  for (let k = order.length - 1; k >= 0; k--) {
    order[k].top = Math.max(0, Math.min(order[k].top, limit - order[k].height))
    limit = order[k].top
  }
  const tops = new Array<number>(labels.length)
  for (const item of order) tops[item.index] = item.top
  return tops
}

/**
 * 画一个价格胶囊。画在平移到绘图区之后的坐标系里（x 相对绘图区左边，左价格轴那一列在负的一边）。side 'right'：右价格轴，
 * 小三角朝左指向绘图区；'left'：左价格轴，跟右轴镜像，小三角朝右，字靠绘图区那边右对齐，位置按整张图的坐标（左轴从 0 到 leftWidth）
 * 算、取整之后再平移回来。带名字的标签（最高、买一……）两边都有，名字那一段伸进绘图区。主价格轴在哪一边是 `priceScale.side`，
 * 调用的一方按它给 side。
 */
function paintLabel(ctx: Ctx, frame: Frame, top: number, label: AxisLabel, side: 'right' | 'left' = 'right') {
  const { layout } = frame
  const { dpr } = layout
  const height = labelHeight(label.lines)
  ctx.font = pillFont(frame.options.font, dpr)
  const title = label.title ? ctx.measureText(label.title).width / dpr + PILL.padding * 2 : 0
  // 三角尖、胶囊靠绘图区的那条边、靠外的那条边；d 是从绘图区往轴外走的方向。
  const d = side === 'right' ? 1 : -1
  const edge = side === 'right' ? layout.paneWidth : layout.leftWidth
  const x =
    side === 'right' ? (value: number) => px(value, dpr) : (value: number) => px(value, dpr) - px(layout.leftWidth, dpr)
  const tip = x(edge - d * title)
  const body = x(edge - d * title + d * PILL.notch)
  const outer = x(side === 'right' ? layout.paneWidth + layout.axisWidth - PILL.inset : PILL.inset)
  const y0 = px(top, dpr)
  const y1 = px(top + height, dpr)
  const r = Math.min(px(PILL.radius, dpr), (y1 - y0) / 2)
  const notch = Math.min(px(5.5, dpr), (y1 - y0) / 4)
  const middle = px(top + LABEL_LINE / 2 + 2, dpr)
  const shape = () => {
    ctx.beginPath()
    ctx.moveTo(body + d * r, y0)
    ctx.lineTo(outer - d * r, y0)
    ctx.arcTo(outer, y0, outer, y0 + r, r)
    ctx.lineTo(outer, y1 - r)
    ctx.arcTo(outer, y1, outer - d * r, y1, r)
    ctx.lineTo(body + d * r, y1)
    ctx.arcTo(body, y1, body, y1 - r, r)
    ctx.lineTo(body, middle + notch)
    ctx.lineTo(tip, middle)
    ctx.lineTo(body, middle - notch)
    ctx.lineTo(body, y0 + r)
    ctx.arcTo(body, y0, body + d * r, y0, r)
    ctx.closePath()
  }
  shape()
  ctx.fillStyle = label.background
  ctx.fill()
  if (label.fade && label.fade.progress < 1) {
    ctx.globalAlpha = 1 - label.fade.progress
    ctx.fillStyle = label.fade.from
    ctx.fill()
    ctx.globalAlpha = 1
  }
  ctx.fillStyle = label.color
  ctx.textAlign = side === 'right' ? 'left' : 'right'
  ctx.textBaseline = 'middle'
  if (title) {
    writeText(
      ctx,
      label.title!,
      body + d * px(PILL.padding, dpr),
      px(top + 2 + LABEL_LINE / 2, dpr),
      frame.options.snapText,
    )
    ctx.fillStyle = withAlpha(label.color, 0.25)
    const line = Math.max(1, Math.floor(dpr))
    ctx.fillRect(
      side === 'right' ? x(edge + PILL.notch) : x(edge - PILL.notch) - line,
      y0 + px(3, dpr),
      line,
      y1 - y0 - px(6, dpr),
    )
    ctx.fillStyle = label.color
  }
  const text = x(edge + d * (PILL.notch + PILL.padding))
  label.lines.forEach((line, index) =>
    writeText(ctx, line, text, px(top + 2 + LABEL_LINE * index + LABEL_LINE / 2, dpr), frame.options.snapText),
  )
}

/** 十字线这类单个标签：side 同 paintLabel。 */
export function axisLabel(
  ctx: Ctx,
  frame: Frame,
  y: number,
  lines: string[],
  background: string,
  color: string,
  side: 'right' | 'left' = 'right',
) {
  paintLabel(ctx, frame, placeLabels([{ y, lines }], frame.layout.paneHeight)[0], { y, lines, background, color }, side)
}

/** 刻度字的半高（CSS 像素）：刻度字按中线摆，跟标签离这么近就会被压住一半；取 11px 字的一半多一点。 */
const TICK_HALF = 7

/**
 * 十字线的价格标签要盖住的那一段价格轴（窗格内的 y，上下各多出半个刻度字高）：只盖到标签本身时，离它不到半个字高的刻度字会露出一半、
 * 跟标签的字叠在一起（#2661 截图：-0.10% 的标签压住 0.00% 的刻度）。照 TradingView：十字线标签出现时，它所在的那段刻度不画。
 */
export function crosshairLabelBand(y: number, paneHeight: number): { top: number; bottom: number } {
  const height = labelHeight([''])
  const top = placeLabels([{ y, lines: [''] }], paneHeight)[0]
  return { top: Math.max(0, top - TICK_HALF), bottom: Math.min(paneHeight, top + height + TICK_HALF) }
}

/** 十字线的价格标签：先用轴的底色盖掉它所在的那一段刻度（crosshairLabelBand），再画标签。 */
export function crosshairAxisLabel(
  ctx: Ctx,
  frame: Frame,
  y: number,
  text: string,
  background: string,
  color: string,
  side: 'right' | 'left' = 'right',
) {
  const { layout, options } = frame
  const { dpr } = layout
  const band = crosshairLabelBand(y, layout.paneHeight)
  const from = side === 'right' ? px(layout.paneWidth, dpr) + 1 : -px(layout.leftWidth, dpr)
  const width = side === 'right' ? px(layout.axisWidth, dpr) : px(layout.leftWidth, dpr) - 1
  ctx.fillStyle = options.colors.axisBackground ?? options.colors.background
  ctx.fillRect(from, px(band.top, dpr), width, px(band.bottom - band.top, dpr))
  axisLabel(ctx, frame, y, [text], background, color, side)
}

/** 指标标签上写的名字：指标的短名；一个指标有几条线时后面跟这条线的名字（「MACD 柱」），免得几块标签写一样的字；线名就是短名（MACD 的 MACD 线）时不重复写。 */
export const studyLabelName = (study: { name: string; output: StudyOutput }, plot: Plot) =>
  study.output.plots.length > 1 && plot.title !== study.name ? `${study.name} ${plot.title}` : study.name

/** 摆好位置的价格轴标签。 */
export type PlacedLabel = { label: AxisLabel; top: number }

/** 标签在价格轴上占的竖向范围（窗格内的 y）。 */
export const labelBand = ({ label, top }: PlacedLabel) => ({ top, bottom: top + labelHeight(label.lines) })

/**
 * 一格价格轴上的全部值标签：指标各线的最新值、可画层的标签、指标在主图上的贴边线（edges，只在主图）、加上的序列的最新值（只在主图）、
 * 主图现价（排在最后，画在最上面），
 * 互相让过位置。先摆位置再画：刻度文字要先知道哪里被标签占了（照 lightweight-charts / TradingView，标签优先，盖住的刻度不画）。
 */
export function placeValueLabels(
  ctx: Ctx,
  frame: Frame,
  pane: PaneView,
  edges: readonly { price: number; color: string }[] = [],
): PlacedLabel[] {
  if (pane.collapsed) return []
  const labels: AxisLabel[] = []
  const { name, value: showValue } = frame.options.studyLabels
  for (const study of pane.studies) {
    if (!study.visible || (!name && !showValue)) continue
    for (const plot of study.output.plots) {
      const last = plot.values.length - 1
      const value = plot.values[last]
      if (value === null || value === undefined) continue
      // 最后一段是透明的（成交量分布的动态线在新时段第一根透明，免得前后两个分布连起来，#1216）：线上看不到这一段，价格轴也不标。
      const segment = plot.colors?.[last] ?? plot.color
      if (isTransparent(segment)) continue
      const background = withAlpha(segment, 1)
      const title = studyLabelName(study, plot)
      // 名称与值都开：名字作值标签的标题；只开名称：一块只写名字的标签；只开值：只有值。
      labels.push({
        y: frame.price.yOf(value),
        lines: [showValue ? pane.format(value) : title],
        ...(name && showValue ? { title } : {}),
        background,
        color: readableOn(background),
      })
    }
  }
  for (const primitive of frame.primitives ?? []) {
    if (!primitive.axisLabels || !onPane(primitive, pane)) continue
    for (const item of primitive.axisLabels(primitiveScope(ctx, frame, pane))) {
      labels.push({
        y: pane.price.yOf(item.price),
        lines: [item.text],
        title: item.title,
        background: item.background,
        color: item.color ?? readableOn(item.background),
      })
    }
  }
  if (pane.main) {
    for (const edge of edges) {
      const background = withAlpha(edge.color, 1)
      labels.push({
        y: pane.price.yOf(edge.price),
        lines: [pane.format(edge.price)],
        background,
        color: readableOn(background),
      })
    }
  }
  for (const series of frame.series ?? []) {
    if (series.label?.axis !== 'primary' || (series.pane ?? 'main') !== pane.id) continue
    const background = withAlpha(series.label.background, 1)
    labels.push({
      y: series.price.yOf(series.label.price),
      lines: [series.label.text],
      background,
      color: readableOn(background),
    })
  }
  if (pane.main && hasLabel(frame.options.lastPrice.label)) labels.push(lastPriceLabel(frame))
  else if (pane.main && frame.options.lastPrice.name) labels.push(lastNameLabel(frame))
  const tops = placeLabels(labels, frame.layout.paneHeight)
  return labels.map((label, index) => ({ label, top: tops[index] }))
}

export function paintValueLabels(
  ctx: Ctx,
  frame: Frame,
  placed: readonly PlacedLabel[],
  side: 'right' | 'left' = 'right',
) {
  for (const { label, top } of placed) paintLabel(ctx, frame, top, label, side)
}

/** 副价格轴上的标签：放在副轴上的序列的最新值，互相让位（副轴只管主图那一格）。 */
export function placeSecondaryLabels(frame: Frame, main: PaneView): PlacedLabel[] {
  const labels: AxisLabel[] = []
  for (const series of frame.series ?? []) {
    if (series.label?.axis !== 'secondary') continue
    const background = withAlpha(series.label.background, 1)
    labels.push({
      y: series.price.yOf(series.label.price),
      lines: [series.label.text],
      background,
      color: readableOn(background),
    })
  }
  const tops = placeLabels(labels, main.height)
  return labels.map((label, index) => ({ label, top: tops[index] }))
}

/**
 * 现价标签关着、但给了名字（`lastPrice.name`）时，现价那一行只画一块写名字的标签：颜色、位置跟现价标签一样（压在现价的 y 上），没有价格，也没有倒计时。
 * 照 TradingView 商品代码里单选「名称」的样子（2026-10-15 在 cn.tradingview.com 的设置里看到「名称」是商品代码下拉里单独的一项；
 * 名称与值都勾时画成一块还是两块标签没有看到，待核对：这里是名字作现价标签的标题，见 lastPriceLabel）。
 */
function lastNameLabel(frame: Frame): AxisLabel {
  const shown = frame.bars[frame.bars.length - 1]
  const background = lastColor(frame)
  return {
    y: frame.price.yOf(shown.close),
    lines: [frame.options.lastPrice.name!],
    background,
    color: readableOn(background),
    fade: frame.labelFade,
  }
}

function lastPriceLabel(frame: Frame): AxisLabel {
  const shown = frame.bars[frame.bars.length - 1]
  const last = frame.last ?? shown
  const { countdown, note, format, name } = frame.options.lastPrice
  // 「价格和百分比值」：第一行写价格，第二行写可见范围第一根收盘到现价的涨跌；「根据坐标值」只写一行，跟价格轴走。
  const lines =
    format === 'priceAndPercent'
      ? [frame.price.formatPrice(last.close, frame.precision), frame.price.percentFromBase(last.close)]
      : [frame.price.format(last.close, frame.precision)]
  const interval = frame.options.intervalMs
  if (countdown && note) lines.push(note)
  else if (countdown && interval !== null) {
    const left = barEndTime(last.time, interval) - frame.now
    if (left > 0) lines.push(formatCountdown(left))
  }
  const background = lastColor(frame)
  return {
    y: frame.price.yOf(shown.close),
    lines,
    ...(name ? { title: name } : {}),
    background,
    color: readableOn(background),
    fade: frame.labelFade,
  }
}
