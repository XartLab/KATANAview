import type { ColumnState, Settings } from '../kit/types'
import type { TapeColors } from './tape-draw'
import type { SizeFormat, TapeSide, TapeUnits } from './tape-model'

// 面板设置 → 磁带的显示参数。设置项定义在 spec.tsx（外观照 ATAS Smart Tape 的设置，筛选照 OpenMarket 的 Tape），
// 这里只取值：设置窗已按字段类型校验过，取不到时按默认算。

export type TapeView = {
  side: TapeSide
  minNotional: number
  units: TapeUnits
  columns: readonly ColumnState[]
  /** 画在行上的颜色（买、卖、隔行），空串用主题色。 */
  colors: TapeColors
  /** 面板底色与表头颜色，空串用主题色。 */
  background: string
  headerBackground: string
  headerText: string
  fontSize: number
  rowHeight: number
  /** null：按品种的价格精度。 */
  priceDigits: number | null
  size: SizeFormat
  milliseconds: boolean
}

export const DEFAULT_FONT_SIZE = 12
export const DEFAULT_ROW_HEIGHT = 20
/** 行高至少比字高出这么多，字不会挤到相邻的行。 */
const ROW_GAP = 4

const color = (value: unknown) => typeof value === 'string' ? value.trim() : ''
/** 小数位设置：'auto' 是自动。 */
const digits = (value: unknown) => value === undefined || value === 'auto' ? null : Number(value)

export function tapeView(settings: Settings, columns: readonly ColumnState[]): TapeView {
  const fontSize = Number(settings.fontSize ?? DEFAULT_FONT_SIZE)
  return {
    side: settings.side === 'buy' || settings.side === 'sell' ? settings.side : 'all',
    minNotional: Number(settings.minNotional ?? 0),
    units: settings.units === 'base' ? 'base' : 'usd',
    columns,
    colors: { buy: color(settings.buyColor), sell: color(settings.sellColor), altRow: color(settings.altBackground) },
    background: color(settings.background),
    headerBackground: color(settings.headerBackground),
    headerText: color(settings.headerText),
    fontSize,
    rowHeight: Math.max(Number(settings.rowHeight ?? DEFAULT_ROW_HEIGHT), fontSize + ROW_GAP),
    priceDigits: digits(settings.priceDigits),
    size: { abbreviate: settings.abbreviate !== false, digits: digits(settings.sizeDigits) },
    milliseconds: settings.milliseconds === true,
  }
}
