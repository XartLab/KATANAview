import type { Trade } from '@katanaview/chart'
import { layoutColumns, type LaidColumn } from '../kit/column-layout'
import type { Context2D } from '../kit/paint-protocol'
import type { QuantityUnits, SizeFormat } from '../kit/quantity-format'
import type { ColumnState } from '../kit/types'
import { formatTime } from '../kit/time-format'
import { formatSize, isLarge, notional } from './tape-model'

// 逐笔成交带的画法：Canvas2D，最新的一笔在最上面。照 OpenMarket 的 Tape：价格按方向上色（买绿卖红）、
// 最左边一条强度条看来单的强度与频率、大单加粗。默认颜色来自 CSS 变量（design/tokens.json）；
// 设置里改的颜色（照 ATAS Smart Tape 的配色项）盖在上面，留空就用主题色。

export type TapeColumnId = 'bar' | 'price' | 'size' | 'time'
export const TAPE_COLUMN_IDS: readonly TapeColumnId[] = ['bar', 'price', 'size', 'time']
export type TapeColumn = LaidColumn<TapeColumnId>

export const layoutTapeColumns = (columns: readonly ColumnState[], width: number): TapeColumn[] => layoutColumns(columns, width, TAPE_COLUMN_IDS)

/** altRow：隔行（第 2、4…行）的底色，null 不画。 */
export type TapePalette = { text: string; muted: string; buy: string; sell: string; neutral: string; altRow: string | null }

/** 设置里的买卖色，空串表示用主题色。 */
export type TapeColors = { buy: string; sell: string }

/** 主题色加上设置里改的颜色。read 按 CSS 变量名取主题色。主题没有隔行色：altRow 留空就不画隔行。 */
export function tapePalette(read: (name: string) => string, colors: TapeColors, altRow: string): TapePalette {
  return {
    text: read('--ink-100'),
    muted: read('--ink-300'),
    neutral: read('--ink-200'),
    buy: colors.buy || read('--pnl-up'),
    sell: colors.sell || read('--pnl-down'),
    altRow: altRow || null,
  }
}

export function readTapePalette(element: Element, colors: TapeColors, altRow: string): TapePalette {
  const style = getComputedStyle(element)
  return tapePalette((name) => style.getPropertyValue(name).trim(), colors, altRow)
}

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
  /** 最近一段的平均与最大金额（加粗与强度条用）。 */
  average: number
  max: number
  font: string
}

/** 强度条最短几像素：再小的成交也看得见一点。 */
const MIN_BAR = 2
const PAD = 8

export function drawTape(g: Context2D, trades: readonly Trade[], columns: readonly TapeColumn[], options: TapeDrawOptions): void {
  const { width, height, rowHeight, palette, units, size, decimals, milliseconds, average, max, font } = options
  g.clearRect(0, 0, width, height)
  g.textBaseline = 'middle'
  const rows = Math.min(trades.length, Math.ceil(height / rowHeight))
  for (let index = 0; index < rows; index += 1) {
    const trade = trades[index]
    const y = index * rowHeight
    const mid = y + rowHeight / 2
    // 隔行底色跟着行的位置走，不跟着成交走：新成交进来时底纹不动，只有文字往下推。
    if (palette.altRow && index % 2 === 1) {
      g.fillStyle = palette.altRow
      g.fillRect(0, y, width, rowHeight)
    }
    const color = trade.side === 'buy' ? palette.buy : trade.side === 'sell' ? palette.sell : palette.neutral
    const large = isLarge(trade, average)
    const rowFont = large ? `600 ${font}` : font
    for (const column of columns) {
      const { x, width: span } = column
      switch (column.id) {
        case 'bar': {
          const length = max > 0 ? Math.max(MIN_BAR, (notional(trade) / max) * (span - 4)) : MIN_BAR
          g.fillStyle = color
          g.fillRect(x + 2, y + 3, length, rowHeight - 6)
          break
        }
        case 'price':
          text(g, trade.price.toFixed(decimals), x + PAD, mid, 'left', color, rowFont)
          break
        case 'size':
          text(g, formatSize(trade, units, size), x + span - PAD, mid, 'right', palette.text, rowFont)
          break
        case 'time':
          text(g, formatTime(trade.time, milliseconds), x + span - PAD, mid, 'right', palette.muted, font)
          break
      }
    }
  }
}

function text(g: Context2D, value: string, x: number, y: number, align: CanvasTextAlign, color: string, font: string) {
  g.font = font
  g.textAlign = align
  g.fillStyle = color
  g.fillText(value, x, y)
}
