// SPDX-License-Identifier: AGPL-3.0-only
import { snapY, textOrigin } from '../kit/paint/display'
import { layoutColumns, type LaidColumn } from '../kit/table/column-layout'
import type { Context2D } from '../kit/paint/paint-protocol'
import { formatQuantity, type QuantityUnits, type SizeFormat } from '@katana-ui/react/quant/format'
import { formatTime } from '../../time/format'
import type { ColumnState } from '../kit/types'
import { formatAverage, formatSize, formatTick, isLarge, type TapeRow } from '../kit/tape-model'

// 逐笔成交带的画法：Canvas2D，最新的一笔在最上面。照 OpenMarket 的 Tape：价格按方向上色（买绿卖红）、
// 最左边一条强度条看来单的强度与频率、大单加粗。默认颜色来自 CSS 变量（@katana-ui/tokens 的 tokens.json）；
// 设置里改的颜色（照 ATAS Smart Tape 的配色项）盖在上面，留空就用主题色。
// 第二批照 ATAS：打在价差里、价差外（扫穿）的价格另上色（改的是文字色，跟 ATAS 一样）；单笔高亮给整行加底色；
// 合提醒的那一行（或数量那一格）铺提醒的底色。

export type TapeColumnId = 'bar' | 'price' | 'size' | 'time' | 'tick' | 'bids' | 'asks' | 'sizes' | 'avg'
export const TAPE_COLUMN_IDS: readonly TapeColumnId[] = [
  'bar',
  'price',
  'size',
  'time',
  'tick',
  'bids',
  'asks',
  'sizes',
  'avg',
]
export type TapeColumn = LaidColumn<TapeColumnId>

export const layoutTapeColumns = (columns: readonly ColumnState[], width: number): TapeColumn[] =>
  layoutColumns(columns, width, TAPE_COLUMN_IDS)

/** altRow：隔行（第 2、4…行）的底色，null 不画。separated：单笔高亮那一行的底色（画时减淡）。 */
export type TapePalette = {
  /** 画布铺的底色。 */
  background: string
  text: string
  muted: string
  buy: string
  sell: string
  neutral: string
  between: string
  outside: string
  separated: string
  altRow: string | null
}

/** 设置里的颜色，空串表示用主题色。 */
export type TapeColors = { buy: string; sell: string; between: string; outside: string; separated: string }

/** 主题色加上设置里改的颜色。read 按 CSS 变量名取主题色。主题没有隔行色：altRow 留空就不画隔行。 */
export function tapePalette(read: (name: string) => string, colors: TapeColors, altRow: string): TapePalette {
  return {
    background: read('--bg-100'),
    text: read('--ink-100'),
    muted: read('--ink-300'),
    neutral: read('--ink-200'),
    buy: colors.buy || read('--pnl-up'),
    sell: colors.sell || read('--pnl-down'),
    between: colors.between || read('--trade-between'),
    outside: colors.outside || read('--trade-outside'),
    separated: colors.separated || read('--poc'),
    altRow: altRow || null,
  }
}

export function readTapePalette(element: Element, colors: TapeColors, altRow: string): TapePalette {
  const style = getComputedStyle(element)
  return tapePalette((name) => style.getPropertyValue(name).trim(), colors, altRow)
}

export type BestLevel = { price: number; size: number }

export type TapeDrawOptions = {
  width: number
  height: number
  rowHeight: number
  palette: TapePalette
  units: QuantityUnits
  /** 数量的写法（缩写、小数位）。 */
  size: SizeFormat
  decimals: number
  milliseconds: boolean
  /** 买一、卖一、挂单量列用成交前的买一卖一（默认成交后的）。 */
  previousLevel1: boolean
  /** 最近一段的平均与最大金额（加粗与强度条用）。 */
  average: number
  max: number
  font: string
  /** 钉在最上面的当前卖一、买一（价格、量；盘口还没到是 null）；不传不画这两行。 */
  best?: { ask: BestLevel | null; bid: BestLevel | null }
  /** 这两行时间列写的字（主线程按界面语言翻好传进来，画线程里没有语言）。 */
  bestLabels?: { ask: string; bid: string }
  /** 这一行要不要加单笔高亮的底色。 */
  marked?: (row: TapeRow) => boolean
  /** 这一行合的提醒：底色，与铺满整行还是只铺数量那一格。 */
  alertOf?: (row: TapeRow) => { color: string; row: boolean } | null
}

/** 强度条最短几像素：再小的成交也看得见一点。 */
const MIN_BAR = 2
const PAD = 8
/** 单笔高亮、提醒的底色有多浓：设置里给的是实色，铺满一行太刺眼。 */
const MARK_ALPHA = 0.28

