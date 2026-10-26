// SPDX-License-Identifier: AGPL-3.0-only
import { formatVolume } from '../model/format'
import type { MarkCell, MarkSegment, MarkShape, StudyMarks } from '../studies/types'
import { fontSize, px, scaleFont, type Ctx } from './canvas'
import { footprintGroup, footprintTick } from './footprint'
import type { Frame } from './frame'

// 指标在主图上的标注（StudyOutput.marks，照 ATAS 指标的 LineTillTouch、PriceSelectionValue、画的点）。价位格子涂在足迹的格子里、
// 数字之下，由足迹自己画（render/footprint.ts，这里按柱分好）；这里画别的：
// - 数框：跟足迹的行对齐（画成足迹时几个最小价位并一行，不然一行一个最小价位），可以往上下挪几行；宽是柱间距减 2px，什么图型都画。
//   框里的字照 ATAS 失衡比率的 GetFittingFont：放不下就缩小，小到 6px 还放不下就不写。
// - 水平线：从起点那根的中线画到终点那根的中线，没有终点画到图的右边；线宽按 CSS 像素。有字时字写在线上方、用线的颜色，
//   贴着起点左对齐或贴着终点右对齐（照 TradingView 枢轴点的标签）。
// - 斜线段（Pine 的 line.new，之字转向的腿）：两端各自按价格轴换算再连直线，对数轴上也是直的；首尾相接、同色同宽的连成一条路径。
// - 价格区间块（照 TradingView 缺口指标）：画在 K 线下面（drawRects，主图层在画 K 线之前调），从起点那根的中线到终点那根的中线。
// - 贴着右边的水平线（照 ATAS MaxLevels）：从图的右边往左画定长，字在线上方右对齐。
// - 点：圆点或方块，可以往上下挪几个像素（ATAS 的背离点在 K 线高低外 10px）。
// - 形状（Pine 的 plotshape、TradingView 的 K 线形态标签）：标签是带尖角的文字框，尖角指着 K 线的高点或低点；
//   别的形状画在高低点外，字写在形状再外面。同一根同一边的几个往外排。
// 只画看得见的那段；画布已平移到主图并裁剪。

/** 数框之间留的缝（CSS 像素），跟足迹的格子一样（render/footprint.ts）。 */
const FOOTPRINT_GAP = 2
/** 框里的字最小几 px（再小看不清，不写）；贴边线的字离图的右边几 px。 */
const MIN_TEXT = 6
const EDGE_TEXT_INSET = 4
/** 水平线上的字离线端几 px。 */
const LINE_TEXT_INSET = 2
/** 形状边长、离 K 线高低点的距离、同一根同一边相邻两个之间的缝、标签的左右内边距与尖角高（CSS 像素）。 */
const SHAPE_SIZE = 8
const SHAPE_GAP = 4
const SHAPE_STACK_GAP = 2
const LABEL_PAD = 4
const LABEL_TIP = 4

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

  // 同一根同一边已经排出去多远（CSS 像素）。
  const stacks = new Map<string, number>()
  for (const marks of list) {
    for (const shape of marks.shapes ?? []) if (visible(shape.index)) drawShape(ctx, frame, shape, stacks)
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
      const top = Math.round(y(line.price) - thick / 2)
      ctx.fillStyle = line.color
      ctx.fillRect(x0, top, Math.max(1, x1 - x0), thick)
      if (!line.text) continue
      const right = line.textSide === 'right'
      ctx.font = scaleFont(frame.options.font, dpr)
      ctx.textAlign = right ? 'right' : 'left'
      ctx.textBaseline = 'bottom'
      ctx.fillText(
        line.text,
        right ? x1 - px(LINE_TEXT_INSET, dpr) : x0 + px(LINE_TEXT_INSET, dpr),
        top - Math.round(dpr),
      )
    }
    // 首尾相接、同色同宽的几段连成一条路径（拐角是圆的，跟线类指标一样）。
    let tail: MarkSegment | null = null
    for (const segment of marks.segments ?? []) {
      if (Math.max(segment.from, segment.to) < extent.from - 1 || Math.min(segment.from, segment.to) > extent.to + 1) {
        if (tail) ctx.stroke()
        tail = null
        continue
      }
      const joined =
        tail !== null &&
        tail.to === segment.from &&
        tail.toPrice === segment.fromPrice &&
        tail.color === segment.color &&
        tail.width === segment.width
      if (!joined) {
        if (tail) ctx.stroke()
        ctx.strokeStyle = segment.color
        ctx.lineWidth = segment.width * dpr
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(time.xOf(segment.from) * dpr, y(segment.fromPrice))
      }
      ctx.lineTo(time.xOf(segment.to) * dpr, y(segment.toPrice))
      tail = segment
    }
    if (tail) ctx.stroke()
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

