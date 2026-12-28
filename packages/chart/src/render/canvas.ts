// SPDX-License-Identifier: AGPL-3.0-only
import { rgbaOf, withAlpha, type Rgba } from '../model/color'

export { withAlpha }
import type { ChartColors, LineStyle } from '../model/types'

// 画布上的基本件：设备像素取整、字体按缩放放大、颜色加透明度、横贯窗格的线。

export type Ctx = CanvasRenderingContext2D

export const px = (value: number, dpr: number) => Math.round(value * dpr)

/**
 * 写字，起点对到整像素（选项 snapText）。画布坐标已经是设备像素，左对齐时坐标本来就是整数；
 * 右对齐、居中时起点是按字宽算出来的小数，换成左对齐后取整。
 */
export function writeText(ctx: Ctx, text: string, x: number, y: number, snap: boolean) {
  const align = ctx.textAlign
  if (!snap || (align !== 'right' && align !== 'end' && align !== 'center')) return ctx.fillText(text, x, y)
  const width = ctx.measureText(text).width
  ctx.textAlign = 'left'
  ctx.fillText(text, Math.round(x - (align === 'center' ? width / 2 : width)), y)
  ctx.textAlign = align
}

export function scaleFont(font: string, dpr: number): string {
  return font.replace(/(\d+(?:\.\d+)?)px/, (_, size) => `${Number(size) * dpr}px`)
}

/** 字号（CSS 像素）：取字体串里的 px 数，没写就当 11px（默认字体的字号）。 */
export const fontSize = (font: string) => Number(font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? 11)

/** 完全透明的颜色：transparent、alpha 为 0 的任何写法。 */
export const isTransparent = (color: string) => rgbaOf(color)?.[3] === 0

/** 图底渐变两端的位置与颜色（整张图的高为 0–1）：画背景与按高度取色共用。 */
const backgroundStops = (background: string, end: string) =>
  [
    [0, background],
    [1, end],
  ] as const

/**
 * 图表背景的填充：给了 colors.backgroundEnd 就是从上到下（整张图的高）由 background 渐变到它，否则是纯色 background。
 * 渐变的坐标不随 translate 的横向平移变，主层与坐标轴都用它，上下接得上。
 */
export function backgroundFill(
  ctx: Ctx,
  frame: { layout: { height: number; dpr: number }; options: { colors: ChartColors } },
) {
  const { background, backgroundEnd } = frame.options.colors
  if (backgroundEnd === null) return background
  const gradient = ctx.createLinearGradient(0, 0, 0, px(frame.layout.height, frame.layout.dpr))
  for (const [at, color] of backgroundStops(background, backgroundEnd)) gradient.addColorStop(at, color)
  return gradient
}

/** 图底在高 height 的整张图上 y 处的颜色（同 backgroundFill 的渐变，两个单位一致即可）。 */
export function backgroundAt(
  colors: { background?: string; backgroundEnd?: string | null },
  y: number,
  height: number,
): string {
  const { background = 'transparent', backgroundEnd = null } = colors
  if (backgroundEnd === null) return background
  const [[from, top], [to, bottom]] = backgroundStops(background, backgroundEnd)
  const [a, b] = [rgbaOf(top), rgbaOf(bottom)]
  if (!a || !b) return background
  const t = Math.min(1, Math.max(0, (y / height - from) / (to - from)))
  const [r, g, blue, alpha] = a.map((value, i) => value + (b[i]! - value) * t)
  return `rgba(${Math.round(r!)},${Math.round(g!)},${Math.round(blue!)},${alpha})`
}

/** ctx 坐标里 (x, y) 这一点下面的图底色。 */
export function backgroundUnder(ctx: Ctx, colors: ChartColors, x: number, y: number): string {
  if (colors.backgroundEnd === null) return colors.background
  const m = ctx.getTransform()
  return backgroundAt(colors, m.b * x + m.d * y + m.f, ctx.canvas.height)
}

/** 标签底色上的文字：亮底用深字，暗底用白字。 */
export function readableOn(color: string): string {
  const rgb = rgbaOf(color)
  if (!rgb) return '#ffffff'
  const [r, g, b] = rgb
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#141311' : '#ffffff'
}

/** 线类图（折线、带标记折线、阶梯线、面积图）的线、面积与最新点脉冲的颜色：colors.lineSeries，没给（null）跟 colors.line。 */
export const lineSeriesColor = (colors: ChartColors) => colors.lineSeries ?? colors.line

const over = (top: Rgba, below: Rgba): Rgba => [
  ...([0, 1, 2].map((i) => Math.round(top[i]! * top[3] + below[i]! * (1 - top[3]))) as [number, number, number]),
  1,
]

