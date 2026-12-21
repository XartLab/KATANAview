// SPDX-License-Identifier: AGPL-3.0-only
import type { Context2D } from '../kit/paint/paint-protocol'
import type { QuantityUnits } from '@katana-ui/react/quant/format'
import { BUCKETS, bucketLabel, formatChange, type DeltaRow } from './book-delta-model'

// 订单簿 Delta 的画法：Canvas2D。版式照 OpenMarket 演示视频（2026-10-08 逐帧量的；尺寸按我们的行高折算）：
// - 最上面一条两行高，大字居中写最新价；价格一变，字底下铺一块涨跌色、右边一个三角，过一会儿去掉。
// - 价格列在最左，定宽（列头用同一个宽度）；其余左右对半，中线是零：增加的绿柱从中线往左长、数字贴着中线右对齐，
//   减少的红柱往右长、数字贴着中线左对齐。最长的柱占半边约六成（演示里量的约 57%），柱越长越实。
// - 买一那一行铺一层底色、上下各一条线；指针下的行、点开的行也铺底色。时段起点那本没覆盖到的价位（不知道变没变）价格写淡。
// - 点开的行下面插一块直方图（七行高）：12 格每格一根，正的往上绿、负的往下红；下面写格初的时刻，最后一格写「现在」；
//   指针移到哪一格，那根柱旁边出一个带颜色的小牌子写数。
// 颜色全部来自 CSS 变量（@katana-ui/tokens 的 tokens.json）。

export const ROW_HEIGHT = 20
export const HEAD_HEIGHT = 2 * ROW_HEIGHT
export const CHART_HEIGHT = 7 * ROW_HEIGHT
/** 价格列宽（CSS 像素），列头的价格那一格也是这么宽。 */
export const PRICE_WIDTH = 72

const PAD = 8
const BAR_SPAN = 0.6
/** 直方图的柱占一格的一半宽（演示里量的）。 */
const CHART_BAR = 0.5
/**
 * 柱的不透明度：越长越实（演示里小柱明显暗）。最实也只到六成：我们的涨跌色比 OpenMarket 的青绿亮得多，铺满了白字看不清，
 * 六成时白字的对比度约 3.6:1。
 */
const MIN_ALPHA = 0.25
const MAX_ALPHA = 0.6
const barAlpha = (share: number) => MIN_ALPHA + (MAX_ALPHA - MIN_ALPHA) * share

export type BookDeltaPalette = {
  text: string
  price: string
  muted: string
  /** 不知道变没变的那些价位的价格。 */
  faint: string
  /** 买一那一行上下的线、直方图上下的线。 */
  edge: string
  /** 买一、指针下、点开的那一行的底色。 */
  row: string
  /** 最新价那一条的底色。 */
  head: string
  up: string
  down: string
  /** 写在实色小牌子上的字（深色，涨跌色上看得清）。 */
  contrast: string
}

/** 从元素上读主题色。 */
export function readBookDeltaPalette(element: Element): BookDeltaPalette {
  const style = getComputedStyle(element)
  const css = (name: string) => style.getPropertyValue(name).trim()
  return {
    text: css('--ink-100'),
    price: css('--ink-200'),
    muted: css('--ink-300'),
    faint: css('--ink-300'),
    edge: css('--ink-400'),
    row: css('--bg-300'),
    head: css('--bg-200'),
    up: css('--pnl-up'),
    down: css('--pnl-down'),
    contrast: css('--bg-000'),
  }
}

export type LadderLayout = {
  rows: { row: DeltaRow; y: number }[]
  /** 直方图那一块（在点开的那一行下面）；那一行不在画面里时是 null。 */
  chart: { y: number; index: number } | null
}

/** 从最新价那一条下面往下排行；点开的那一行下面插直方图，后面的行往下推。 */
export function layoutLadder(rows: readonly DeltaRow[], selected: number | null, height: number): LadderLayout {
  const out: LadderLayout['rows'] = []
  let chart: LadderLayout['chart'] = null
  let y = HEAD_HEIGHT
  for (const row of rows) {
    if (y >= height) break
    out.push({ row, y })
    y += ROW_HEIGHT
    if (row.index === selected) {
      chart = { y, index: row.index }
      y += CHART_HEIGHT
    }
  }
  return { rows: out, chart }
}

