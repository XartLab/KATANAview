// SPDX-License-Identifier: AGPL-3.0-only
import { formatVolume } from '../model/format'
import type { MarkBubble, MarkCell, MarkLine, MarkRect, MarkSegment, MarkShape, StudyMarks } from '../studies/types'
import { fontSize, px, scaleFont, withAlpha, type Ctx } from './canvas'
import { footprintGroup, footprintTick } from './footprint'
import type { Frame } from './frame'
import { labelsShown } from './label-collapse'
import { BUBBLE_TEXT, drawBubble, setBubbleStyle } from './order-flow'

// 指标在主图上的标注（StudyOutput.marks，照 ATAS 指标的 LineTillTouch、PriceSelectionValue、画的点）。价位格子涂在足迹的格子里、
// 数字之下，由足迹自己画（render/footprint.ts，这里按柱分好）；这里画别的：
// - 数框：跟足迹的行对齐（画成足迹时几个最小价位并一行，不然一行一个最小价位），可以往上下挪几行；宽是柱间距减 2px，什么图型都画。
//   框里的字照 ATAS 失衡比率的 GetFittingFont：放不下就缩小，小到 6px 还放不下就不写。
// - 固定像素的格（照 ATAS Spread Volumes）：从最后一根柱往左一格一格排，宽与最小高按 CSS 像素，跟柱距、时间无关。
// - 水平线：从起点那根的中线画到终点那根的中线，没有终点画到图的右边；线宽按 CSS 像素。有字时字写在线上方、用线的颜色，
//   贴着起点左对齐或贴着终点右对齐（照 TradingView 枢轴点的标签）。
// - 区间框（Pine 的 box.new、OpenMarket wrun 的 box()）：从起点那根的左沿到终点那根的右沿（没有终点到图的右边），先填色再描边，
//   框里的字跟数框一样放不下就缩小、小到 6px 不写。
// - 线段（Pine 的 line.new、OpenMarket wrun 的 segment()）：两根的中线、各自价格处之间的直线，可以从右边那个点顺着延伸到图的右边。
// - below 的区间框（照 TradingView 缺口指标）：画在 K 线下面（drawRects，主图层在画 K 线之前调），别的区间框在这里画在 K 线上面。
// - 贴着右边的水平线（照 ATAS MaxLevels）：从图的右边往左画定长，字在线上方右对齐。
// - 气泡（大单）：圆，直径由指标定，画法跟 Order Flow 图型的大圆共用（render/order-flow.ts 的 drawBubble）。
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
/** 区间框的字左右对齐时离框边几 px。 */
const RECT_TEXT_INSET = 4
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
  // 脚本的标签可以放在最后一根之后（目标价的字）：看到了最后一根就一起画，画布会裁掉出界的。
  const shown = (index: number) =>
    index >= extent.from - 1 && (index <= extent.to + 1 || extent.to >= frame.bars.length - 1)
  const y = (value: number) => price.yOf(value) * dpr

  // 同一根同一边已经排出去多远（CSS 像素）。
  const stacks = new Map<string, number>()
  const captions: { left: number; right: number; top: number; bottom: number; text: string }[] = []
  for (const marks of list) {
    for (const rect of marks.rects ?? []) {
      if (rect.below && !rect.textTop) continue
      const end = rect.to ?? Infinity
      if (time.xOf(rect.from) > paneWidth + time.barSpacing || end < extent.from - 1) continue
      if (!rect.below) drawRect(ctx, frame, rect)
      if (rect.textTop && rect.text) {
        const text = (rect.textId && frame.options.localization.labels?.(rect.textId)) || rect.text
        ctx.font = scaleFont(frame.options.font, dpr)
        const w = Math.ceil(ctx.measureText(text).width) + 2 * RECT_TEXT_INSET * dpr
        const h = px(fontSize(frame.options.font) + 4, dpr)
        const start = px(time.xOf(rect.from) - time.barSpacing / 2, dpr)
        const stop = rect.to === null ? px(paneWidth, dpr) : px(time.xOf(rect.to) + time.barSpacing / 2, dpr)
        const left = Math.min(
          px(paneWidth, dpr) - w,
          Math.max(0, rect.textAlign === 'left' ? start : (start + stop - w) / 2),
        )
        const top = Math.round(Math.min(y(rect.top), y(rect.bottom))) - h
        if (stop > 0 && start < paneWidth * dpr && top >= 0 && top < frame.layout.paneHeight * dpr)
          captions.push({ left, top, right: left + w, bottom: top + h, text })
      }
    }
    for (const shape of marks.shapes ?? []) if (shown(shape.index)) drawShape(ctx, frame, shape, stacks)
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
    for (const slot of marks.slots ?? []) {
      const left = time.xOf(frame.bars.length - 1) - slot.offset - slot.slot * (slot.width + slot.gap)
      if (left + slot.width < 0 || left > paneWidth) continue
      // 跟数框一样占 price 所在的那一行。
      const start = Math.floor(Math.round(slot.price / tick) / group) * group
      const a = y((start - 0.5) * tick)
      const b = y((start + group - 0.5) * tick)
      let top = Math.min(a, b)
      let bottom = Math.max(a, b)
      const least = slot.minHeight * dpr
      if (bottom - top < least) {
        if (slot.grow === 'up') top = bottom - least
        else bottom = top + least
      }
      const x0 = px(left, dpr)
      const width = Math.max(1, px(slot.width, dpr))
      const y0 = Math.round(top)
      const height = Math.max(1, Math.round(bottom) - y0)
      ctx.fillStyle = slot.color
      ctx.fillRect(x0, y0, width, height)
      const text = formatVolume(slot.value)
      const size = fitText(ctx, frame.options.font, text, width - dpr * 2, height, dpr)
      if (size === null) continue
      ctx.font = scaleFont(frame.options.font.replace(/(\d+(?:\.\d+)?)px/, `${size}px`), dpr)
      ctx.fillStyle = slot.textColor ?? frame.options.colors.text
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x0 + width / 2, y0 + height / 2)
    }
    for (const line of marks.lines ?? []) {
      const end = line.to ?? Infinity
      if (line.from > extent.to + 1 || end < extent.from - 1) continue
      const x0 = px(time.xOf(line.from), dpr)
      const x1 = line.to === null ? px(paneWidth, dpr) : px(time.xOf(line.to), dpr)
      const thick = Math.max(1, Math.round(line.width * dpr))
      const top = Math.round(y(line.price) - thick / 2)
      ctx.fillStyle = line.color
      if (!line.dash) ctx.fillRect(x0, top, Math.max(1, x1 - x0), thick)
      else {
        // 虚线：划长 6 倍线宽、点线 1 倍线宽，缝都是 3 倍线宽（至少 2px）。
        const dash = line.dash === 'dashed' ? thick * 6 : thick
        const step = dash + Math.max(thick * 3, 2 * dpr)
        // 只画视口里的段（#1079）：起点在视口左边很远时（秒线、一天几万根柱再放大）从 x0 一段段画会有上百万次 fillRect，几乎全在屏外。
        // 从视口左边界前最近的那一段起画，保持虚线相位（每段的 x 跟从 x0 画起时一样）；画到线的终点或视口右边界为止。
        const start = x0 + Math.max(0, Math.floor((0 - x0) / step)) * step
        const stop = Math.min(x1, px(paneWidth, dpr))
        for (let at = start; at < stop; at += step) ctx.fillRect(at, top, Math.max(1, Math.min(dash, x1 - at)), thick)
      }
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
    for (const segment of marks.segments ?? []) drawSegment(ctx, frame, segment, extent)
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
    const shownBubbles = (marks.bubbles ?? []).filter((bubble) => visible(bubble.index))
    const bubbles = footprint ? shownBubbles.filter((bubble) => !bubble.row) : shownBubbles
    if (footprint)
      for (const bubble of shownBubbles) {
        if (!bubble.row) continue
        const box = rowBox(frame, bubble.index, bubble.row)
        const line = Math.max(1, Math.round(2 * dpr))
        ctx.strokeStyle = bubble.color
        ctx.lineWidth = line
        ctx.strokeRect(
          Math.round(box.left * dpr) + line / 2,
          Math.round(box.top * dpr) + line / 2,
          Math.max(line, Math.round((box.right - box.left) * dpr) - line),
          Math.max(line, Math.round((box.bottom - box.top) * dpr) - line),
        )
      }
    if (bubbles.length > 0) {
      setBubbleStyle(ctx, frame)
      // 大的先画，小的叠在上面。先画完所有的圆，再统一写字（#1132）：边画圆边写字时，后画的圆会盖住前面气泡里的数字。
      const placed = [...bubbles]
        .sort((a, b) => b.size - a.size)
        .map((bubble) => {
          const size = bubble.size * dpr
          const text = bubble.value === undefined ? undefined : formatVolume(bubble.value)
          const width = text === undefined ? 0 : ctx.measureText(text).width
          return {
            cx: px(time.xOf(bubble.index), dpr) + ((bubble.shift ?? 0) * size) / 2,
            cy: y(bubble.price),
            size,
            fill: bubble.color,
            // 写不进圆里的字不写（照原来）。
            text: text !== undefined && width <= size ? text : undefined,
            width,
          }
        })
      for (const bubble of placed) drawBubble(ctx, { ...bubble, square: false, text: undefined })
      // 字跟别的气泡的字相交就都不写（label-collapse.ts，#1124 的规则）；字盖在别的圆上照写，字在最上层。
      const height = fontSize(ctx.font)
      const shown = labelsShown(
        placed.map((bubble) =>
          bubble.text === undefined
            ? null
            : {
                left: bubble.cx - bubble.width / 2,
                right: bubble.cx + bubble.width / 2,
                top: bubble.cy - height / 2,
                bottom: bubble.cy + height / 2,
              },
        ),
      )
      ctx.fillStyle = BUBBLE_TEXT
      placed.forEach((bubble, index) => {
        if (shown[index] && bubble.text !== undefined) ctx.fillText(bubble.text, bubble.cx, bubble.cy)
      })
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
  if (captions.length) {
    const shown = labelsShown(captions)
    const background = withAlpha(frame.options.colors.background, 0.86)
    ctx.font = scaleFont(frame.options.font, dpr)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    captions.forEach(({ left, top, right, bottom, text }, index) => {
      if (!shown[index]) return
      ctx.fillStyle = background
      ctx.fillRect(left, top, right - left, bottom - top)
      ctx.fillStyle = frame.options.colors.text
      ctx.fillText(text, left + RECT_TEXT_INSET * dpr, (top + bottom) / 2)
    })
  }
}

/** 足迹里一格价位的框（CSS 像素，窗格内）：宽跟足迹的格子一样，高至少 4px。 */
function rowBox(frame: Frame, index: number, row: NonNullable<MarkBubble['row']>): ShapePlacement['box'] {
  const cx = frame.time.xOf(index)
  const half = Math.max(1, frame.time.barSpacing - FOOTPRINT_GAP) / 2
  const [a, b] = [frame.price.yOf(row.low), frame.price.yOf(row.high)]
  const middle = (a + b) / 2
  const reach = Math.max(2, Math.abs(a - b) / 2)
  return { left: cx - half, right: cx + half, top: middle - reach, bottom: middle + reach }
}

function drawRect(ctx: Ctx, frame: Frame, rect: MarkRect) {
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  const half = time.barSpacing / 2
  const left = px(time.xOf(rect.from) - half, dpr)
  const right = rect.to === null ? px(paneWidth, dpr) : px(time.xOf(rect.to) + half, dpr)
  const a = price.yOf(rect.top) * dpr
  const b = price.yOf(rect.bottom) * dpr
  const top = Math.round(Math.min(a, b))
  const width = Math.max(1, right - left)
  const height = Math.max(1, Math.round(Math.max(a, b)) - top)
  if (rect.fill) {
    ctx.fillStyle = rect.fill
    ctx.fillRect(left, top, width, height)
  }
  if (rect.border) {
    const line = Math.max(1, Math.round((rect.borderWidth ?? 1) * dpr))
    // 描边画在框里面，奇数线宽对齐到半像素才不糊。
    const inset = line / 2
    ctx.strokeStyle = rect.border
    ctx.lineWidth = line
    ctx.setLineDash(rect.dashed ? [2 * line, 3 * line] : [])
    ctx.strokeRect(left + inset, top + inset, Math.max(0, width - line), Math.max(0, height - line))
    ctx.setLineDash([])
  }
  if (!rect.text || rect.textTop) return
  const align = rect.textAlign ?? 'center'
  const inset = RECT_TEXT_INSET * dpr
  const size = fitText(ctx, frame.options.font, rect.text, width - inset * 2, height, dpr)
  if (size === null) return
  ctx.font = scaleFont(frame.options.font.replace(/(\d+(?:\.\d+)?)px/, `${size}px`), dpr)
  ctx.fillStyle = rect.textColor ?? frame.options.colors.text
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  const x = align === 'left' ? left + inset : align === 'right' ? left + width - inset : left + width / 2
  ctx.fillText(rect.text, x, top + height / 2)
}

function drawSegment(ctx: Ctx, frame: Frame, segment: MarkSegment, extent: { from: number; to: number }) {
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  // a 是左边那个点，b 是右边那个点；延伸从 b 往右。
  const [a, b] = segment.from.index <= segment.to.index ? [segment.from, segment.to] : [segment.to, segment.from]
  const sloped = b.index > a.index
  const right = sloped && (segment.extend === 'right' || segment.extend === 'both')
  const left = sloped && (segment.extend === 'left' || segment.extend === 'both')
  // 右边按像素裁：脚本能把整条线画在最后一根之后的留白里，extent 只到最后一根。
  if ((!left && time.xOf(a.index) > paneWidth) || (!right && b.index < extent.from - 1)) return
  let x0 = time.xOf(a.index) * dpr
  let y0 = price.yOf(a.price) * dpr
  let x1 = time.xOf(b.index) * dpr
  let y1 = price.yOf(b.price) * dpr
  const slope = sloped ? (y1 - y0) / (x1 - x0) : 0
  if (right && paneWidth * dpr > x1) {
    y1 += slope * (paneWidth * dpr - x1)
    x1 = paneWidth * dpr
  }
  if (left && x0 > 0) {
    y0 -= slope * x0
    x0 = 0
  }
  const line = Math.max(1, Math.round(segment.width * dpr))
  ctx.strokeStyle = segment.color
  ctx.lineWidth = line
  ctx.setLineDash(segment.dashed ? [2 * line, 3 * line] : segment.dotted ? [line, 2 * line] : [])
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.lineTo(x1, y1)
  ctx.stroke()
  ctx.setLineDash([])
}

/** below 的区间框（marks.rects）：画在 K 线下面，跟看得见的那段没有交集的不画。 */
export function drawRects(ctx: Ctx, frame: Frame, list: readonly StudyMarks[], extent: { from: number; to: number }) {
  for (const marks of list)
    for (const rect of marks.rects ?? []) {
      const off = frame.time.xOf(rect.from) > frame.layout.paneWidth + frame.time.barSpacing
      if (!rect.below || off || (rect.to !== null && rect.to < extent.from - 1)) continue
      drawRect(ctx, frame, rect)
    }
}

/** 一个形状标注摆在哪（CSS 像素）：box 是整块（形状连字）的外框，命中测试与悬停提示用；stack 是画完后同一根同一边已排出去的距离。 */
type ShapePlacement = {
  cx: number
  base: number
  outward: number
  size: number
  box: { left: number; top: number; right: number; bottom: number }
  label?: { width: number; height: number; top: number; near: number; tip: number }
  lines: string[]
  stack: number
  key: string
}

/** 按同一根同一边往外排的规则，算出一个形状标注的位置；ctx 的字体要先设好（标签的宽度量字）。 */
function placeShape(ctx: Ctx, frame: Frame, shape: MarkShape, stacks: Map<string, number>): ShapePlacement | null {
  const bar = frame.bars[shape.index]
  const { dpr } = frame.layout
  const anchor =
    shape.position === 'above' ? bar?.high : shape.position === 'below' ? bar?.low : (shape.price ?? bar?.close)
  if (anchor === undefined) return null
  // 往外的方向：above 往上（−1），below 往下（+1）；price 处居中，不排。
  const outward = shape.position === 'above' ? -1 : shape.position === 'below' ? 1 : 0
  const lines = shape.text?.split('\n') ?? []
  const textWidth = () => Math.max(0, ...lines.map((line) => ctx.measureText(line).width / dpr))
  const key = `${shape.index}:${shape.position}`
  const used = stacks.get(key) ?? 0
  const cxCss = frame.time.xOf(shape.index)
  const base = frame.price.yOf(anchor) + outward * (SHAPE_GAP + used)
  const size = fontSize(frame.options.font)
  if (shape.shape === 'label' && shape.tip) {
    // 脚本钉在价位上的标签：尖角正好落在价上，不跟别的排队。
    const width = Math.max(size, textWidth() + LABEL_PAD * 2)
    const height = Math.max(1, lines.length) * size + 4
    const y = frame.price.yOf(anchor)
    const side = shape.tip === 'left' ? 1 : shape.tip === 'right' ? -1 : 0
    const above = shape.tip === 'down' ? -1 : shape.tip === 'up' ? 1 : 0
    const cx = cxCss + side * (LABEL_TIP + width / 2)
    const near = y + above * LABEL_TIP
    const top = above < 0 ? near - height : above > 0 ? near : y - height / 2
    return {
      cx,
      base: y,
      outward: above,
      size,
      lines,
      label: { width, height, top, near, tip: above ? LABEL_TIP : 0 },
      box: { left: cx - width / 2, right: cx + width / 2, top: Math.min(top, y), bottom: Math.max(top + height, y) },
      stack: used,
      key,
    }
  }
  if (shape.shape === 'text') {
    const height = Math.max(1, lines.length) * size
    const width = textWidth()
    const top = base - (outward < 0 ? height : outward > 0 ? 0 : height / 2)
    return {
      cx: cxCss,
      base,
      outward,
      size,
      lines,
      box: { left: cxCss - width / 2, right: cxCss + width / 2, top, bottom: top + height },
      stack: used + height + SHAPE_STACK_GAP,
      key,
    }
  }
  if (shape.shape === 'label') {
    const width = Math.max(size, textWidth() + LABEL_PAD * 2)
    const height = Math.max(1, lines.length) * size + 4
    const tip = outward === 0 ? 0 : LABEL_TIP
    // 框的近端（靠 K 线那边）与远端。
    const near = base + outward * tip
    const far = near + (outward === 0 ? height / 2 : outward * height)
    const top = Math.min(near, far) - (outward === 0 ? height / 2 : 0)
    return {
      cx: cxCss,
      base,
      outward,
      size,
      lines,
      label: { width, height, top, near, tip },
      box: {
        left: cxCss - width / 2,
        right: cxCss + width / 2,
        top: outward === 0 ? top : Math.min(top, base),
        bottom: outward === 0 ? top + height : Math.max(top + height, base),
      },
      stack: used + tip + height + SHAPE_STACK_GAP,
      key,
    }
  }
  const half = SHAPE_SIZE / 2
  const cy = base + outward * half
  let extent = SHAPE_SIZE
  let top = cy - half
  let bottom = cy + half
  let reach = half
  if (shape.text) {
    const away = outward === 0 ? 1 : outward
    const textY = base + away * (SHAPE_SIZE + 2 + size / 2)
    top = Math.min(top, textY - size / 2)
    bottom = Math.max(bottom, textY + size / 2)
    reach = Math.max(reach, textWidth() / 2)
    extent += 2 + size
  }
  return {
    cx: cxCss,
    base,
    outward,
    size,
    lines,
    box: { left: cxCss - reach, right: cxCss + reach, top, bottom },
    stack: used + extent + SHAPE_STACK_GAP,
    key,
  }
}

/**
 * 这一帧里每个可见形状标注的外框（CSS 像素，窗格内）；owner 是给标注的那个指标（编号照传回）。排布与 drawMarks 同一套：
 * 同一根同一边往外排，按 owners 的先后。命中测试与悬停提示用；看不见的那几根不算、不量字。
 */
export function shapeBoxes<K>(
  ctx: Ctx,
  frame: Frame,
  owners: readonly { owner: K; marks: StudyMarks }[],
  extent: { from: number; to: number },
): { owner: K; shape: MarkShape; box: ShapePlacement['box'] }[] {
  const out: { owner: K; shape: MarkShape; box: ShapePlacement['box'] }[] = []
  const stacks = new Map<string, number>()
  ctx.font = scaleFont(frame.options.font, frame.layout.dpr)
  for (const { owner, marks } of owners)
    for (const shape of marks.shapes ?? []) {
      if (shape.index < extent.from - 1 || shape.index > extent.to + 1) continue
      const placed = placeShape(ctx, frame, shape, stacks)
      if (!placed) continue
      stacks.set(placed.key, placed.stack)
      out.push({ owner, shape, box: placed.box })
    }
  return out
}

/** 这一帧里每个可见的、给了 id 的气泡的外框（CSS 像素，窗格内），大的在前、小的在后（跟画的先后一样）；owner 同 shapeBoxes。 */
export function bubbleBoxes<K>(
  frame: Frame,
  owners: readonly { owner: K; marks: StudyMarks }[],
  extent: { from: number; to: number },
): { owner: K; bubble: MarkBubble; box: ShapePlacement['box'] }[] {
  const footprint =
    frame.options.seriesType === 'footprint' && frame.time.barSpacing >= frame.options.footprint.candleWidth
  return owners.flatMap(({ owner, marks }) =>
    (marks.bubbles ?? [])
      .filter((item) => item.id !== undefined && item.index >= extent.from - 1 && item.index <= extent.to + 1)
      .sort((a, b) => b.size - a.size)
      .map((bubble) => {
        if (footprint && bubble.row) return { owner, bubble, box: rowBox(frame, bubble.index, bubble.row) }
        const half = bubble.size / 2
        const cx = frame.time.xOf(bubble.index) + (bubble.shift ?? 0) * half
        const cy = frame.price.yOf(bubble.price)
        return { owner, bubble, box: { left: cx - half, right: cx + half, top: cy - half, bottom: cy + half } }
      }),
  )
}

/** 水平线的命中带上下各几 CSS 像素。 */
const LINE_HIT_SLOP = 3

/**
 * 这一帧里每条可见的、给了 id 的水平线的命中带（CSS 像素，窗格内）：从起点那根的中线到终点那根的中线（没有终点到图的右边），
 * 竖向是线所在的价上下各 LINE_HIT_SLOP。owner 同 shapeBoxes；价在视口外（量出来不在窗格里）的不算。
 */
export function lineBoxes<K>(
  frame: Frame,
  owners: readonly { owner: K; marks: StudyMarks }[],
  extent: { from: number; to: number },
  height: number,
): { owner: K; line: MarkLine; box: ShapePlacement['box'] }[] {
  const out: { owner: K; line: MarkLine; box: ShapePlacement['box'] }[] = []
  for (const { owner, marks } of owners)
    for (const line of marks.lines ?? []) {
      if (line.id === undefined) continue
      const end = line.to ?? Infinity
      if (line.from > extent.to + 1 || end < extent.from - 1) continue
      const y = frame.price.yOf(line.price)
      if (!Number.isFinite(y) || y < -LINE_HIT_SLOP || y > height + LINE_HIT_SLOP) continue
      const left = Math.max(0, frame.time.xOf(line.from))
      const right = line.to === null ? frame.layout.paneWidth : frame.time.xOf(line.to)
      out.push({ owner, line, box: { left, right, top: y - LINE_HIT_SLOP, bottom: y + LINE_HIT_SLOP } })
    }
  return out
}

/** 标签里的字（可以多行），整块竖直居中在 middle（CSS 像素）。 */
function fillLines(ctx: Ctx, placed: ShapePlacement, color: string, middle: number, dpr: number) {
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  placed.lines.forEach((line, row) => {
    const y = middle + (row - (placed.lines.length - 1) / 2) * placed.size
    ctx.fillText(line, placed.cx * dpr, y * dpr)
  })
}

function drawShape(ctx: Ctx, frame: Frame, shape: MarkShape, stacks: Map<string, number>) {
  const { dpr } = frame.layout
  ctx.font = scaleFont(frame.options.font, dpr)
  const placed = placeShape(ctx, frame, shape, stacks)
  if (!placed) return
  const { outward, base, size, label } = placed
  const cx = placed.cx * dpr
  if (label) {
    const { width, height, top, near, tip } = label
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
    } else if (shape.tip === 'left' || shape.tip === 'right') {
      const point = shape.tip === 'left' ? cx - (width / 2 + LABEL_TIP) * dpr : cx + (width / 2 + LABEL_TIP) * dpr
      const edge = shape.tip === 'left' ? cx - (width / 2) * dpr : cx + (width / 2) * dpr
      ctx.beginPath()
      ctx.moveTo(edge, (base - LABEL_TIP) * dpr)
      ctx.lineTo(point, base * dpr)
      ctx.lineTo(edge, (base + LABEL_TIP) * dpr)
      ctx.closePath()
      ctx.fill()
    }
    fillLines(ctx, placed, shape.textColor ?? '#ffffff', top + height / 2, dpr)
    stacks.set(placed.key, placed.stack)
    return
  }
  if (shape.shape === 'text') {
    fillLines(ctx, placed, shape.textColor ?? shape.color, (placed.box.top + placed.box.bottom) / 2, dpr)
    stacks.set(placed.key, placed.stack)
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
  if (shape.text) {
    ctx.fillStyle = shape.textColor ?? shape.color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const away = outward === 0 ? 1 : outward
    ctx.fillText(shape.text, cx, (base + away * (SHAPE_SIZE + 2 + size / 2)) * dpr)
  }
  stacks.set(placed.key, placed.stack)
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
