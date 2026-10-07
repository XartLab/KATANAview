import type { QuantityUnits } from '../kit/quantity-format'
import { tableAppearance, type TableAppearance } from '../kit/table-appearance'
import type { ColumnState, Settings } from '../kit/types'
import type { TapeColors } from './tape-draw'
import type { TapeSide } from './tape-model'

// 面板设置 → 磁带的显示参数。设置项定义在 spec.tsx（外观是表格面板共用的那一套加买卖色，筛选照 OpenMarket 的 Tape），
// 这里只取值：设置窗已按字段类型校验过，取不到时按默认算。

export type TapeView = TableAppearance & {
  side: TapeSide
  minNotional: number
  units: QuantityUnits
  columns: readonly ColumnState[]
  /** 买、卖的颜色，空串用主题色。 */
  colors: TapeColors
  milliseconds: boolean
}

const color = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export function tapeView(settings: Settings, columns: readonly ColumnState[]): TapeView {
  return {
    ...tableAppearance(settings),
    side: settings.side === 'buy' || settings.side === 'sell' ? settings.side : 'all',
    minNotional: Number(settings.minNotional ?? 0),
    units: settings.units === 'base' ? 'base' : 'usd',
    columns,
    colors: { buy: color(settings.buyColor), sell: color(settings.sellColor) },
    milliseconds: settings.milliseconds === true,
  }
}
