// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyShapeBox } from '../primitives/primitive'
import type {
  StudyGridTable,
  StudyGridTableCell,
  StudyGridTablePosition,
  StudyLabel,
  StudyTextSize,
} from '../studies/types'
import { fontSize, px, type Ctx } from './canvas'
import type { Frame, PaneView } from './frame'

// 脚本绘图对象渲染：Pine 的 label.new（坐标标注，支持 21 种样式、多行文本、yloc、文字对齐与字号）与
// table.new（九宫格停靠网格表，支持背景、边框、外框、行列合并、百分比尺寸与单元格对齐）。
// 主图（overlay 或 force_overlay）与副图（窗格本地）共用这套画法：画布已平移并裁剪到当前窗格。

const BAR_GAP = 4
const LABEL_PAD_X = 6
const LABEL_PAD_Y = 4
const LABEL_TIP = 5
const LABEL_CORNER_TIP = 6
const LABEL_RADIUS = 3
const TABLE_INSET = 8
const TABLE_STACK_GAP = 6
const CELL_PAD_X = 6
const CELL_PAD_Y = 4

type Box = { left: number; top: number; right: number; bottom: number }

const hiddenColor = (color: string | null | undefined): boolean =>
  color === null || color === undefined || color === '' || color === 'transparent' || /^#[0-9a-f]{6}00$/i.test(color)

function resolveSize(baseFont: string, size?: StudyTextSize): number {
  const base = fontSize(baseFont)
  if (typeof size === 'number' && Number.isFinite(size)) return Math.max(8, Math.min(48, size))
  switch (size) {
    case 'tiny':
      return Math.max(8, Math.round(base * 0.75))
    case 'small':
      return Math.max(9, Math.round(base * 0.9))
    case 'large':
      return Math.round(base * 1.25)
    case 'huge':
      return Math.round(base * 1.6)
    default:
      return base
  }
}

function scaledFont(baseFont: string, sizeCss: number, dpr: number): string {
  const target = `${Math.round(sizeCss * dpr * 100) / 100}px`
  return /\d+(?:\.\d+)?px/.test(baseFont) ? baseFont.replace(/\d+(?:\.\d+)?px/, target) : `${target} ${baseFont}`
}

type PlacedLabel = {
  x: number
  y: number
  size: number
  lineHeight: number
  lines: string[]
  box: Box
  body: Box
  callout: boolean
}

const CALLOUT_STYLES = new Set<StudyLabel['style']>([
  'label_down',
  'label_up',
  'label_left',
  'label_right',
  'label_center',
  'label_lower_left',
  'label_lower_right',
  'label_upper_left',
  'label_upper_right',
])

function resolveLabelY(frame: Frame, label: StudyLabel, paneMain: boolean): number | null {
  if (label.yloc === 'abovebar') {
    const bar = paneMain ? frame.bars[label.index] : undefined
    if (bar) return frame.price.yOf(bar.high) - BAR_GAP
    if (label.y !== null && label.y !== undefined && Number.isFinite(label.y)) return frame.price.yOf(label.y) - BAR_GAP
    return 14
  }
  if (label.yloc === 'belowbar') {
    const bar = paneMain ? frame.bars[label.index] : undefined
    if (bar) return frame.price.yOf(bar.low) + BAR_GAP
    if (label.y !== null && label.y !== undefined && Number.isFinite(label.y)) return frame.price.yOf(label.y) + BAR_GAP
    return Math.max(14, frame.layout.paneHeight - 14)
  }
  if (label.y === null || label.y === undefined || !Number.isFinite(label.y)) return null
  return frame.price.yOf(label.y)
}

