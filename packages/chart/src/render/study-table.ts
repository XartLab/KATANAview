// SPDX-License-Identifier: AGPL-3.0-only
import { formatTableValue } from '../model/format'
import type { StudyTable, TableRow } from '../studies/types'
import { px, scaleFont, type Ctx, paintLabelBox, themeInk } from './canvas'
import type { Frame } from './frame'

// 表格副图（指标输出 table 时的画法）：每根柱一列、每行一项统计，照 ATAS Cluster Statistics 的画法
// （2026-10-08 读自 ATAS 开源的 Technical/ClusterStatistic.cs 的 OnRender）。
// - 行高平分这一格的高，除不尽的像素给前几行；列就是柱的位置（柱宽加间隔，跟 K 线的列对齐），画到最后一根柱的右边为止。
// - 格子底色：把买方色 / 卖方色 / 中性色按比例混进背景，比例 = 值 ÷（这一行最大值 × 0.6），限在 10%–100%：到最大值的六成就是满色。
// - 一列（柱宽加间隔）到 30px、行高放得下字时才写数；写不下时指着那一格在旁边显示数（上层，drawTableHover）。
// - 左边是行名一列，宽 = 最宽的行名 + 10px，盖在格子上面；设成「指着时显示」时只在指针在这一格时画（上层）。
// - 格子里的字按底色取深浅（ATAS 一律白字，亮底上看不清）。

/** ATAS：一列（柱宽加间隔）不到 30px 不写数。 */
const MIN_COLUMN = 30
/** ATAS：行名列比最宽的行名宽 10px；字离格子左边 3px。 */
const HEADER_PAD = 10
const TEXT_INSET = 3
/** ATAS 的 GetRate：值到最大值的 60% 就是满色，最淡 10%。 */
const FULL_AT = 0.6
const MIN_RATE = 0.1

/** 底色混进背景的比例（0.1–1）。最大值是 0 时取最淡。 */
export function tableRate(weight: number, max: number): number {
  if (!(max > 0)) return MIN_RATE
  return Math.min(1, Math.max(MIN_RATE, weight / (max * FULL_AT)))
}

function rgb(color: string): [number, number, number] {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const value =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((c) => c + c)
            .join('')
        : hex[1]
    const n = parseInt(value, 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const parts = color
    .match(/^rgba?\(([^)]+)\)$/i)?.[1]
    .split(',')
    .map((part) => Number(part.trim()))
  return parts ? [parts[0], parts[1], parts[2]] : [0, 0, 0]
}

/** 把 color 按 amount（0–1）混进 background，不透明。 */
export function mixColor(color: string, background: string, amount: number): string {
  const a = rgb(color)
  const b = rgb(background)
  const mix = (i: number) => Math.round(b[i] + (a[i] - b[i]) * amount)
  return `rgb(${mix(0)},${mix(1)},${mix(2)})`
}

const luminance = (color: string) => {
  const [r, g, b] = rgb(color)
  return 0.299 * r + 0.587 * g + 0.114 * b
}

/** 各行的上下边（设备像素，相对这一格顶边）：行高平分，除不尽的像素给前几行（照 ATAS）。 */
export function tableEdges(height: number, rows: number): number[] {
  const base = Math.floor(height / rows)
  const extra = height - base * rows
  return Array.from({ length: rows + 1 }, (_, k) => k * base + Math.min(k, extra))
}

/** 行名列宽（设备像素）：最宽的行名 + 10px。会设好画布的字体。 */
export function headerWidth(ctx: Ctx, font: string, dpr: number, rows: readonly TableRow[]): number {
  ctx.font = scaleFont(font, dpr)
  return px(Math.max(...rows.map((row) => ctx.measureText(row.title).width / dpr)) + HEADER_PAD, dpr)
}

/** 行名的底色：文字色 22% 混进背景。 */
export const headerFill = (colors: { text: string; background: string }) =>
  mixColor(colors.text, colors.background, 0.22)

