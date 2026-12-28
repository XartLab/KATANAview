// SPDX-License-Identifier: AGPL-3.0-only
import { fontSize, scaleFont, withAlpha } from '../render/canvas'
import type { TipRun, Tooltip } from '../model/types'
import type { PrimitiveScope } from './primitive'

// 悬停提示：标记（序列标记、指标的形状标注）悬停时画的一小块说明牌，画在上层画布。
// 牌贴在标记外框的上方（放不下翻到下方），左右不出窗格；盖在画布上的 DOM（宿主的图例、引擎自己的导航按钮与「回到最新」）压着时挪开，
// 窗格窄到一行放不下时折行。底色与字色取图的十字线标签色，跟价格轴上的标签是一套。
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

type Box = { left: number; top: number; right: number; bottom: number }

/**
 * 牌摆在哪（窗格内的 CSS 像素，左上角）：水平对着 anchor 的中线、左右不出窗格（各留 2px）；竖直先试 anchor 上方，再试下方，
 * 都压着 obstacles（盖在画布上的 DOM：宿主的图例、引擎自己的按钮）时，再试贴着压到的那块的上沿或下沿，挑离 anchor 最近、不压 anchor 的那处。
 * 哪里都压着就照旧：上方放得下放上方，不然放下方。
 */
export function placeTip(
  anchor: TipAnchor,
  size: { width: number; height: number },
  area: { width: number; height: number },
  obstacles: readonly Box[],
): { left: number; top: number } {
  const { width, height } = size
  const centre = (anchor.left + anchor.right) / 2
  const left = Math.max(2, Math.min(area.width - width - 2, centre - width / 2))
  const above = anchor.top - GAP - height
  const below = Math.min(area.height - height - 2, anchor.bottom + GAP)
  const clashes = (top: number) =>
    obstacles.some((box) => left < box.right && box.left < left + width && top < box.bottom && box.top < top + height)
  const fits = (top: number) => top >= 2 && top + height <= area.height - 2
  if (fits(above) && !clashes(above)) return { left, top: above }
  if (!clashes(below)) return { left, top: below }
  // 贴着挡住的那块上下：只要不压住 anchor 本身（标记还看得见）。
  const clear = (top: number) => top + height <= anchor.top - GAP || top >= anchor.bottom + GAP
  const beside = obstacles
    .filter((box) => left < box.right && box.left < left + width)
    .flatMap((box) => [box.top - GAP - height, box.bottom + GAP])
    .filter((top) => fits(top) && clear(top) && !clashes(top))
    .sort((a, b) => Math.abs(a - above) - Math.abs(b - above))
  if (beside.length > 0) return { left, top: beside[0] }
  return { left, top: above >= 2 ? above : below }
}

/**
 * 一行太宽、牌放不进窗格时折成几行（在设备像素里量）：优先在「 · 」后面断；带 tabular 的段（涨跌数字）整段不拆，
 * 也不跟它前面那几个字（「当日 」）分开。一块字自己就比可用宽还宽，再逐字断。续行往里缩 indent，看得出是上一行接下来的。
 */