function placeLabel(ctx: Ctx, frame: Frame, label: StudyLabel, paneMain: boolean): PlacedLabel | null {
  const x = frame.time.xOf(label.index)
  const y = resolveLabelY(frame, label, paneMain)
  if (y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null

  const { dpr } = frame.layout
  const size = resolveSize(frame.options.font, label.size)
  const lineHeight = Math.round(size * 1.3)
  ctx.font = scaledFont(frame.options.font, size, dpr)
  const lines = label.text.length > 0 ? label.text.split('\n') : []
  let textW = 0
  for (const line of lines) textW = Math.max(textW, ctx.measureText(line).width / dpr)
  const textH = lines.length * lineHeight

  const callout = CALLOUT_STYLES.has(label.style)
  if (callout) {
    const width = Math.max(size + LABEL_PAD_X, textW + LABEL_PAD_X * 2)
    const height = Math.max(size + LABEL_PAD_Y * 2, textH + LABEL_PAD_Y * 2)
    let left = x - width / 2
    let top = y - height / 2
    let box: Box = { left, top, right: left + width, bottom: top + height }
    switch (label.style) {
      case 'label_down':
        left = x - width / 2
        top = y - LABEL_TIP - height
        box = { left, top, right: left + width, bottom: y }
        break
      case 'label_up':
        left = x - width / 2
        top = y + LABEL_TIP
        box = { left, top: y, right: left + width, bottom: top + height }
        break
      case 'label_left':
        left = x + LABEL_TIP
        top = y - height / 2
        box = { left: x, top, right: left + width, bottom: top + height }
        break
      case 'label_right':
        left = x - LABEL_TIP - width
        top = y - height / 2
        box = { left, top, right: x, bottom: top + height }
        break
      case 'label_lower_left':
        left = x + LABEL_CORNER_TIP
        top = y - LABEL_CORNER_TIP - height
        box = { left: x, top, right: left + width, bottom: y }
        break
      case 'label_lower_right':
        left = x - LABEL_CORNER_TIP - width
        top = y - LABEL_CORNER_TIP - height
        box = { left, top, right: x, bottom: y }
        break
      case 'label_upper_left':
        left = x + LABEL_CORNER_TIP
        top = y + LABEL_CORNER_TIP
        box = { left: x, top: y, right: left + width, bottom: top + height }
        break
      case 'label_upper_right':
        left = x - LABEL_CORNER_TIP - width
        top = y + LABEL_CORNER_TIP
        box = { left, top: y, right: x, bottom: top + height }
        break
      case 'label_center':
        left = x - width / 2
        top = y - height / 2
        box = { left, top, right: left + width, bottom: top + height }
        break
    }
    return {
      x,
      y,
      size,
      lineHeight,
      lines,
      box,
      body: { left, top, right: left + width, bottom: top + height },
      callout,
    }
  }

  if (label.style === 'none' || label.style === 'text_outline') {
    const width = Math.max(4, textW)
    const height = Math.max(size, textH)
    const left = x - width / 2
    const top = y - height / 2
    const body = { left, top, right: left + width, bottom: top + height }
    return { x, y, size, lineHeight, lines, box: body, body, callout: false }
  }

  const glyph = Math.max(8, Math.round(size * 0.8))
  const half = glyph / 2
  const textTop = y + half + 3
  const left = Math.min(x - half, x - textW / 2)
  const right = Math.max(x + half, x + textW / 2)
  const bottom = lines.length > 0 ? textTop + textH : y + half
  const body = { left: x - half, top: y - half, right: x + half, bottom: y + half }
  return { x, y, size, lineHeight, lines, box: { left, top: y - half, right, bottom }, body, callout: false }
}

function drawCalloutPointer(ctx: Ctx, placed: PlacedLabel, style: StudyLabel['style'], dpr: number) {
  const { x, y, body } = placed
  const tipHalf = Math.min(LABEL_TIP, (body.right - body.left) / 4, (body.bottom - body.top) / 4)
  ctx.beginPath()
  switch (style) {
    case 'label_down':
      ctx.moveTo((x - tipHalf) * dpr, body.bottom * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo((x + tipHalf) * dpr, body.bottom * dpr)
      break
    case 'label_up':
      ctx.moveTo((x - tipHalf) * dpr, body.top * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo((x + tipHalf) * dpr, body.top * dpr)
      break
    case 'label_left':
      ctx.moveTo(body.left * dpr, (y - tipHalf) * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo(body.left * dpr, (y + tipHalf) * dpr)
      break
    case 'label_right':
      ctx.moveTo(body.right * dpr, (y - tipHalf) * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo(body.right * dpr, (y + tipHalf) * dpr)
      break
    case 'label_lower_left':
      ctx.moveTo(body.left * dpr, (body.bottom - tipHalf) * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo((body.left + tipHalf * 1.4) * dpr, body.bottom * dpr)
      break
    case 'label_lower_right':
      ctx.moveTo(body.right * dpr, (body.bottom - tipHalf) * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo((body.right - tipHalf * 1.4) * dpr, body.bottom * dpr)
      break
    case 'label_upper_left':
      ctx.moveTo(body.left * dpr, (body.top + tipHalf) * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo((body.left + tipHalf * 1.4) * dpr, body.top * dpr)
      break
    case 'label_upper_right':
      ctx.moveTo(body.right * dpr, (body.top + tipHalf) * dpr)
      ctx.lineTo(x * dpr, y * dpr)
      ctx.lineTo((body.right - tipHalf * 1.4) * dpr, body.top * dpr)
      break
    default:
      return
  }
  ctx.closePath()
  ctx.fill()
}

function drawLines(
  ctx: Ctx,
  lines: readonly string[],
  left: number,
  right: number,
  top: number,
  lineHeight: number,
  align: 'left' | 'center' | 'right',
  dpr: number,
  stroke?: string,
) {
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  const tx = align === 'left' ? left : align === 'right' ? right : (left + right) / 2
  for (let i = 0; i < lines.length; i++) {
    const ty = (top + (i + 0.5) * lineHeight) * dpr
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = Math.max(2, 2.5 * dpr)
      ctx.strokeText(lines[i], tx * dpr, ty)
    }
    ctx.fillText(lines[i], tx * dpr, ty)
  }
}

function drawGlyph(ctx: Ctx, label: StudyLabel, placed: PlacedLabel, dpr: number) {
  if (hiddenColor(label.color)) return
  const color = label.color!
  const cx = placed.x * dpr
  const cy = placed.y * dpr
  const r = ((placed.body.right - placed.body.left) / 2) * dpr
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1, Math.round(1.5 * dpr))
  ctx.beginPath()
  switch (label.style) {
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
    case 'flag':
      ctx.moveTo(cx - r * 0.6, cy + r)
      ctx.lineTo(cx - r * 0.6, cy - r)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.6, cy - r)
      ctx.lineTo(cx + r, cy - r * 0.4)
      ctx.lineTo(cx - r * 0.6, cy + r * 0.2)
      ctx.closePath()
      ctx.fill()
      break
    case 'triangleup':
    case 'arrowup':
      ctx.moveTo(cx, cy - r)
      ctx.lineTo(cx + r, cy + r)
      ctx.lineTo(cx - r, cy + r)
      ctx.closePath()
      ctx.fill()
      break
    case 'triangledown':
    case 'arrowdown':
      ctx.moveTo(cx, cy + r)
      ctx.lineTo(cx + r, cy - r)
      ctx.lineTo(cx - r, cy - r)
      ctx.closePath()
      ctx.fill()
      break
  }
}

/** 绘制当前窗格里的脚本标签（Pine label.new）。 */
export function drawStudyLabels(ctx: Ctx, frame: Frame, studies: PaneView['studies'], paneMain: boolean) {
  if (!studies.some((study) => study.visible && (study.output.labels?.length ?? 0) > 0)) return
  const { dpr, paneWidth } = frame.layout
  ctx.save()
  for (const study of studies) {
    if (!study.visible || !study.output.labels || study.output.labels.length === 0) continue
    for (const label of study.output.labels) {
      const placed = placeLabel(ctx, frame, label, paneMain)
      if (!placed) continue
      if (placed.box.right < -20 || placed.box.left > paneWidth + 20) continue
      ctx.font = scaledFont(frame.options.font, placed.size, dpr)
      const align = label.textAlign ?? 'center'
      if (placed.callout) {
        if (!hiddenColor(label.color)) {
          ctx.fillStyle = label.color!
          ctx.beginPath()
          ctx.roundRect(
            placed.body.left * dpr,
            placed.body.top * dpr,
            (placed.body.right - placed.body.left) * dpr,
            (placed.body.bottom - placed.body.top) * dpr,
            LABEL_RADIUS * dpr,
          )
          ctx.fill()
          if (label.style !== 'label_center') drawCalloutPointer(ctx, placed, label.style, dpr)
        }
        if (placed.lines.length > 0 && !hiddenColor(label.textColor)) {
          ctx.fillStyle = label.textColor
          const totalH = placed.lines.length * placed.lineHeight
          const top = (placed.body.top + placed.body.bottom - totalH) / 2
          drawLines(
            ctx,
            placed.lines,
            placed.body.left + LABEL_PAD_X,
            placed.body.right - LABEL_PAD_X,
            top,
            placed.lineHeight,
            align,
            dpr,
          )
        }
      } else if (label.style === 'none' || label.style === 'text_outline') {
        if (placed.lines.length > 0 && !hiddenColor(label.textColor)) {
          ctx.fillStyle = label.textColor
          const stroke = label.style === 'text_outline' && !hiddenColor(label.color) ? label.color! : undefined
          drawLines(
            ctx,
            placed.lines,
            placed.body.left,
            placed.body.right,
            placed.body.top,
            placed.lineHeight,
            align,
            dpr,
            stroke,
          )
        }
      } else {
        drawGlyph(ctx, label, placed, dpr)
        if (placed.lines.length > 0 && !hiddenColor(label.textColor)) {
          ctx.fillStyle = label.textColor
          drawLines(
            ctx,
            placed.lines,
            placed.box.left,
            placed.box.right,
            placed.body.bottom + 3,
            placed.lineHeight,
            align,
            dpr,
          )
        }
      }
    }
  }
  ctx.restore()
}

type PlacedCell = {
  cell: StudyGridTableCell
  left: number
  top: number
  width: number
  height: number
  fontSize: number
  lineHeight: number
  lines: string[]
}

type PlacedGridTable = {
  table: StudyGridTable
  left: number
  top: number
  width: number
  height: number
  cells: PlacedCell[]
}

function layoutGridTable(
  ctx: Ctx,
  frame: Frame,
  table: StudyGridTable,
  paneMain: boolean,
  anchorOffset: Map<StudyGridTablePosition, number>,
): PlacedGridTable | null {
  if (table.columns <= 0 || table.rows <= 0) return null
  const { dpr, paneWidth, paneHeight } = frame.layout
  const colWidths = new Array<number>(table.columns).fill(0)
  const rowHeights = new Array<number>(table.rows).fill(0)
  const occupied: boolean[][] = Array.from({ length: table.rows }, () => new Array<boolean>(table.columns).fill(false))

  type Entry = {
    cell: StudyGridTableCell
    colSpan: number
    rowSpan: number
    fontSize: number
    lineHeight: number
    lines: string[]
    needW: number
    needH: number
  }
  const entries: Entry[] = []
  for (const cell of table.cells) {
    if (cell.column < 0 || cell.row < 0 || cell.column >= table.columns || cell.row >= table.rows) continue
    if (occupied[cell.row][cell.column]) continue
    const colSpan = Math.max(1, Math.min(cell.columnSpan ?? 1, table.columns - cell.column))
    const rowSpan = Math.max(1, Math.min(cell.rowSpan ?? 1, table.rows - cell.row))
    for (let r = cell.row; r < cell.row + rowSpan; r++)
      for (let c = cell.column; c < cell.column + colSpan; c++) occupied[r][c] = true
    const size = resolveSize(frame.options.font, cell.textSize)
    const lineHeight = Math.round(size * 1.3)
    ctx.font = scaledFont(frame.options.font, size, dpr)
    const lines = cell.text.length > 0 ? cell.text.split('\n') : []
    let textW = 0
    for (const line of lines) textW = Math.max(textW, ctx.measureText(line).width / dpr)
    const textH = lines.length > 0 ? lines.length * lineHeight : size
    const minW = Math.max(size + CELL_PAD_X * 2, textW + CELL_PAD_X * 2)
    const minH = Math.max(size + CELL_PAD_Y * 2, textH + CELL_PAD_Y * 2)
    const needW = cell.width && cell.width > 0 ? Math.max(minW, (cell.width / 100) * paneWidth) : minW
    const needH = cell.height && cell.height > 0 ? Math.max(minH, (cell.height / 100) * paneHeight) : minH
    entries.push({ cell, colSpan, rowSpan, fontSize: size, lineHeight, lines, needW, needH })
  }

  for (const entry of entries) {
    if (entry.colSpan === 1) colWidths[entry.cell.column] = Math.max(colWidths[entry.cell.column], entry.needW)
    if (entry.rowSpan === 1) rowHeights[entry.cell.row] = Math.max(rowHeights[entry.cell.row], entry.needH)
  }
  for (const entry of entries) {
    if (entry.colSpan > 1) {
      let current = 0
      for (let c = entry.cell.column; c < entry.cell.column + entry.colSpan; c++) current += colWidths[c]
      if (current < entry.needW) {
        const extra = (entry.needW - current) / entry.colSpan
        for (let c = entry.cell.column; c < entry.cell.column + entry.colSpan; c++) colWidths[c] += extra
      }
    }
    if (entry.rowSpan > 1) {
      let current = 0
      for (let r = entry.cell.row; r < entry.cell.row + entry.rowSpan; r++) current += rowHeights[r]
      if (current < entry.needH) {
        const extra = (entry.needH - current) / entry.rowSpan
        for (let r = entry.cell.row; r < entry.cell.row + entry.rowSpan; r++) rowHeights[r] += extra
      }
    }
  }

  let totalW = colWidths.reduce((sum, w) => sum + w, 0)
  let totalH = rowHeights.reduce((sum, h) => sum + h, 0)
  if (totalW <= 0 || totalH <= 0) {
    if (hiddenColor(table.backgroundColor) && hiddenColor(table.frameColor)) return null
    totalW = Math.max(totalW, 12)
    totalH = Math.max(totalH, 12)
  }

  const used = anchorOffset.get(table.position) ?? 0
  let topBase = TABLE_INSET
  if (paneMain && table.position === 'top_left' && frame.options.legendBox) {
    const legendBottom = frame.options.legendBox.top + frame.options.legendBox.height
    if (legendBottom > topBase && legendBottom < paneHeight - totalH) topBase = legendBottom + 4
  }

  const horizontal = table.position.endsWith('_left') ? 'left' : table.position.endsWith('_right') ? 'right' : 'center'
  const vertical = table.position.startsWith('top_')
    ? 'top'
    : table.position.startsWith('bottom_')
      ? 'bottom'
      : 'middle'

  const left =
    horizontal === 'left'
      ? TABLE_INSET
      : horizontal === 'right'
        ? Math.max(TABLE_INSET, paneWidth - TABLE_INSET - totalW)
        : Math.max(TABLE_INSET, (paneWidth - totalW) / 2)
  const top =
    vertical === 'top'
      ? topBase + used
      : vertical === 'bottom'
        ? Math.max(TABLE_INSET, paneHeight - TABLE_INSET - totalH - used)
        : Math.max(TABLE_INSET, (paneHeight - totalH) / 2 + used)
  anchorOffset.set(table.position, used + totalH + TABLE_STACK_GAP)

  const colLefts = new Array<number>(table.columns).fill(0)
  let xCursor = left
  for (let c = 0; c < table.columns; c++) {
    colLefts[c] = xCursor
    xCursor += colWidths[c]
  }
  const rowTops = new Array<number>(table.rows).fill(0)
  let yCursor = top
  for (let r = 0; r < table.rows; r++) {
    rowTops[r] = yCursor
    yCursor += rowHeights[r]
  }

  const cells: PlacedCell[] = entries.map((entry) => {
    let w = 0
    for (let c = entry.cell.column; c < entry.cell.column + entry.colSpan; c++) w += colWidths[c]
    let h = 0
    for (let r = entry.cell.row; r < entry.cell.row + entry.rowSpan; r++) h += rowHeights[r]
    return {
      cell: entry.cell,
      left: colLefts[entry.cell.column],
      top: rowTops[entry.cell.row],
      width: w,
      height: h,
      fontSize: entry.fontSize,
      lineHeight: entry.lineHeight,
      lines: entry.lines,
    }
  })

  return { table, left, top, width: totalW, height: totalH, cells }
}

/** 绘制当前窗格里的脚本表格（Pine table.new）。 */
export function drawStudyGridTables(ctx: Ctx, frame: Frame, studies: PaneView['studies'], paneMain: boolean) {
  if (!studies.some((study) => study.visible && (study.output.tables?.length ?? 0) > 0)) return
  const { dpr } = frame.layout
  const anchorOffset = new Map<StudyGridTablePosition, number>()
  ctx.save()
  for (const study of studies) {
    if (!study.visible || !study.output.tables || study.output.tables.length === 0) continue
    for (const table of study.output.tables) {
      const placed = layoutGridTable(ctx, frame, table, paneMain, anchorOffset)
      if (!placed) continue
      const x0 = px(placed.left, dpr)
      const y0 = px(placed.top, dpr)
      const w = Math.max(1, px(placed.width, dpr))
      const h = Math.max(1, px(placed.height, dpr))

      if (!hiddenColor(table.backgroundColor)) {
        ctx.fillStyle = table.backgroundColor!
        ctx.fillRect(x0, y0, w, h)
      }

      const borderWidth = table.borderWidth ?? 0
      const hasBorder = borderWidth > 0 && !hiddenColor(table.borderColor)
      for (const item of placed.cells) {
        const cx = px(item.left, dpr)
        const cy = px(item.top, dpr)
        const cw = Math.max(1, px(item.width, dpr))
        const ch = Math.max(1, px(item.height, dpr))
        if (!hiddenColor(item.cell.backgroundColor)) {
          ctx.fillStyle = item.cell.backgroundColor!
          ctx.fillRect(cx, cy, cw, ch)
        }
        if (hasBorder) {
          const line = Math.max(1, Math.round(borderWidth * dpr))
          const inset = line / 2
          ctx.strokeStyle = table.borderColor!
          ctx.lineWidth = line
          ctx.strokeRect(cx + inset, cy + inset, Math.max(0, cw - line), Math.max(0, ch - line))
        }
        if (item.lines.length > 0 && !hiddenColor(item.cell.textColor)) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(cx, cy, cw, ch)
          ctx.clip()
          ctx.font = scaledFont(frame.options.font, item.fontSize, dpr)
          ctx.fillStyle = item.cell.textColor
          const hAlign = item.cell.textHAlign ?? 'center'
          const vAlign = item.cell.textVAlign ?? 'center'
          const textH = item.lines.length * item.lineHeight
          const textTop =
            vAlign === 'top'
              ? item.top + CELL_PAD_Y
              : vAlign === 'bottom'
                ? item.top + item.height - CELL_PAD_Y - textH
                : item.top + (item.height - textH) / 2
          drawLines(
            ctx,
            item.lines,
            item.left + CELL_PAD_X,
            item.left + item.width - CELL_PAD_X,
            textTop,
            item.lineHeight,
            hAlign,
            dpr,
          )
          ctx.restore()
        }
      }

      const frameWidth = table.frameWidth ?? 0
      if (frameWidth > 0 && !hiddenColor(table.frameColor)) {
        const line = Math.max(1, Math.round(frameWidth * dpr))
        const inset = line / 2
        ctx.strokeStyle = table.frameColor!
        ctx.lineWidth = line
        ctx.strokeRect(x0 + inset, y0 + inset, Math.max(0, w - line), Math.max(0, h - line))
      }
    }
  }
  ctx.restore()
}

/** 这一帧里当前窗格带 tooltip 的脚本标签与表格单元格外框（CSS 像素），供悬停提示命中测试。 */
export function studyDrawingBoxes(ctx: Ctx, frame: Frame, pane: PaneView): StudyShapeBox[] {
  const out: StudyShapeBox[] = []
  const lastIndex = Math.max(0, frame.bars.length - 1)
  const anchorOffset = new Map<StudyGridTablePosition, number>()
  ctx.save()
  for (const study of pane.studies) {
    if (!study.visible) continue
    for (let i = 0; i < (study.output.labels?.length ?? 0); i++) {
      const label = study.output.labels![i]
      if (!label.tooltip) continue
      const placed = placeLabel(ctx, frame, label, pane.main)
      if (!placed) continue
      out.push({
        id: `${study.id}:label:${label.id ?? i}`,
        index: Math.min(Math.max(label.index, 0), lastIndex),
        box: placed.box,
        tooltip: label.tooltip,
        ...(label.y !== null && label.y !== undefined && Number.isFinite(label.y) ? { value: label.y } : {}),
      })
    }
    for (let ti = 0; ti < (study.output.tables?.length ?? 0); ti++) {
      const table = study.output.tables![ti]
      const placed = layoutGridTable(ctx, frame, table, pane.main, anchorOffset)
      if (!placed) continue
      for (const item of placed.cells) {
        if (!item.cell.tooltip) continue
        out.push({
          id: `${study.id}:table:${table.id ?? ti}:${item.cell.column}:${item.cell.row}`,
          index: lastIndex,
          box: {
            left: item.left,
            top: item.top,
            right: item.left + item.width,
            bottom: item.top + item.height,
          },
          tooltip: item.cell.tooltip,
        })
      }
    }
  }
  ctx.restore()
  return out
}
