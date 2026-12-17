// SPDX-License-Identifier: AGPL-3.0-only
import { fontSize, scaleFont, withAlpha } from '../render/canvas'
import type { TipRun, Tooltip } from '../model/types'
import type { PrimitiveScope } from './primitive'

// 悬停提示：标记（序列标记、指标的形状标注）悬停时画的一小块说明牌，画在上层画布。
// 牌贴在标记外框的上方（放不下翻到下方），左右不出窗格；底色与字色取图的十字线标签色，跟价格轴上的标签是一套。
// 牌的样子（内边距 6、字号随图的字体、圆角 3）是自定的，TradingView 的 Pine 标签提示与 Lightweight Charts 都没有现成的牌可对。

const PAD_X = 6
const PAD_Y = 4
const GAP = 6

export type TipAnchor = { left: number; top: number; right: number; bottom: number }

/** 说明拆成一行一组字段：纯文本按换行拆，每行一段。 */
export function tipLines(tip: Tooltip): (readonly TipRun[])[] {
  const lines = typeof tip === 'string' ? tip.split('\n') : tip
  return lines.map((line) => (typeof line === 'string' ? [{ text: line }] : line))
}

/** 说明拼成纯文本（hitInfo、读屏、测试用）：一行一段，行内各段直接相连。 */
export function tooltipText(tip: Tooltip): string {
  return typeof tip === 'string'
    ? tip
    : tipLines(tip)
        .map((line) => line.map((run) => run.text).join(''))
        .join('\n')
}

const DIGIT = /\d/

/** 一段字的宽（设备像素）：tabular 的段里每个数字按 cell 宽算。 */
function runWidth(ctx: CanvasRenderingContext2D, run: TipRun, cell: number): number {
  if (!run.tabular) return ctx.measureText(run.text).width
  let width = 0
  for (const char of run.text) width += DIGIT.test(char) ? cell : ctx.measureText(char).width
  return width
}

/** 在 anchor（窗格内的 CSS 像素）旁画说明；支持换行与带颜色的段（Tooltip）。 */
export function drawTip(scope: PrimitiveScope, anchor: TipAnchor, tip: Tooltip) {
  const { ctx, dpr, options } = scope
  const lines = tipLines(tip)
  const size = fontSize(options.font)
  const lineHeight = Math.round(size * 1.35)
  ctx.save()
  ctx.font = scaleFont(options.font, dpr)
  // 等宽数字的格宽：0–9 里最宽的那个（canvas 没有 font-variant-numeric，逐字排）。
  const cell = Math.max(...'0123456789'.split('').map((digit) => ctx.measureText(digit).width))
  const lineWidth = (line: readonly TipRun[]) => line.reduce((sum, run) => sum + runWidth(ctx, run, cell), 0)
  const width = Math.max(...lines.map((line) => lineWidth(line) / dpr)) + PAD_X * 2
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
  ctx.textBaseline = 'middle'
  lines.forEach((line, row) => {
    let x = (left + PAD_X) * dpr
    const y = (top + PAD_Y + lineHeight * (row + 0.5)) * dpr
    for (const run of line) {
      ctx.fillStyle = run.color ?? options.colors.crosshairLabelText
      if (!run.tabular) {
        ctx.textAlign = 'left'
        ctx.fillText(run.text, x, y)
        x += ctx.measureText(run.text).width
        continue
      }
      // 数字放在格子正中，别的字照原宽。
      for (const char of run.text) {
        const digit = DIGIT.test(char)
        const advance = digit ? cell : ctx.measureText(char).width
        ctx.textAlign = digit ? 'center' : 'left'
        ctx.fillText(char, digit ? x + advance / 2 : x, y)
        x += advance
      }
    }
  })
  ctx.restore()
}
