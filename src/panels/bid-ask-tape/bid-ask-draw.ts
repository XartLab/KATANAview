// SPDX-License-Identifier: AGPL-3.0-only
import { layoutColumns, type LaidColumn } from '../kit/table/column-layout'
import type { Context2D } from '../kit/paint/paint-protocol'
import { formatQuantity, type SizeFormat } from '@katana-ui/react/quant/format'
import { formatTime } from '../../time/format'
import { withPlus } from '../kit/alerts/signed-text'
import type { ColumnState } from '../kit/types'
import type { SpreadRow } from './bid-ask-model'

// Bid/Ask Tape 的画法：Canvas2D，一行一段价差，最新的在最上面。配色照 ATAS 的 Buy / Sell / Between color：
// 打在卖一的量用买色、打在买一的量用卖色、价差内的用价差内色；这一行有扫穿时，那一列改用「价差外」色（#35 决定 3，
// 一个颜色照 #36 决定 1）。累计 Delta 按正负用买卖色。量是 0 的格子空着，只看有成交的那几列。

export type SpreadColumnId = 'time' | 'bid' | 'ask' | 'delta' | 'bidSize' | 'between' | 'askSize'
export const SPREAD_COLUMN_IDS: readonly SpreadColumnId[] = [
  'time',
  'bid',
  'ask',
  'delta',
  'bidSize',
  'between',
  'askSize',
]
export type SpreadColumn = LaidColumn<SpreadColumnId>

export const layoutSpreadColumns = (columns: readonly ColumnState[], width: number): SpreadColumn[] =>
  layoutColumns(columns, width, SPREAD_COLUMN_IDS)

export type SpreadPalette = {
  text: string
  muted: string
  buy: string
  sell: string
  between: string
  outside: string
  altRow: string | null
}

/** 设置里的颜色，空串表示用主题色。 */
export type SpreadColors = { buy: string; sell: string; between: string; outside: string }

/** 主题色加上设置里改的颜色。read 按 CSS 变量名取主题色。 */
export function spreadPalette(read: (name: string) => string, colors: SpreadColors, altRow: string): SpreadPalette {
  return {
    text: read('--ink-100'),
    muted: read('--ink-300'),
    buy: colors.buy || read('--pnl-up'),
    sell: colors.sell || read('--pnl-down'),
    between: colors.between || read('--trade-between'),
    outside: colors.outside || read('--trade-outside'),
    altRow: altRow || null,
  }
}

export function readSpreadPalette(element: Element, colors: SpreadColors, altRow: string): SpreadPalette {
  const style = getComputedStyle(element)
  return spreadPalette((name) => style.getPropertyValue(name).trim(), colors, altRow)
}

export type SpreadDrawOptions = {
  width: number
  height: number
  rowHeight: number
  palette: SpreadPalette
  font: string
  decimals: number
  size: SizeFormat
  milliseconds: boolean
}

const PAD = 8

/** 这一格的字与颜色；空串不画。 */
function cell(
  row: SpreadRow,
  id: SpreadColumnId,
  palette: SpreadPalette,
  { decimals, size, milliseconds }: SpreadDrawOptions,
): [string, string] {
  const amount = (value: number) => (value === 0 ? '' : formatQuantity(value, 'base', size))
  switch (id) {
    case 'time':
      return [formatTime(row.time, milliseconds), palette.muted]
    case 'bid':
      return [row.bid.toFixed(decimals), palette.text]
    case 'ask':
      return [row.ask.toFixed(decimals), palette.text]
    case 'delta':
      return [
        withPlus(formatQuantity(row.delta, 'base', size), row.delta),
        row.delta > 0 ? palette.buy : row.delta < 0 ? palette.sell : palette.text,
      ]
    case 'bidSize':
      return [amount(row.bidSize), row.belowBid ? palette.outside : palette.sell]
    case 'between':
      return [amount(row.betweenSize), palette.between]
    case 'askSize':
      return [amount(row.askSize), row.aboveAsk ? palette.outside : palette.buy]
  }
}

export function drawSpreadTape(
  g: Context2D,
  rows: readonly SpreadRow[],
  columns: readonly SpreadColumn[],
  options: SpreadDrawOptions,
): void {
  const { width, height, rowHeight, palette, font } = options
  g.clearRect(0, 0, width, height)
  g.textBaseline = 'middle'
  g.font = font
  const count = Math.min(rows.length, Math.ceil(height / rowHeight))
  for (let index = 0; index < count; index += 1) {
    const row = rows[index]
    const y = index * rowHeight
    // 隔行底纹跟着行的位置走，不跟着数据走：新的一行进来时底纹不动（跟磁带一样）。
    if (palette.altRow && index % 2 === 1) {
      g.fillStyle = palette.altRow
      g.fillRect(0, y, width, rowHeight)
    }
    for (const column of columns) {
      const [text, color] = cell(row, column.id, palette, options)
      if (!text) continue
      g.fillStyle = color
      g.textAlign = column.id === 'time' ? 'left' : 'right'
      g.fillText(text, column.id === 'time' ? column.x + PAD : column.x + column.width - PAD, y + rowHeight / 2)
    }
  }
}