/** 价格区间块（marks.rects）：画在 K 线下面，跟看得见的那段没有交集的不画。 */
export function drawRects(ctx: Ctx, frame: Frame, list: readonly StudyMarks[], extent: { from: number; to: number }) {
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  for (const marks of list)
    for (const rect of marks.rects ?? []) {
      if (rect.from > extent.to + 1 || (rect.to !== null && rect.to < extent.from - 1)) continue
      const x0 = px(time.xOf(rect.from), dpr)
      const x1 = rect.to === null ? px(paneWidth, dpr) : px(time.xOf(rect.to), dpr)
      const a = Math.round(price.yOf(rect.high) * dpr)
      const b = Math.round(price.yOf(rect.low) * dpr)
      ctx.fillStyle = rect.color
      ctx.fillRect(x0, Math.min(a, b), Math.max(1, x1 - x0), Math.max(1, Math.abs(b - a)))
    }
}

function drawShape(ctx: Ctx, frame: Frame, shape: MarkShape, stacks: Map<string, number>) {
  const bar = frame.bars[shape.index]
  if (!bar) return
  const { dpr } = frame.layout
  const anchor =
    shape.position === 'above' ? bar.high : shape.position === 'below' ? bar.low : (shape.price ?? bar.close)
  // 往外的方向：above 往上（−1），below 往下（+1）；price 处居中，不排。
  const outward = shape.position === 'above' ? -1 : shape.position === 'below' ? 1 : 0
  const key = `${shape.index}:${shape.position}`
  const used = stacks.get(key) ?? 0
  const cx = frame.time.xOf(shape.index) * dpr
  const base = frame.price.yOf(anchor) + outward * (SHAPE_GAP + used)
  ctx.font = scaleFont(frame.options.font, dpr)
  const size = fontSize(frame.options.font)
  if (shape.shape === 'label') {
    const text = shape.text ?? ''
    const width = Math.max(size, ctx.measureText(text).width / dpr + LABEL_PAD * 2)
    const height = size + 4
    const tip = outward === 0 ? 0 : LABEL_TIP
    // 框的近端（靠 K 线那边）与远端。
    const near = base + outward * tip
    const far = near + (outward === 0 ? height / 2 : outward * height)
    const top = Math.min(near, far) - (outward === 0 ? height / 2 : 0)
    ctx.fillStyle = shape.color
    ctx.beginPath()
    ctx.roundRect(cx - (width / 2) * dpr, top * dpr, width * dpr, height * dpr, 2 * dpr)
    ctx.fill()
    if (tip > 0) {
      ctx.beginPath()
      ctx.moveTo(cx - tip * dpr, near * dpr)
      ctx.lineTo(cx, base * dpr)
      ctx.lineTo(cx + tip * dpr, near * dpr)
      ctx.closePath()
      ctx.fill()
    }
    if (text) {
      ctx.fillStyle = shape.textColor ?? '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, cx, (top + height / 2) * dpr)
    }
    stacks.set(key, used + tip + height + SHAPE_STACK_GAP)
    return
  }
  const half = SHAPE_SIZE / 2
  const cy = (base + outward * half) * dpr
  const r = half * dpr
  ctx.fillStyle = shape.color
  ctx.strokeStyle = shape.color
  ctx.lineWidth = Math.max(1, Math.round(1.5 * dpr))
  ctx.beginPath()
  switch (shape.shape) {
    case 'circle':
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fill()
      break
    case 'square':
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
      break
    case 'diamond':
      ctx.moveTo(cx, cy - r)
      ctx.lineTo(cx + r, cy)
      ctx.lineTo(cx, cy + r)
      ctx.lineTo(cx - r, cy)
      ctx.closePath()
      ctx.fill()
      break
    case 'cross':
      ctx.moveTo(cx - r, cy)
      ctx.lineTo(cx + r, cy)
      ctx.moveTo(cx, cy - r)
      ctx.lineTo(cx, cy + r)
      ctx.stroke()
      break
    case 'xcross':
      ctx.moveTo(cx - r, cy - r)
      ctx.lineTo(cx + r, cy + r)
      ctx.moveTo(cx + r, cy - r)
      ctx.lineTo(cx - r, cy + r)
      ctx.stroke()
      break
    case 'triangle-up':
    case 'arrow-up':
      ctx.moveTo(cx, cy - r)
      ctx.lineTo(cx + r, cy + r)
      ctx.lineTo(cx - r, cy + r)
      ctx.closePath()
      ctx.fill()
      break
    case 'triangle-down':
    case 'arrow-down':
      ctx.moveTo(cx, cy + r)
      ctx.lineTo(cx + r, cy - r)
      ctx.lineTo(cx - r, cy - r)
      ctx.closePath()
      ctx.fill()
      break
  }
  let extent = SHAPE_SIZE
  if (shape.text) {
    ctx.fillStyle = shape.textColor ?? shape.color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const away = outward === 0 ? 1 : outward
    ctx.fillText(shape.text, cx, (base + away * (SHAPE_SIZE + 2 + size / 2)) * dpr)
    extent += 2 + size
  }
  stacks.set(key, used + extent + SHAPE_STACK_GAP)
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