export type LadderHit = { type: 'row'; index: number } | { type: 'chart'; bucket: number } | null

/** 指针落在哪：某一行、直方图的某一格，或者都不是（最新价那一条、最后一行下面的空处）。 */
export function hitLadder(layout: LadderLayout, x: number, y: number, width: number): LadderHit {
  const { chart } = layout
  if (chart && y >= chart.y && y < chart.y + CHART_HEIGHT) {
    return { type: 'chart', bucket: Math.min(BUCKETS - 1, Math.max(0, Math.floor(x / (width / BUCKETS)))) }
  }
  const hit = layout.rows.find((entry) => y >= entry.y && y < entry.y + ROW_HEIGHT)
  return hit ? { type: 'row', index: hit.row.index } : null
}

/** 最新价；direction 是跟上一笔比涨了（1）还是跌了（-1），flash 为 true 时铺涨跌色。 */
export type LastPrice = { price: number; direction: 1 | -1 | 0; flash: boolean }

export type BookDeltaDrawOptions = {
  width: number
  height: number
  palette: BookDeltaPalette
  font: string
  /** 价梯上价格的小数位（随档宽）。 */
  decimals: number
  /** 最新价的小数位（品种的价格精度）。 */
  lastDecimals: number
  units: QuantityUnits
  /** 直方图最后一格下面的字（「现在」）：Worker 里不翻译，主线程按界面语言给。 */
  nowLabel: string
  last: LastPrice | null
  hover: { x: number; y: number } | null
  selected: number | null
  /** 点开那一行的直方图：每格的变化（按数量单位；不知道的格是 null，不画）与格初。 */
  chart: { values: readonly (number | null)[]; starts: readonly number[] } | null
}

/** 画一屏。坐标是 CSS 像素，调用方先按设备像素比缩放好。 */
export function drawBookDelta(g: Context2D, layout: LadderLayout, options: BookDeltaDrawOptions): void {
  const { width, height, palette, font, decimals, units, hover, selected } = options
  g.clearRect(0, 0, width, height)
  g.textBaseline = 'middle'
  drawHead(g, options)
  const hit = hover ? hitLadder(layout, hover.x, hover.y, width) : null
  const axis = PRICE_WIDTH + (width - PRICE_WIDTH) / 2
  const half = (width - PRICE_WIDTH) / 2
  let max = 0
  for (const { row } of layout.rows) max = Math.max(max, Math.abs(row.value ?? 0))
  for (const { row, y } of layout.rows) {
    const mid = y + ROW_HEIGHT / 2
    if (row.best || row.index === selected || (hit?.type === 'row' && hit.index === row.index)) {
      g.fillStyle = palette.row
      g.fillRect(0, y, width, ROW_HEIGHT)
    }
    if (row.best) {
      g.fillStyle = palette.edge
      g.fillRect(0, y, width, 1)
      g.fillRect(0, y + ROW_HEIGHT - 1, width, 1)
    }
    text(
      g,
      row.price.toFixed(decimals),
      PAD,
      mid,
      'left',
      row.best ? palette.text : row.known ? palette.price : palette.faint,
      row.best ? `600 ${font}` : font,
    )
    if (row.value === null || max <= 0) continue
    const share = Math.abs(row.value) / max
    const length = Math.max(1, share * half * BAR_SPAN)
    const up = row.value > 0
    g.globalAlpha = barAlpha(share)
    g.fillStyle = up ? palette.up : palette.down
    g.fillRect(up ? axis - length : axis, y + 1, length, ROW_HEIGHT - 2)
    g.globalAlpha = 1
    text(g, formatChange(row.value, units), up ? axis - 6 : axis + 6, mid, up ? 'right' : 'left', palette.text, font)
  }
  if (layout.chart && options.chart)
    drawChart(g, layout.chart.y, options.chart, hit?.type === 'chart' ? hit.bucket : null, options)
}