/** 表格的几何：列（设备像素的左右边）、行边、要不要写字、行名列宽。 */
function geometry(ctx: Ctx, frame: Frame, table: StudyTable) {
  const { dpr, paneWidth, paneHeight } = frame.layout
  const { time, options } = frame
  const { from, to } = time.visibleRange()
  const last = Math.min(to, frame.bars.length - 1)
  const spacing = time.barSpacing
  const edges = tableEdges(px(paneHeight, dpr), table.rows.length)
  const size = Number(options.font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? 11)
  const rowHeight = (edges[1] - edges[0]) / dpr
  const headerText = size * 0.9 <= rowHeight
  const header = headerWidth(ctx, options.font, dpr, table.rows)
  const right = Math.min(px(paneWidth, dpr), px(time.xOf(last) + spacing / 2, dpr))
  return {
    from: Math.max(0, from),
    last,
    edges,
    headerText,
    values: spacing >= MIN_COLUMN && headerText,
    header,
    right,
    left: (index: number) => px(time.xOf(index) - spacing / 2, dpr),
  }
}

/**
 * 格子的底色：买方色（tone 1）/ 卖方色（−1）/ 中性色（0）按比例混进背景。比例取到 1%，同一帧里算过的直接拿。
 * 返回 (行, 第几根, 归一用的最大值) → 颜色；没有值的格子是 null。
 */
function palette(frame: Frame) {
  const { colors } = frame.options
  const bases = { 1: rgb(colors.up), [-1]: rgb(colors.down), 0: rgb(colors.textMuted) } as Record<
    number,
    [number, number, number]
  >
  const ground = rgb(colors.background)
  const cache = new Map<number, string>()
  return (row: TableRow, index: number, max: number): string | null => {
    const weight = row.weights[index]
    if (weight === null || weight === undefined) return null
    const tone = row.tones[index]
    const percent = Math.round(tableRate(weight, max) * 100)
    const key = tone * 1000 + percent
    let color = cache.get(key)
    if (!color) {
      const base = bases[tone]
      const mix = (i: number) => Math.round(ground[i] + ((base[i] - ground[i]) * percent) / 100)
      color = `rgb(${mix(0)},${mix(1)},${mix(2)})`
      cache.set(key, color)
    }
    return color
  }
}

/** 各行用来归一的最大值：全部柱的（compute 时算好），或看得见的柱的。 */
function maxima(table: StudyTable, from: number, to: number): number[] {
  if (table.scale === 'all') return table.rows.map((row) => row.max)
  return table.rows.map((row) => {
    let max = 0
    for (let index = from; index <= to; index++) {
      const weight = row.weights[index]
      if (weight !== null && weight !== undefined && weight > max) max = weight
    }
    return max
  })
}

/** 主层：格子、格线、数、行名（一直显示时）。画布已平移到这一格顶边并裁剪。 */
export function drawTable(ctx: Ctx, frame: Frame, table: StudyTable) {
  if (table.rows.length === 0 || frame.bars.length === 0) return
  const { dpr } = frame.layout
  const { colors } = frame.options
  const g = geometry(ctx, frame, table)
  if (g.last < g.from) return
  const max = maxima(table, g.from, g.last)
  const height = g.edges[g.edges.length - 1]
  const shade = palette(frame)
  // 格子：同一种颜色的一次填完。
  const fills = new Map<string, number[]>()
  table.rows.forEach((row, r) => {
    for (let index = g.from; index <= g.last; index++) {
      const color = shade(row, index, max[r])
      if (!color) continue
      const left = g.left(index)
      const list = fills.get(color)
      const box = [left, g.edges[r], g.left(index + 1) - left, g.edges[r + 1] - g.edges[r]]
      if (list) list.push(...box)
      else fills.set(color, box)
    }
  })
  for (const [color, boxes] of fills) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (let at = 0; at < boxes.length; at += 4) ctx.rect(boxes[at], boxes[at + 1], boxes[at + 2], boxes[at + 3])
    ctx.fill()
  }
  // 格线：行与行之间、列与列之间，画到最后一根柱的右边。
  const line = Math.max(1, Math.floor(dpr))
  ctx.fillStyle = colors.axisLine
  ctx.beginPath()
  for (let r = 1; r < table.rows.length; r++) ctx.rect(0, g.edges[r], g.right, line)
  if (frame.time.barSpacing * dpr >= 4)
    for (let index = g.from; index <= g.last + 1; index++)
      ctx.rect(Math.min(g.left(index), g.right - line), 0, line, height)
  ctx.fill()
  if (g.values) paintValues(ctx, frame, table, g, max, shade)
  if (table.headers === 'always') paintHeaders(ctx, frame, table, g.edges, g.header, g.headerText)
}

