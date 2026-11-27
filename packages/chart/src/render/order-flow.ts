// SPDX-License-Identifier: AGPL-3.0-only
import { formatVolume } from '../model/format'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { fontSize, px, scaleFont, type Ctx } from './canvas'
import type { Frame } from './frame'

// Order Flow（图型 orderFlow，照 ATAS 开源的 Order Flow Indicator，Technical/OrderFlow.cs，2026-10-09 读）：
// - 一根柱一笔（或同一毫秒同方向合成的一笔），点在它的第一个成交价（ATAS 的 FirstPrice）、柱的中线上。
// - 量到 minVolume 的画成大圆（或方块）：直径是量的字（大数缩写）的宽高里大的那个再加 size，里面写量；不到的画成半径 2px 的小点。
// - 颜色按方向：主动买涨色、主动卖跌色（ATAS 用足迹的 Ask / Bid 色），方向不明的中性色；大圆描一圈背景色，叠在一起也分得开。
// - 一条 1px 的线按先后把各笔的价连起来（ATAS 的 Line，颜色用中性色）。先画线、再画小点、最后按量从小到大画大圆（大的在上面）。
// - minVolume 是 0 时自动：看得见的这些笔平均量的 5 倍（跟磁带的大单一样）。

const SMALL_RADIUS = 2
const LARGE_MULTIPLE = 5
/** 大圆（和大单指标的气泡）里的字色（ATAS 默认黑字，涨跌色上看得清）。 */
export const BUBBLE_TEXT = '#101418'

/** 这一笔的方向：主动买多是 1、主动卖多是 −1、分不出是 0（按价位明细里的主动卖量，没有时按 buyVolume）。 */
export function tradeSide(bar: Bar): 1 | -1 | 0 {
  const buy = bar.buyVolume ?? 0
  let sell = 0
  const levels = bar.priceVolumes
  if (levels)
    for (let at = 0; at < levels.length; at += PRICE_VOLUME.stride) sell += levels[at + PRICE_VOLUME.sellVolume]
  else if (bar.buyVolume !== undefined) sell = bar.volume - bar.buyVolume
  return buy > sell ? 1 : sell > buy ? -1 : 0
}

/** 大圆的门槛：给了就用；0 时是这些笔平均量的 5 倍。 */
export function largeVolume(bars: readonly Bar[], from: number, to: number, minVolume: number): number {
  if (minVolume > 0) return minVolume
  let sum = 0
  let count = 0
  for (let index = Math.max(0, from); index <= Math.min(bars.length - 1, to); index++) {
    sum += bars[index].volume
    count++
  }
  return count > 0 ? (sum / count) * LARGE_MULTIPLE : Infinity
}

export function drawOrderFlow(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { options, time, price, bars } = frame
  const { dpr } = frame.layout
  const flow = options.orderFlow
  const colors = options.colors
  const from = Math.max(0, extent.from - 1)
  const to = Math.min(bars.length - 1, extent.to + 1)
  if (to < from) return
  const x = (index: number) => px(time.xOf(index), dpr)
  const y = (index: number) => Math.round(price.yOf(bars[index].open) * dpr)
  const color = (bar: Bar) => {
    const side = tradeSide(bar)
    return side > 0 ? colors.up : side < 0 ? colors.down : colors.textMuted
  }
  const threshold = largeVolume(bars, extent.from, extent.to, flow.minVolume)
  if (flow.line) {
    ctx.strokeStyle = colors.textMuted
    ctx.lineWidth = Math.max(1, Math.round(dpr))
    ctx.beginPath()
    ctx.moveTo(x(from), y(from))
    for (let index = from + 1; index <= to; index++) ctx.lineTo(x(index), y(index))
    ctx.stroke()
  }
  const large: number[] = []
  const radius = SMALL_RADIUS * dpr
  for (let index = from; index <= to; index++) {
    if (bars[index].volume >= threshold) {
      large.push(index)
      continue
    }
    if (!flow.small) continue
    ctx.fillStyle = color(bars[index])
    if (flow.shape === 'rectangles') ctx.fillRect(x(index) - radius, y(index) - radius, radius * 2, radius * 2)
    else {
      ctx.beginPath()
      ctx.arc(x(index), y(index), radius, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  if (large.length === 0) return
  large.sort((a, b) => bars[a].volume - bars[b].volume)
  setBubbleStyle(ctx, frame)
  for (const index of large) {
    const text = formatVolume(bars[index].volume)
    const size = Math.max(ctx.measureText(text).width, fontSize(options.font) * dpr) + flow.size * dpr
    drawBubble(ctx, {
      cx: x(index),
      cy: y(index),
      size,
      square: flow.shape === 'rectangles',
      fill: color(bars[index]),
      text,
    })
  }
}

/**
 * 一个大圆（或方块）：填色、描一圈背景色，里面写量。Order Flow 图型与指标「大单」（studies/big-trades.ts）共用这一个画法。
 * 坐标与 size 是设备像素；调用前 ctx 的字体、对齐、描边色、线宽由调用方设好（setBubbleStyle）。
 */
export function drawBubble(
  ctx: Ctx,
  bubble: { cx: number; cy: number; size: number; square: boolean; fill: string; text?: string },
) {
  const { cx, cy, size } = bubble
  ctx.fillStyle = bubble.fill
  ctx.beginPath()
  if (bubble.square) ctx.rect(Math.round(cx - size / 2), Math.round(cy - size / 2), Math.round(size), Math.round(size))
  else ctx.arc(cx, cy, size / 2, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  if (!bubble.text) return
  ctx.fillStyle = BUBBLE_TEXT
  ctx.fillText(bubble.text, cx, cy)
}

/** 画大圆前设好字体、对齐、描边（背景色一圈）。 */
export function setBubbleStyle(ctx: Ctx, frame: Frame) {
  const { dpr } = frame.layout
  ctx.font = scaleFont(frame.options.font, dpr)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = Math.max(1, Math.round(dpr))
  ctx.strokeStyle = frame.options.colors.background
}
