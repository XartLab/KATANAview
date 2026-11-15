// SPDX-License-Identifier: AGPL-3.0-only
import { fontSize, scaleFont, withAlpha } from '../render/canvas'
import type { PrimitiveScope } from './primitive'

// 悬停提示：标记（序列标记、指标的形状标注）悬停时画的一小块说明牌，画在上层画布。
// 牌贴在标记外框的上方（放不下翻到下方），左右不出窗格；底色与字色取图的十字线标签色，跟价格轴上的标签是一套。
// 牌的样子（内边距 6、字号随图的字体、圆角 3）是自定的，TradingView 的 Pine 标签提示与 Lightweight Charts 都没有现成的牌可对。

const PAD_X = 6
const PAD_Y = 4
const GAP = 6

export type TipAnchor = { left: number; top: number; right: number; bottom: number }

/** 在 anchor（窗格内的 CSS 像素）旁画 text；支持换行。 */
export function drawTip(scope: PrimitiveScope, anchor: TipAnchor, text: string) {
  const { ctx, dpr, options } = scope
  const lines = text.split('\n')
  const size = fontSize(options.font)
  const lineHeight = Math.round(size * 1.35)
  ctx.save()
  ctx.font = scaleFont(options.font, dpr)
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width / dpr)) + PAD_X * 2
  const height = lines.length * lineHeight + PAD_Y * 2
  const centre = (anchor.left + anchor.right) / 2
  const left = Math.max(2, Math.min(scope.width - width - 2, centre - width / 2))
  const above = anchor.top - GAP - height
  const below = Math.min(scope.height - height - 2, anchor.bottom + GAP)
  // 图例是 DOM、盖在画布上：牌与图例相交就翻到另一侧（标记是数据点，不挪；挪的是牌）。
  const legend = scope.legend
  const clashes = (at: number) =>
    legend !== null &&
    left < legend.right &&
    legend.left < left + width &&
    at < legend.bottom &&
    legend.top < at + height
  const preferAbove = above >= 2 && !(clashes(above) && !clashes(below))
  const top = preferAbove ? above : below
  ctx.fillStyle = withAlpha(options.colors.crosshairLabel, 0.96)
  ctx.beginPath()
  ctx.roundRect(left * dpr, top * dpr, width * dpr, height * dpr, 3 * dpr)
  ctx.fill()
  ctx.fillStyle = options.colors.crosshairLabelText
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  lines.forEach((line, row) => ctx.fillText(line, (left + PAD_X) * dpr, (top + PAD_Y + lineHeight * (row + 0.5)) * dpr))
  ctx.restore()
}
