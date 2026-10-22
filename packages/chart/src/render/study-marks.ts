// SPDX-License-Identifier: AGPL-3.0-only
import { formatVolume } from '../model/format'
import type { MarkCell, StudyMarks } from '../studies/types'
import { fontSize, px, scaleFont, type Ctx } from './canvas'
import { footprintGroup, footprintTick } from './footprint'
import type { Frame } from './frame'

// 指标在主图上的标注（StudyOutput.marks，照 ATAS 指标的 LineTillTouch、PriceSelectionValue、画的点）。价位格子涂在足迹的格子里、
// 数字之下，由足迹自己画（render/footprint.ts，这里按柱分好）；这里画别的：
// - 数框：跟足迹的行对齐（画成足迹时几个最小价位并一行，不然一行一个最小价位），可以往上下挪几行；宽是柱间距减 2px，什么图型都画。
//   框里的字照 ATAS 失衡比率的 GetFittingFont：放不下就缩小，小到 6px 还放不下就不写。
// - 水平线：从起点那根的中线画到终点那根的中线，没有终点画到图的右边；线宽按 CSS 像素。
// - 贴着右边的水平线（照 ATAS MaxLevels）：从图的右边往左画定长，字在线上方右对齐。
// - 点：圆点或方块，可以往上下挪几个像素（ATAS 的背离点在 K 线高低外 10px）。
// 只画看得见的那段；画布已平移到主图并裁剪。

/** 数框之间留的缝（CSS 像素），跟足迹的格子一样（render/footprint.ts）。 */
const FOOTPRINT_GAP = 2
/** 框里的字最小几 px（再小看不清，不写）；贴边线的字离图的右边几 px。 */
const MIN_TEXT = 6
const EDGE_TEXT_INSET = 4