function drawHead(g: Context2D, { width, palette, font, lastDecimals, last }: BookDeltaDrawOptions) {
  g.fillStyle = palette.head
  g.fillRect(0, 0, width, HEAD_HEIGHT)
  if (!last) return
  const big = `500 ${withSize(font, 20)}`
  const value = last.price.toFixed(lastDecimals)
  const center = width / 2
  const mid = HEAD_HEIGHT / 2
  if (last.flash && last.direction !== 0) {
    const color = last.direction > 0 ? palette.up : palette.down
    g.font = big
    const span = g.measureText(value).width
    g.globalAlpha = 0.3
    g.fillStyle = color
    roundRect(g, center - span / 2 - 8, mid - 13, span + 16, 26, 4)
    g.globalAlpha = 1
    const x = center + span / 2 + 16
    g.beginPath()
    if (last.direction > 0) {
      g.moveTo(x, mid + 6)
      g.lineTo(x + 14, mid + 6)
      g.lineTo(x + 7, mid - 7)
    } else {
      g.moveTo(x, mid - 6)
      g.lineTo(x + 14, mid - 6)
      g.lineTo(x + 7, mid + 7)
    }
    g.closePath()
    g.fill()
  }
  text(g, value, center, mid, 'center', palette.text, big)
}

function drawChart(
  g: Context2D,
  y: number,
  chart: NonNullable<BookDeltaDrawOptions['chart']>,
  hovered: number | null,
  { width, palette, font, units, nowLabel }: BookDeltaDrawOptions,
) {
  g.fillStyle = palette.edge
  g.fillRect(0, y, width, 1)
  g.fillRect(0, y + CHART_HEIGHT - 1, width, 1)
  const top = y + 12
  const bottom = y + CHART_HEIGHT - 26
  const zero = (top + bottom) / 2
  const reach = (bottom - top) / 2
  const slot = width / BUCKETS
  const bar = slot * CHART_BAR
  let max = 0
  for (const value of chart.values) max = Math.max(max, Math.abs(value ?? 0))
  const small = withSize(font, 10)
  chart.values.forEach((value, i) => {
    const x = slot * i + (slot - bar) / 2
    if (value && max > 0) {
      const share = Math.abs(value) / max
      const length = Math.max(1, share * reach)
      g.globalAlpha = barAlpha(share)
      g.fillStyle = value > 0 ? palette.up : palette.down
      g.fillRect(x, value > 0 ? zero - length : zero, bar, length)
      g.globalAlpha = 1
    }
    text(
      g,
      bucketLabel(chart.starts[i], i === BUCKETS - 1, nowLabel),
      slot * i + slot / 2,
      y + CHART_HEIGHT - 12,
      'center',
      palette.muted,
      small,
    )
  })
  if (hovered === null || max <= 0) return
  const value = chart.values[hovered]
  if (!value) return
  // 小牌子放柱的右边，放不下才放左边：右边是更晚的格，挡住了也不要紧（演示里也是右边）。
  const label = formatChange(value, units)
  g.font = font
  const boxWidth = g.measureText(label).width + 12
  const boxHeight = 18
  const x = slot * hovered + (slot - bar) / 2
  const end =
    value > 0
      ? zero - Math.max(1, (Math.abs(value) / max) * reach)
      : zero + Math.max(1, (Math.abs(value) / max) * reach)
  const left = x + bar + 6 + boxWidth <= width - 4 ? x + bar + 6 : x - 6 - boxWidth
  const boxTop = Math.min(bottom - boxHeight, Math.max(top - 6, end - boxHeight / 2))
  g.fillStyle = value > 0 ? palette.up : palette.down
  roundRect(g, left, boxTop, boxWidth, boxHeight, 4)
  text(g, label, left + boxWidth / 2, boxTop + boxHeight / 2, 'center', palette.contrast, `600 ${font}`)
}

function roundRect(g: Context2D, x: number, y: number, width: number, height: number, radius: number) {
  g.beginPath()
  g.roundRect(x, y, width, height, radius)
  g.fill()
}

function text(g: Context2D, value: string, x: number, y: number, align: CanvasTextAlign, color: string, font: string) {
  g.font = font
  g.textAlign = align
  g.fillStyle = color
  g.fillText(value, x, y)
}

/** "12px Inter" → 换成 size 像素。 */
const withSize = (font: string, size: number) => font.replace(/\d+(?:\.\d+)?px/, `${size}px`)