/** WCAG 2.1 的相对亮度与对比度。 */
function luminance(color: Rgba) {
  const [r, g, b] = color.slice(0, 3).map((value) => {
    const unit = value / 255
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: Rgba, b: Rgba) => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/**
 * 在 fill 这块底上写字：半透明的底先叠到图底上压成不透明（底下压着别的东西也不影响字）；字色用 preferred，
 * 在最终这块底上的对比度不到 min 就换黑或白里更清楚的那个。fixed 是用户自己设的字色，照用。
 * opacity 是这块底画上去时的通透度：小于 1 时按它叠到图底上之后的颜色选字。返回的 background 是没带通透度的不透明底。
 */
function readable(
  colors: { background?: string },
  fill: string,
  preferred: string,
  min: number,
  fixed: boolean,
  opacity = 1,
) {
  let background = fill
  let solid = rgbaOf(background)
  if (!solid) return { background, text: preferred }
  // 图底自己也半透明时不知道再下面是什么：按字色的反面垫黑或垫白。
  const wanted = rgbaOf(preferred)
  const base: Rgba = wanted && luminance(wanted) > 0.18 ? [0, 0, 0, 1] : [255, 255, 255, 1]
  const chart = rgbaOf(colors.background ?? 'transparent')
  const ground = chart ? over(chart, base) : base
  if (solid[3] < 1) {
    solid = over(solid, ground)
    background = `rgb(${solid[0]}, ${solid[1]}, ${solid[2]})`
  }
  // 实际看见的底：带通透度画的框还要叠到图底上。
  const seen = opacity < 1 ? over([solid[0], solid[1], solid[2], opacity], ground) : solid
  const ink = fixed ? null : rgbaOf(preferred)
  if (!ink || contrast(over(ink, seen), seen) >= min) return { background, text: preferred }
  const white = contrast([255, 255, 255, 1], seen) >= contrast([0, 0, 0, 1], seen)
  return { background, text: white ? '#ffffff' : '#000000' }
}

// 主题的 crosshairLabel / crosshairLabelText 只在这个文件里读（src/panels/chart/theme-label-reads.test.ts 守着）：别处画标签、写字走下面几个函数。

/** 主题的标签底与字色：底不透明，字色在这块底上看得清。 */
export const labelColors = (
  colors: Pick<ChartColors, 'crosshairLabel' | 'crosshairLabelText'> & { background?: string },
) => readable(colors, colors.crosshairLabel, colors.crosshairLabelText, 4.5, false)

/**
 * 画一个标签框，返回框里写字用的颜色。opacity 是这类框本来就有的通透度（说明牌、极值标注）：带通透度画的框一律
 * 从这里传，字色按叠完的颜色算；调用方不自己设 globalAlpha。
 */
export function paintLabelBox(
  ctx: Ctx,
  colors: ChartColors,
  left: number,
  top: number,
  width: number,
  height: number,
  radius = 0,
  opacity = 1,
): string {
  // 图底按框中心所在的高度取（渐变图底上下两端不一样）。
  const ground = backgroundUnder(ctx, colors, left + width / 2, top + height / 2)
  const { background, text } = readable(
    { background: ground },
    colors.crosshairLabel,
    colors.crosshairLabelText,
    4.5,
    false,
    opacity,
  )
  ctx.fillStyle = opacity < 1 ? withAlpha(background, opacity) : background
  if (radius > 0) {
    ctx.beginPath()
    ctx.roundRect(left, top, width, height, radius)
    ctx.fill()
  } else ctx.fillRect(left, top, width, height)
  return text
}

/**
 * 不在标签框里、用主题标签字色画的东西（表头、线与点）：fill 是它实际压着的底，不给是图底。
 * min 是换色的门槛：压在数据色块上的字只在几乎看不见时才换。
 */
export const themeInk = (
  colors: ChartColors,
  fill: string = colors.background,
  preferred: string = colors.crosshairLabelText,
  min = 4.5,
) => readable(colors, fill, preferred, min, false).text

/**
 * 十字线在价格轴与时间轴上的标签的底色与字色：colors.crosshairAxisLabel（Text），没给（null）跟主题那一对。
 * 用户单独设的这两项只管轴标签。
 */
export const crosshairAxisColors = (colors: ChartColors) =>
  readable(
    colors,
    colors.crosshairAxisLabel ?? colors.crosshairLabel,
    colors.crosshairAxisLabelText ?? colors.crosshairLabelText,
    4.5,
    colors.crosshairAxisLabelText !== null,
  )

/**
 * 横贯窗格的一条线（现价线、最高 / 最低价线、价格线）：y 是窗格内 CSS 像素，线宽取整到设备像素并对齐到整像素。
 * 虚线 2 + 3、点线 1 + 2（都按线宽放大）；默认 1px 虚线，跟现价线一样。
 */
export function strokeRow(
  ctx: Ctx,
  dpr: number,
  width: number,
  y: number,
  color: string,
  lineWidth = 1,
  style: LineStyle = 'dashed',
  /** 线在这一段（窗格内 CSS 像素的 x 范围）断开：一字板横条所在，线不能盖住它。 */
  gap?: { from: number; to: number },
) {
  const line = Math.max(1, Math.floor(lineWidth * dpr))
  const row = Math.round(y * dpr) + (line % 2) / 2
  ctx.strokeStyle = color
  ctx.lineWidth = line
  ctx.setLineDash(
    style === 'solid' ? [] : style === 'dotted' ? [line, 2 * line] : [2 * dpr * lineWidth, 3 * dpr * lineWidth],
  )
  ctx.beginPath()
  if (gap) {
    ctx.moveTo(0, row)
    ctx.lineTo(Math.max(0, gap.from) * dpr, row)
    ctx.moveTo(Math.min(width, gap.to) * dpr, row)
    ctx.lineTo(width * dpr, row)
  } else {
    ctx.moveTo(0, row)
    ctx.lineTo(width * dpr, row)
  }
  ctx.stroke()
  ctx.setLineDash([])
}

/** 纵贯窗格的一条线（时段分隔线）：x 是窗格内 CSS 像素，线宽 1 个设备像素对齐到整像素，虚线 2 + 3（按 dpr 放大）。 */
export function strokeColumn(ctx: Ctx, dpr: number, height: number, x: number, color: string, dashed = true) {
  const column = Math.round(x * dpr) + 0.5
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.setLineDash(dashed ? [2 * dpr, 3 * dpr] : [])
  ctx.beginPath()
  ctx.moveTo(column, 0)
  ctx.lineTo(column, height * dpr)
  ctx.stroke()
  ctx.setLineDash([])
}
