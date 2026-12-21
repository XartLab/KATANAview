// SPDX-License-Identifier: AGPL-3.0-only
import { layoutColumns, type LaidColumn } from '../kit/table/column-layout'
import type { Context2D } from '../kit/paint/paint-protocol'
import { formatCount, formatQuantity, type SizeFormat } from '@katana-ui/react/quant/format'
import type { ColumnState } from '../kit/types'
import { withPlus } from '../kit/alerts/signed-text'
import type { Highlights, PriceRow, SortKey } from './all-prices-model'

// 所有价格的画法：Canvas2D，一行一个档位。高亮照 ATAS（成交量、笔数的最大值；Bid、Ask 大的亮、小的暗；
// Delta 正的最大、负的最大），颜色用主题色：成交量最大的那一档就是 POC，用主题的 POC 色；Delta 用涨跌色。

export const ALL_PRICES_COLUMN_IDS: readonly SortKey[] = ['price', 'volume', 'trades', 'bid', 'ask', 'delta']
export type AllPricesColumn = LaidColumn<SortKey>

export const layoutPriceColumns = (columns: readonly ColumnState[], width: number): AllPricesColumn[] =>
  layoutColumns(columns, width, ALL_PRICES_COLUMN_IDS)

/** altRow：隔行（第 2、4…行）的底色，null 不画。scroll：右边滚动位置条的颜色。 */
export type AllPricesPalette = {
  text: string
  muted: string
  poc: string
  up: string
  down: string
  scroll: string
  altRow: string | null
}

/** 主题色加上设置里的隔行色。read 按 CSS 变量名取主题色。 */
export function allPricesPalette(read: (name: string) => string, altRow: string): AllPricesPalette {
  return {
    text: read('--ink-100'),
    muted: read('--ink-300'),
    poc: read('--poc'),
    up: read('--pnl-up'),
    down: read('--pnl-down'),
    scroll: read('--ink-400'),
    altRow: altRow || null,
  }
}

export function readAllPricesPalette(element: Element, altRow: string): AllPricesPalette {
  const style = getComputedStyle(element)
  return allPricesPalette((name) => style.getPropertyValue(name).trim(), altRow)
}

export type AllPricesDrawOptions = {
  width: number
  height: number
  rowHeight: number
  palette: AllPricesPalette
  font: string
  /** 价格的小数位。 */
  decimals: number
  /** 量（成交量、Bid、Ask、Delta）的写法；笔数只看缩写不缩写。 */
  size: SizeFormat
  /** 往下滚了几行。 */
  offset: number
}

const PAD = 8
/** 滚动位置条：宽、离右边、最短。 */
const SCROLL_WIDTH = 3
const SCROLL_INSET = 2
const SCROLL_MIN = 16

/** 这一格的字与颜色、加不加粗。 */
function cell(
  row: PriceRow,
  id: SortKey,
  marks: Highlights,
  palette: AllPricesPalette,
  decimals: number,
  size: SizeFormat,
): [string, string, boolean] {
  switch (id) {
    case 'price':
      return [row.price.toFixed(decimals), palette.text, false]
    case 'volume':
      return [
        formatQuantity(row.volume, 'base', size),
        row.volume === marks.volume ? palette.poc : palette.text,
        row.volume === marks.volume,
      ]
    case 'trades':
      return [
        formatCount(row.trades, size.abbreviate),
        row.trades === marks.trades ? palette.poc : palette.text,
        row.trades === marks.trades,
      ]
    // 照 ATAS：Bid、Ask 大的一方亮、小的一方暗，一样大都亮。谁大看 Delta（它已把浮点尾巴当成一样大）。
    case 'bid':
      return [formatQuantity(row.bid, 'base', size), row.delta > 0 ? palette.muted : palette.text, false]
    case 'ask':
      return [formatQuantity(row.ask, 'base', size), row.delta < 0 ? palette.muted : palette.text, false]
    case 'delta': {
      const max = row.delta === marks.maxDelta
      const min = row.delta === marks.minDelta
      return [
        withPlus(formatQuantity(row.delta, 'base', size), row.delta),
        max ? palette.up : min ? palette.down : palette.text,
        max || min,
      ]
    }
  }
}

/** 行已按要的顺序排好；从第 offset 行起画满可见的高度。 */
export function drawAllPrices(
  g: Context2D,
  rows: readonly PriceRow[],
  columns: readonly AllPricesColumn[],
  marks: Highlights,
  options: AllPricesDrawOptions,
): void {
  const { width, height, rowHeight, palette, font, decimals, size, offset } = options
  g.clearRect(0, 0, width, height)
  g.textBaseline = 'middle'
  const visible = Math.ceil(height / rowHeight)
  for (let index = 0; index < visible && offset + index < rows.length; index += 1) {
    const row = rows[offset + index]
    const y = index * rowHeight
    // 隔行底纹跟着表的行号走：滚动时底纹跟着行一起动。
    if (palette.altRow && (offset + index) % 2 === 1) {
      g.fillStyle = palette.altRow
      g.fillRect(0, y, width, rowHeight)
    }
    for (const column of columns) {
      const [text, color, bold] = cell(row, column.id, marks, palette, decimals, size)
      g.font = bold ? `600 ${font}` : font
      g.fillStyle = color
      g.textAlign = column.id === 'price' ? 'left' : 'right'
      g.fillText(text, column.id === 'price' ? column.x + PAD : column.x + column.width - PAD, y + rowHeight / 2)
    }
  }
  // 行比画布高时，右边画一条滚动位置（只表示位置，滚轮翻）。
  const pageRows = Math.floor(height / rowHeight)
  if (rows.length > pageRows && pageRows > 0) {
    const length = Math.max(SCROLL_MIN, (pageRows / rows.length) * height)
    const top = (offset / (rows.length - pageRows)) * (height - length)
    g.fillStyle = palette.scroll
    g.fillRect(width - SCROLL_WIDTH - SCROLL_INSET, top, SCROLL_WIDTH, length)
  }
}

/** 最多能往下滚几行：最后一行贴到底。 */
export const maxOffset = (rows: number, height: number, rowHeight: number) =>
  Math.max(0, rows - Math.floor(height / rowHeight))
