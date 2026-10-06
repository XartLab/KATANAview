import type { Trade } from '@katanaview/chart'
import { layoutColumns, type LaidColumn } from '../kit/column-layout'
import type { ColumnState } from '../kit/types'
import { formatSize, formatTime, isLarge, notional, type TapeUnits } from './tape-model'

// 逐笔成交带的画法：Canvas2D，最新的一笔在最上面。照 OpenMarket 的 Tape：价格按方向上色（买绿卖红）、
// 最左边一条强度条看来单的强度与频率、大单加粗。颜色来自 CSS 变量（design/tokens.json）。

export type TapeColumnId = 'bar' | 'price' | 'size' | 'time'
export const TAPE_COLUMN_IDS: readonly TapeColumnId[] = ['bar', 'price', 'size', 'time']
export type TapeColumn = LaidColumn<TapeColumnId>

export const layoutTapeColumns = (columns: readonly ColumnState[], width: number): TapeColumn[] => layoutColumns(columns, width, TAPE_COLUMN_IDS)

export type TapePalette = { text: string; muted: string; buy: string; sell: string; neutral: string }

const css = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim()

export function readTapePalette(element: Element): TapePalette {
  const style = getComputedStyle(element)
  return { text: css(style, '--ink-100'), muted: css(style, '--ink-300'), buy: css(style, '--pnl-up'), sell: css(style, '--pnl-down'), neutral: css(style, '--ink-200') }
}

export type TapeDrawOptions = {
  width: number
  height: number
  rowHeight: number
  palette: TapePalette
  units: TapeUnits
  decimals: number
  /** 最近一段的平均与最大金额（加粗与强度条用）。 */
  average: number
  max: number
  font: string
}

/** 强度条最短几像素：再小的成交也看得见一点。 */
const MIN_BAR = 2
const PAD = 8

export function drawTape(g: CanvasRenderingContext2D, trades: readonly Trade[], columns: readonly TapeColumn[], options: TapeDrawOptions): void {
  const { width, height, rowHeight, palette, units, decimals, average, max, font } = options
  g.clearRect(0, 0, width, height)
  g.textBaseline = 'middle'
  const rows = Math.min(trades.length, Math.ceil(height / rowHeight))
  for (let index = 0; index < rows; index += 1) {
    const trade = trades[index]
    const y = index * rowHeight
    const mid = y + rowHeight / 2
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
          text(g, formatSize(trade, units), x + span - PAD, mid, 'right', palette.text, rowFont)
          break
        case 'time':
          text(g, formatTime(trade.time), x + span - PAD, mid, 'right', palette.muted, font)
          break
      }
    }
  }
}

function text(g: CanvasRenderingContext2D, value: string, x: number, y: number, align: CanvasTextAlign, color: string, font: string) {
  g.font = font
  g.textAlign = align
  g.fillStyle = color
  g.fillText(value, x, y)
}