export function wrapTipLine(
  line: readonly TipRun[],
  room: number,
  indent: number,
  measure: (run: TipRun) => number,
): { runs: TipRun[]; indent: boolean }[] {
  const width = (runs: readonly TipRun[]) => runs.reduce((sum, run) => sum + measure(run), 0)
  if (width(line) <= room) return [{ runs: [...line], indent: false }]
  // 能断开的块：每块是几段字，块与块之间可以换行。
  const blocks: TipRun[][] = []
  for (const run of line) {
    const last = blocks.at(-1)
    if (run.tabular) {
      if (last && !last.at(-1)!.text.endsWith(' · ')) last.push(run)
      else blocks.push([run])
      continue
    }
    for (const text of run.text.split(/(?<= · )/)) if (text) blocks.push([{ ...run, text }])
  }
  const rows: { runs: TipRun[]; indent: boolean }[] = []
  let row: TipRun[] = []
  let used = 0
  const limit = () => room - (rows.length > 0 ? indent : 0)
  const trim = (runs: TipRun[], end: 'start' | 'end') => {
    const at = end === 'start' ? 0 : runs.length - 1
    const run = runs[at]
    if (!run || run.tabular) return runs
    const copy = [...runs]
    copy[at] = { ...run, text: end === 'start' ? run.text.trimStart() : run.text.trimEnd() }
    return copy
  }
  const flush = () => {
    if (row.length === 0) return
    rows.push({ runs: trim(row, 'end'), indent: rows.length > 0 })
    row = []
    used = 0
  }
  for (const block of blocks) {
    const next = row.length === 0 ? trim(block, 'start') : block
    if (used + width(next) <= limit()) {
      row.push(...next)
      used += width(next)
      continue
    }
    flush()
    const alone = trim(block, 'start')
    if (width(alone) <= limit() || alone.length > 1 || alone[0].tabular) {
      row.push(...alone)
      used = width(alone)
      continue
    }
    // 逐字断：窄到一个字也放不下时，每行至少放一个字。
    const run = alone[0]
    let chunk = ''
    for (const char of run.text) {
      if (chunk && measure({ ...run, text: chunk + char }) > limit()) {
        row.push({ ...run, text: chunk })
        flush()
        chunk = char
      } else chunk += char
    }
    if (chunk) {
      row.push({ ...run, text: chunk })
      used = measure({ ...run, text: chunk })
    }
  }
  flush()
  return rows
}

/** 在 anchor（窗格内的 CSS 像素）旁画说明；支持换行与带颜色的段（Tooltip）。窗格窄时长行折行，牌永远在窗格里。 */
export function drawTip(scope: PrimitiveScope, anchor: TipAnchor, tip: Tooltip, avoidBars = false) {
  const { ctx, dpr, options } = scope
  const size = fontSize(options.font)
  const lineHeight = Math.round(size * 1.35)
  ctx.save()
  ctx.font = scaleFont(options.font, dpr)
  // 等宽数字的格宽：0–9 里最宽的那个（canvas 没有 font-variant-numeric，逐字排）。
  const cell = Math.max(...'0123456789'.split('').map((digit) => ctx.measureText(digit).width))
  const measure = (run: TipRun) => runWidth(ctx, run, cell)
  // 牌里能放字的宽（设备像素）：窗格宽减两边各 2px 的空、牌的内边距。续行缩进一个字号。
  const room = (scope.width - 4 - PAD_X * 2) * dpr
  const indent = size * dpr
  const rows = tipLines(tip).flatMap((line) => wrapTipLine(line, room, indent, measure))
  const rowWidth = (row: (typeof rows)[number]) =>
    row.runs.reduce((sum, run) => sum + measure(run), 0) + (row.indent ? indent : 0)
  const width = Math.max(...rows.map((row) => rowWidth(row) / dpr)) + PAD_X * 2
  const height = rows.length * lineHeight + PAD_Y * 2
  let obstacles = scope.legend ? [scope.legend, ...scope.covers] : scope.covers
  if (avoidBars && scope.bars.length) {
    const left = Math.max(2, Math.min(scope.width - width - 2, (anchor.left + anchor.right - width) / 2))
    const first = Math.max(0, Math.floor(scope.logicalAt(left)))
    const last = Math.min(scope.bars.length - 1, Math.ceil(scope.logicalAt(left + width)))
    let top = Infinity
    let bottom = -Infinity
    for (let i = first; i <= last; i++) {
      const { high, low } = scope.bars[i]
      top = Math.min(top, scope.y(high))
      bottom = Math.max(bottom, scope.y(low))
    }
    if (top <= bottom) obstacles = [...obstacles, { left, right: left + width, top, bottom }]
  }
  const { left, top } = placeTip(anchor, { width, height }, scope, obstacles)
  ctx.fillStyle = withAlpha(options.colors.crosshairLabel, 0.96)
  ctx.beginPath()
  ctx.roundRect(left * dpr, top * dpr, width * dpr, height * dpr, 3 * dpr)
  ctx.fill()
  ctx.textBaseline = 'middle'
  rows.forEach((row, index) => {
    let x = (left + PAD_X) * dpr + (row.indent ? indent : 0)
    const y = (top + PAD_Y + lineHeight * (index + 0.5)) * dpr
    for (const run of row.runs) {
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
