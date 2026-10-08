import type { StudyMarks } from '../studies/types'
import { px, scaleFont, type Ctx } from './canvas'
import { footprintGroup, footprintTick } from './footprint'
import { barWidth, type Frame } from './frame'

// 指标在主图上的标注（StudyOutput.marks，照 ATAS 指标的 LineTillTouch、PriceSelectionValue、画的点）：
// - 价位格子：一档的上下边按价格轴；一档是一个最小价位，画成足迹时跟足迹的行对齐（几个最小价位并一行时整行涂）。宽是柱宽，
//   足迹里是格子宽（柱间距减 2px）；bid 只涂左半、ask 只涂右半。
// - 水平线：从起点那根的中线画到终点那根的中线，没有终点画到图的右边；线宽按 CSS 像素。
// - 点：圆点或方块，可以往上下挪几个像素（ATAS 的背离点在 K 线高低外 10px）。
// 只画看得见的那段；画布已平移到主图并裁剪。

/** 足迹里格子与格子之间留的缝（CSS 像素），跟 render/footprint.ts 一样。 */
const FOOTPRINT_GAP = 2

export function drawMarks(ctx: Ctx, frame: Frame, list: readonly StudyMarks[], extent: { from: number; to: number }) {
  if (list.length === 0 || frame.bars.length === 0) return
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  const tick = footprintTick(frame)
  const footprint = frame.options.seriesType === 'footprint' && time.barSpacing >= frame.options.footprint.candleWidth
  const reference = frame.bars[Math.min(extent.to, frame.bars.length - 1)]?.close ?? frame.bars[frame.bars.length - 1].close
  const group = footprint ? footprintGroup(frame, tick, reference) : 1
  const width = footprint ? Math.max(1, px(time.barSpacing - FOOTPRINT_GAP, dpr)) : barWidth(frame)
  const visible = (index: number) => index >= extent.from - 1 && index <= extent.to + 1
  const y = (value: number) => price.yOf(value) * dpr

  for (const marks of list) {
    for (const cell of marks.cells ?? []) {
      if (!visible(cell.index)) continue
      // 一档从 0 价位起每 group 个最小价位一行（跟足迹的行一样），一行占 [起 − 半档, 起 + group − 半档]。
      const start = Math.floor(Math.round(cell.price / tick) / group) * group
      const a = y((start - 0.5) * tick)
      const b = y((start + group - 0.5) * tick)
      const top = Math.round(Math.min(a, b))
      const height = Math.max(1, Math.round(Math.max(a, b)) - top)
      const left = px(time.xOf(cell.index), dpr) - Math.floor(width / 2)
      const half = Math.floor(width / 2)
      const [x, w] = cell.side === 'bid' ? [left, half] : cell.side === 'ask' ? [left + half, width - half] : [left, width]
      ctx.fillStyle = cell.color
      ctx.fillRect(x, top, w, height)
      if (cell.text) {
        ctx.font = scaleFont(frame.options.font, dpr)
        ctx.fillStyle = cell.textColor ?? frame.options.colors.text
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(cell.text, x + w / 2, top + height / 2)
      }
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
    for (const dot of marks.dots ?? []) {
      if (!visible(dot.index)) continue
      const cx = px(time.xOf(dot.index), dpr)
      const cy = y(dot.price) + (dot.offset ?? 0) * dpr
      const size = dot.size * dpr
      ctx.fillStyle = dot.color
      if (dot.shape === 'square') ctx.fillRect(Math.round(cx - size / 2), Math.round(cy - size / 2), Math.round(size), Math.round(size))
      else {
        ctx.beginPath()
        ctx.arc(cx, cy, size / 2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
}

/** K 线涂色（照 ATAS 的 PaintBars）：后挂的指标盖前面的；都没给时 undefined（不涂）。 */
export function barPaint(list: readonly StudyMarks[]): ((index: number) => string | null | undefined) | undefined {
  const colors = list.map((marks) => marks.barColors).filter((item): item is (string | null)[] => item !== undefined)
  if (colors.length === 0) return undefined
  return (index) => {
    for (let k = colors.length - 1; k >= 0; k--) { const color = colors[k][index]; if (color) return color }
    return null
  }
}