function paintValues(
  ctx: Ctx,
  frame: Frame,
  table: StudyTable,
  g: ReturnType<typeof geometry>,
  max: number[],
  shade: ReturnType<typeof palette>,
) {
  const { dpr } = frame.layout
  const { colors, timeZone } = frame.options
  ctx.textBaseline = 'middle'
  ctx.textAlign = table.align === 'center' ? 'center' : 'left'
  const inset = px(TEXT_INSET, dpr)
  for (let index = g.from; index <= g.last; index++) {
    const left = g.left(index)
    const width = g.left(index + 1) - left
    // 字不越过自己那一格（ATAS 的 DrawString 裁在格子里）。
    ctx.save()
    ctx.beginPath()
    ctx.rect(left, 0, width, g.edges[g.edges.length - 1])
    ctx.clip()
    table.rows.forEach((row, r) => {
      const value = row.values[index]
      if (value === null || value === undefined) return
      const fill = shade(row, index, max[r]) ?? colors.background
      // 亮格子用图底色、暗格子用主题字色；只在几乎看不见时（两色撞上）换黑白。
      ctx.fillStyle = themeInk(colors, fill, luminance(fill) > 150 ? colors.background : undefined, 1.5)
      const x = table.align === 'center' ? left + width / 2 : left + inset
      ctx.fillText(formatTableValue(value, row.format, frame.precision, timeZone), x, (g.edges[r] + g.edges[r + 1]) / 2)
    })
    ctx.restore()
  }
}

function paintHeaders(
  ctx: Ctx,
  frame: Frame,
  table: StudyTable,
  edges: readonly number[],
  width: number,
  text: boolean,
) {
  const { dpr } = frame.layout
  const { colors } = frame.options
  ctx.fillStyle = headerFill(colors)
  ctx.fillRect(0, 0, width, edges[edges.length - 1])
  const line = Math.max(1, Math.floor(dpr))
  ctx.fillStyle = colors.axisLine
  ctx.beginPath()
  for (let r = 1; r < table.rows.length; r++) ctx.rect(0, edges[r], width, line)
  ctx.rect(width - line, 0, line, edges[edges.length - 1])
  ctx.fill()
  if (!text) return
  ctx.font = scaleFont(frame.options.font, dpr)
  ctx.fillStyle = themeInk(colors, headerFill(colors))
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  table.rows.forEach((row, r) => ctx.fillText(row.title, px(TEXT_INSET, dpr), (edges[r] + edges[r + 1]) / 2))
}

/**
 * 上层：指针在这一格时，行名设成「指着时显示」的画行名；格子里没写数（列太窄或行太矮）时在指着的那格旁边显示「行名 数」。
 * index 是指着的那根，y 是这一格里的 y（CSS 像素）。画布已平移到这一格顶边。
 */
export function drawTableHover(ctx: Ctx, frame: Frame, table: StudyTable, index: number, y: number) {
  if (table.rows.length === 0 || frame.bars.length === 0) return
  const { dpr } = frame.layout
  const { colors, timeZone } = frame.options
  const g = geometry(ctx, frame, table)
  if (table.headers === 'hover') paintHeaders(ctx, frame, table, g.edges, g.header, g.headerText)
  if (g.values) return
  const r = Math.min(table.rows.length - 1, Math.max(0, g.edges.findIndex((edge) => edge > y * dpr) - 1))
  const row = table.rows[r]
  const value = row?.values[index]
  if (value === null || value === undefined) return
  const text = `${row.title}  ${formatTableValue(value, row.format, frame.precision, timeZone)}`
  ctx.font = scaleFont(frame.options.font, dpr)
  const width = ctx.measureText(text).width + px(16, dpr)
  const height = px(20, dpr)
  const center = (g.edges[r] + g.edges[r + 1]) / 2
  const x = Math.min(px(frame.layout.paneWidth, dpr) - width, g.left(index + 1) + px(6, dpr))
  const top = Math.min(g.edges[g.edges.length - 1] - height, Math.max(0, Math.round(center - height / 2)))
  ctx.fillStyle = paintLabelBox(ctx, colors, x, top, width, height)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + width / 2, top + height / 2)
}