export function drawTape(
  g: Context2D,
  rows: readonly TapeRow[],
  columns: readonly TapeColumn[],
  options: TapeDrawOptions,
): void {
  const {
    width,
    height,
    rowHeight,
    palette,
    units,
    size,
    decimals,
    milliseconds,
    previousLevel1,
    average,
    max,
    font,
    marked,
    alertOf,
    best,
    bestLabels,
  } = options
  const sizeColumn = columns.find((column) => column.id === 'size')
  // 画布不透明（tape-painter）：clearRect 只会清成黑，再铺一层面板底色。
  g.clearRect(0, 0, width, height)
  g.fillStyle = palette.background
  g.fillRect(0, 0, width, height)
  g.textBaseline = 'middle'
  // 当前卖一在上、买一在下，钉在最上面，成交从它们下面开始。
  const pinned = best ? 2 : 0
  if (best) {
    drawBest(
      g,
      columns,
      width,
      0,
      rowHeight,
      'ask',
      best.ask,
      bestLabels?.ask ?? '',
      palette,
      decimals,
      units,
      size,
      font,
    )
    drawBest(
      g,
      columns,
      width,
      rowHeight,
      rowHeight,
      'bid',
      best.bid,
      bestLabels?.bid ?? '',
      palette,
      decimals,
      units,
      size,
      font,
    )
  }
  const count = Math.min(rows.length, Math.max(0, Math.ceil(height / rowHeight) - pinned))
  for (let index = 0; index < count; index += 1) {
    const row = rows[index]
    const y = (index + pinned) * rowHeight
    const mid = y + rowHeight / 2
    // 隔行底色跟着行的位置走，不跟着成交走：新成交进来时底纹不动，只有文字往下推。
    if (palette.altRow && index % 2 === 1) {
      g.fillStyle = palette.altRow
      g.fillRect(0, y, width, rowHeight)
    }
    if (marked?.(row)) tint(g, palette.separated, 0, y, width, rowHeight)
    // 提醒的底色盖在单笔高亮上面：整行，或只铺数量那一格（数量列藏起来时铺整行）。
    const alert = alertOf?.(row)
    if (alert) {
      if (alert.row || !sizeColumn) tint(g, alert.color, 0, y, width, rowHeight)
      else tint(g, alert.color, sizeColumn.x, y, sizeColumn.width, rowHeight)
    }
    const color = row.side === 'buy' ? palette.buy : row.side === 'sell' ? palette.sell : palette.neutral
    const priceColor =
      row.placement === 'outside' ? palette.outside : row.placement === 'between' ? palette.between : color
    const large = isLarge(row, average)
    const rowFont = large ? `600 ${font}` : font
    const quote = previousLevel1 ? row.before : row.after
    for (const column of columns) {
      const { x, width: span } = column
      const right = (value: string, fill: string, face = font) => {
        if (value) text(g, value, x + span - PAD, mid, 'right', fill, face)
      }
      switch (column.id) {
        case 'bar': {
          const length = max > 0 ? Math.max(MIN_BAR, (row.notional / max) * (span - 4)) : MIN_BAR
          g.fillStyle = color
          g.fillRect(x + 2, y + 3, length, rowHeight - 6)
          break
        }
        case 'price':
          text(g, row.price.toFixed(decimals), x + PAD, mid, 'left', priceColor, rowFont)
          break
        case 'size':
          right(formatSize(row, units, size), palette.text, rowFont)
          break
        case 'time':
          right(formatTime(row.time, milliseconds), palette.muted)
          break
        case 'tick':
          right(formatTick(row.tick), row.tick > 0 ? palette.buy : palette.sell)
          break
        case 'bids':
          if (quote) right(quote.bid.toFixed(decimals), palette.muted)
          break
        case 'asks':
          if (quote) right(quote.ask.toFixed(decimals), palette.muted)
          break
        case 'sizes':
          // 挂单量按币（盘口的量没有金额）。
          if (quote)
            right(
              `${formatQuantity(quote.bidSize, 'base', size)} / ${formatQuantity(quote.askSize, 'base', size)}`,
              palette.muted,
            )
          break
        case 'avg':
          right(formatAverage(row, units, size), palette.text)
          break
      }
    }
  }
}

/** 挂单量（币）按数量列的单位写：币照写，美元按 价格 × 数量 折算（量与成交行同一格式）；价或量不是有限数换算不了，写「—」。 */
export function bestSizeText(level: BestLevel | null, units: QuantityUnits, size: SizeFormat): string {
  if (level === null) return '—'
  const value = units === 'usd' ? level.price * level.size : level.size
  return Number.isFinite(value) ? formatQuantity(value, units, size) : '—'
}

/**
 * 钉住的最优价行：淡底色加价格、挂单量、时间列的位置写「卖一 / 买一」；盘口没到写「—」。
 * 挂单量与数量列同一个单位（币，或 $ 模式下的金额），一列里不混两种单位（#1663）。
 */
function drawBest(
  g: Context2D,
  columns: readonly TapeColumn[],
  width: number,
  y: number,
  rowHeight: number,
  side: 'ask' | 'bid',
  level: BestLevel | null,
  label: string,
  palette: TapePalette,
  decimals: number,
  units: QuantityUnits,
  size: SizeFormat,
  font: string,
) {
  const color = side === 'ask' ? palette.sell : palette.buy
  const mid = y + rowHeight / 2
  tint(g, color, 0, y, width, rowHeight)
  for (const column of columns) {
    const { x, width: span } = column
    if (column.id === 'price')
      text(g, level ? level.price.toFixed(decimals) : '—', x + PAD, mid, 'left', color, `600 ${font}`)
    else if (column.id === 'size')
      text(
        g,
        bestSizeText(level, units, size),
        x + span - PAD,
        mid,
        'right',
        level ? palette.text : palette.muted,
        font,
      )
    else if (column.id === 'time') text(g, label, x + span - PAD, mid, 'right', palette.muted, font)
  }
}

/** 淡底色：设置里给的是实色，铺满太刺眼。 */
function tint(g: Context2D, color: string, x: number, y: number, width: number, height: number) {
  g.globalAlpha = MARK_ALPHA
  g.fillStyle = color
  g.fillRect(x, y, width, height)
  g.globalAlpha = 1
}

function text(g: Context2D, value: string, x: number, y: number, align: CanvasTextAlign, color: string, font: string) {
  g.font = font
  g.fillStyle = color
  const ratio = (g as { ratio?: number }).ratio
  const origin = textOrigin(g, value, x, align, ratio)
  g.textAlign = origin.align
  g.fillText(value, origin.x, snapY(y, ratio))
}
