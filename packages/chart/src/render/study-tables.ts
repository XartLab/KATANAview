// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyShapeBox } from '../primitives/primitive'
import type { StudyGridTable, StudyGridTableCell, StudyGridTablePosition, StudyTextSize } from '../studies/grid-table'
import { fontSize, isTransparent, px, type Ctx } from './canvas'
import type { Frame, PaneView } from './frame'

// 脚本浮层网格表（Pine table.new / table.cell / table.merge_cells）：按九宫格停靠在对应窗格上，
// 支持列宽行高百分比、跨行列合并、内外框线、多行文本对齐与单元格悬停提示。

const CELL_PAD_X = 6
const CELL_PAD_Y = 3
const TABLE_INSET = 8
const TABLE_STACK_GAP = 6

const hiddenColor = (color?: string | null): boolean => !color || isTransparent(color)

function resolveSize(baseFont: string, size?: StudyTextSize): number {
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) return Math.max(6, Math.min(48, size))
  switch (size) {
    case 'tiny':
      return 9
    case 'small':
      return 10
    case 'normal':
      return 12
    case 'large':
      return 15
    case 'huge':
      return 20
    default:
      return fontSize(baseFont)
  }
}

function scaledFont(baseFont: string, size: number, dpr: number): string {
  return baseFont.replace(/(\d+(?:\.\d+)?)px/, `${size * dpr}px`)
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
) {
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  const tx = align === 'left' ? left : align === 'right' ? right : (left + right) / 2
  for (let i = 0; i < lines.length; i++) {
    const ty = (top + (i + 0.5) * lineHeight) * dpr
    ctx.fillText(lines[i], tx * dpr, ty)
  }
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

  return { left, top, width: totalW, height: totalH, cells }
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

/** 这一帧里当前窗格带 tooltip 的表格单元格外框（CSS 像素），供悬停提示命中测试。 */
export function studyTableBoxes(ctx: Ctx, frame: Frame, pane: PaneView): StudyShapeBox[] {
  const out: StudyShapeBox[] = []
  const lastIndex = Math.max(0, frame.bars.length - 1)
  const anchorOffset = new Map<StudyGridTablePosition, number>()
  ctx.save()
  for (const study of pane.studies) {
    if (!study.visible || !study.output.tables || study.output.tables.length === 0) continue
    for (let ti = 0; ti < study.output.tables.length; ti++) {
      const table = study.output.tables[ti]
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
