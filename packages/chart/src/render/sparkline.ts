// SPDX-License-Identifier: AGPL-3.0-only
import { px, withAlpha, type Ctx } from './canvas'

// 迷你走势线（表格行里的小图，#704 自选的「走势」列先用）：一列数从旧到新，左右铺满、上下按这列的最高最低，
// 没有坐标轴、网格与十字线。线下面铺一层从线色淡到透明的面积（跟主图的面积图同一个做法，见 series.ts 的 drawArea），
// 最后一个点画一个小圆点，看得出「现在」在哪。跟主图一样只读给的东西、不排帧：同样的输入画出同样的像素。
// 少于两个数（画不成线）、或有不是有限数的值时什么也不画，由宿主写原因，不拿别的数顶替（不画假数据）。

export type SparklineStyle = {
  /** 画布的 CSS 像素大小；画布本身是 width × dpr 的设备像素。 */
  width: number
  height: number
  dpr: number
  /** 线色（十六进制或 rgb()）；面积用同一个颜色加透明度。 */
  color: string
  /** 线宽，CSS 像素，默认 1.25。 */
  lineWidth?: number
  /** 线下面铺不铺面积，默认铺。 */
  fill?: boolean
}

/** 上下各留的 CSS 像素：线宽的一半加最后那个圆点的半径，不被画布切掉。 */
const PAD = 2.5
const DOT = 1.75
const FILL_ALPHA = 0.22

/**
 * 在 ctx 上（设备像素，左上角是原点）画一条迷你走势线。画了返回 true；数不够两个或有不是有限数的值时不画，返回 false。
 * 不清画布：宿主自己 clearRect（同一块画布可能还画别的东西）。
 */
export function drawSparkline(ctx: Ctx, values: readonly number[], style: SparklineStyle): boolean {
  if (values.length < 2 || !values.every(Number.isFinite)) return false
  const { width, height, dpr, color } = style
  const lineWidth = style.lineWidth ?? 1.25
  let lo = Infinity
  let hi = -Infinity
  for (const value of values) {
    lo = Math.min(lo, value)
    hi = Math.max(hi, value)
  }
  const top = PAD
  const bottom = height - PAD
  const left = DOT
  const right = width - DOT
  const step = (right - left) / (values.length - 1)
  // 一样高的一列（没动过）画在正中间一条平线。
  const yOf = (value: number) => (hi === lo ? (top + bottom) / 2 : bottom - ((value - lo) / (hi - lo)) * (bottom - top))
  const xOf = (index: number) => left + index * step

  const trace = () => {
    ctx.beginPath()
    values.forEach((value, index) => {
      if (index === 0) ctx.moveTo(xOf(index) * dpr, yOf(value) * dpr)
      else ctx.lineTo(xOf(index) * dpr, yOf(value) * dpr)
    })
  }

  ctx.save()
  if (style.fill ?? true) {
    trace()
    const gradient = ctx.createLinearGradient(0, top * dpr, 0, px(height, dpr))
    gradient.addColorStop(0, withAlpha(color, FILL_ALPHA))
    gradient.addColorStop(1, withAlpha(color, 0))
    ctx.lineTo(xOf(values.length - 1) * dpr, px(height, dpr))
    ctx.lineTo(xOf(0) * dpr, px(height, dpr))
    ctx.closePath()
    ctx.fillStyle = gradient
    ctx.fill()
  }
  trace()
  ctx.strokeStyle = color
  ctx.lineWidth = lineWidth * dpr
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(xOf(values.length - 1) * dpr, yOf(values[values.length - 1]) * dpr, DOT * dpr, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
  return true
}
