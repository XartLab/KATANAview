// SPDX-License-Identifier: AGPL-3.0-only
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

export function withAlpha(color: string, alpha: number): string {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const value =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((c) => c + c)
            .join('')
        : hex[1]
    const n = parseInt(value, 16)
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/i)
  if (rgb) {
    const [r, g, b] = rgb[1].split(',').map((part) => part.trim())
    return `rgba(${r},${g},${b},${alpha})`
  }
  return color
}

/** 完全透明的颜色：transparent、alpha 为 0 的 rgba()、#rrggbb00、#rgb0。别的写法（含 hsl）一律当不透明。 */
export function isTransparent(color: string): boolean {
  const text = color.trim().toLowerCase()
  if (text === 'transparent') return true
  const rgba = text.match(/^rgba\(([^)]+)\)$/)
  if (rgba) {
    const alpha = rgba[1].split(',')[3]
    return alpha !== undefined && Number(alpha.trim()) === 0
  }
  const hex = text.match(/^#(?:[0-9a-f]{3}([0-9a-f])|[0-9a-f]{6}([0-9a-f]{2}))$/)
  return hex !== null && (hex[1] === '0' || hex[2] === '00')
}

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
  gradient.addColorStop(0, background)
  gradient.addColorStop(1, backgroundEnd)
  return gradient
}

/** 标签底色上的文字：亮底用深字，暗底用白字。 */
export function readableOn(color: string): string {
  const rgb = withAlpha(color, 1).match(/^rgba\((\d+),(\d+),(\d+)/)
  if (!rgb) return '#ffffff'
  const [r, g, b] = rgb.slice(1).map(Number)
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#141311' : '#ffffff'
}

/** 线类图（折线、带标记折线、阶梯线、面积图）的线、面积与最新点脉冲的颜色：colors.lineSeries，没给（null）跟 colors.line。 */
export const lineSeriesColor = (colors: ChartColors) => colors.lineSeries ?? colors.line

/** 十字线在价格轴与时间轴上的标签的底色与字色：colors.crosshairAxisLabel（Text），没给（null）跟 crosshairLabel（Text）。 */
export const crosshairAxisColors = (colors: ChartColors) => ({
  background: colors.crosshairAxisLabel ?? colors.crosshairLabel,
  text: colors.crosshairAxisLabelText ?? colors.crosshairLabelText,
})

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