export function drawMarks(ctx: Ctx, frame: Frame, list: readonly StudyMarks[], extent: { from: number; to: number }) {
  if (list.length === 0 || frame.bars.length === 0) return
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  const tick = footprintTick(frame)
  const footprint = frame.options.seriesType === 'footprint' && time.barSpacing >= frame.options.footprint.candleWidth
  const reference =
    frame.bars[Math.min(extent.to, frame.bars.length - 1)]?.close ?? frame.bars[frame.bars.length - 1].close
  const group = footprint ? footprintGroup(frame, tick, reference) : 1
  const width = Math.max(1, px(time.barSpacing - FOOTPRINT_GAP, dpr))
  const visible = (index: number) => index >= extent.from - 1 && index <= extent.to + 1
  const y = (value: number) => price.yOf(value) * dpr

  for (const marks of list) {
    for (const box of marks.boxes ?? []) {
      if (!visible(box.index)) continue
      // 一档从 0 价位起每 group 个最小价位一行（跟足迹的行一样），一行占 [起 − 半档, 起 + group − 半档]。
      const start = (Math.floor(Math.round(box.price / tick) / group) + (box.rows ?? 0)) * group
      const a = y((start - 0.5) * tick)
      const b = y((start + group - 0.5) * tick)
      const top = Math.round(Math.min(a, b))
      const height = Math.max(1, Math.round(Math.max(a, b)) - top)
      const left = px(time.xOf(box.index), dpr) - Math.floor(width / 2)
      ctx.fillStyle = box.color
      ctx.fillRect(left, top, width, height)
      if (!box.text) continue
      const size = fitText(ctx, frame.options.font, box.text, width - dpr * 2, height, dpr)
      if (size === null) continue
      ctx.font = scaleFont(frame.options.font.replace(/(\d+(?:\.\d+)?)px/, `${size}px`), dpr)
      ctx.fillStyle = box.textColor ?? frame.options.colors.text
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(box.text, left + width / 2, top + height / 2)
    }
    for (const line of marks.lines ?? []) {
      const end = line.to ?? Infinity
      if (line.from > extent.to + 1 || end < extent.from - 1) continue
      const x0 = px(time.xOf(line.from), dpr)
      const x1 = line.to === null ? px(paneWidth, dpr) : px(time.xOf(line.to), dpr)
      const thick = Math.max(1, Math.round(line.width * dpr))
      ctx.fillStyle = line.color
      ctx.fillRect(x0, Math.round(y(line.price) - thick / 2), Math.max(1, x1 - x0), thick)
    }
    for (const edge of marks.edges ?? []) {
      const right = px(paneWidth, dpr)
      const left = Math.max(0, px(paneWidth - edge.length, dpr))
      const thick = Math.max(1, Math.round(edge.width * dpr))
      const top = Math.round(y(edge.price) - thick / 2)
      ctx.fillStyle = edge.color
      ctx.fillRect(left, top, right - left, thick)
      const text = [edge.text, edge.value === undefined ? undefined : formatVolume(edge.value)]
        .filter(Boolean)
        .join(' ')
      if (!text) continue
      ctx.font = scaleFont(frame.options.font, dpr)
      ctx.fillStyle = edge.textColor ?? frame.options.colors.text
      ctx.textAlign = 'right'
      ctx.textBaseline = 'bottom'
      ctx.fillText(text, px(paneWidth - EDGE_TEXT_INSET - (edge.textOffset ?? 0), dpr), top - Math.round(dpr))
    }
    for (const dot of marks.dots ?? []) {
      if (!visible(dot.index)) continue
      const cx = px(time.xOf(dot.index), dpr)
      const cy = y(dot.price) + (dot.offset ?? 0) * dpr
      const size = dot.size * dpr
      ctx.fillStyle = dot.color
      if (dot.shape === 'square')
        ctx.fillRect(Math.round(cx - size / 2), Math.round(cy - size / 2), Math.round(size), Math.round(size))
      else {
        ctx.beginPath()
        ctx.arc(cx, cy, size / 2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
}

/** 价位格子按柱的序号分好，交给足迹画（足迹画在格子底色之上、数字之下）；没有时 undefined。 */
export function cellsByBar(list: readonly StudyMarks[]): Map<number, MarkCell[]> | undefined {
  let map: Map<number, MarkCell[]> | undefined
  for (const marks of list) {
    for (const cell of marks.cells ?? []) {
      map ??= new Map()
      const at = map.get(cell.index)
      if (at) at.push(cell)
      else map.set(cell.index, [cell])
    }
  }
  return map
}

/** 框里的字用多大（CSS px）：不超过图表字号与格子高，宽放得下；小于 MIN_TEXT 时 null（不写）。width、height 是设备像素。 */
function fitText(ctx: Ctx, font: string, text: string, width: number, height: number, dpr: number): number | null {
  const base = fontSize(font)
  ctx.font = scaleFont(font, dpr)
  const measured = ctx.measureText(text).width
  const size = Math.floor(Math.min(base, height / dpr, measured > 0 ? (base * width) / measured : base))
  return size >= MIN_TEXT ? size : null
}

/** 贴着右边的水平线在价格轴上的标签（axis 为真的）。 */
export function edgeLabels(list: readonly StudyMarks[]): { price: number; color: string }[] {
  return list.flatMap((marks) =>
    (marks.edges ?? []).filter((edge) => edge.axis).map((edge) => ({ price: edge.price, color: edge.color })),
  )
}

/** K 线涂色（照 ATAS 的 PaintBars）：后挂的指标盖前面的；都没给时 undefined（不涂）。 */
export function barPaint(list: readonly StudyMarks[]): ((index: number) => string | null | undefined) | undefined {
  const colors = list.map((marks) => marks.barColors).filter((item): item is (string | null)[] => item !== undefined)
  if (colors.length === 0) return undefined
  return (index) => {
    for (let k = colors.length - 1; k >= 0; k--) {
      const color = colors[k][index]
      if (color) return color
    }
    return null
  }
}
