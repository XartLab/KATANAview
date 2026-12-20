// SPDX-License-Identifier: AGPL-3.0-only
import type { QuantityUnits } from '@katana-ui/react/quant/format'
import { tableAppearance, type TableAppearance } from '../kit/table/table-appearance'
import type { ColumnState, Settings } from '../kit/types'
import type { TapeColors } from './tape-draw'
import type { TapeSide } from '../kit/tape-model'

// 面板设置 → 磁带的显示参数。设置项定义在 spec.tsx（外观是表格面板共用的那一套加 ATAS Smart Tape 的配色，筛选照 OpenMarket 的 Tape
// 与 ATAS 的 Filters），这里只取值：设置窗已按字段类型校验过，取不到时按默认算。

export type TapeView = TableAppearance & {
  side: TapeSide
  minNotional: number
  units: QuantityUnits
  columns: readonly ColumnState[]
  /** 买、卖、价差内、价差外、单笔高亮的颜色，空串用主题色。 */
  colors: TapeColors
  milliseconds: boolean
  /** 买一、卖一、挂单量列用成交前的（ATAS 的 Show Previous Level 1 Data），默认成交后的。 */
  previousLevel1: boolean
  /** 累计成交（ATAS 的 Show Cumulative Ticks）与它的量范围（按数量单位，上限 0 不设限）。 */
  cumulative: boolean
  cumulativeMin: number
  cumulativeMax: number
  /** 单笔高亮（ATAS 的 Separated Prints Filter，只在不累计时用）：量在范围里的那一行加底色；下限 0 关掉。 */
  separatedMin: number
  separatedMax: number
  /** Level 1 过滤（买一、卖一分开）：被吃那一边的挂单量低于对应阈值不显示，0 不过滤。 */
  level1BidMin: number
  level1AskMin: number
  /** 顶行显示当前买一卖一（ATAS 的 Current Best Bid / Best Ask）。 */
  showBest: boolean
  /** 速率指示的颜色阈值（笔/秒）：达到变橙，两倍变跌色；0 不上色。 */
  speedThreshold: number
  /** 速率的统计窗口（ATAS 的 Tape Speed Filter）与买方强弱的半衰期（Strength Filter），毫秒。 */
  speedWindowMs: number
  strengthHalfLifeMs: number
  showStrength: boolean
}

const color = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const amount = (value: unknown) => Math.max(0, Number(value ?? 0) || 0)

export function tapeView(settings: Settings, columns: readonly ColumnState[]): TapeView {
  return {
    ...tableAppearance(settings),
    side: settings.side === 'buy' || settings.side === 'sell' ? settings.side : 'all',
    minNotional: Number(settings.minNotional ?? 0),
    units: settings.units === 'base' ? 'base' : 'usd',
    columns,
    colors: {
      buy: color(settings.buyColor),
      sell: color(settings.sellColor),
      between: color(settings.betweenColor),
      outside: color(settings.outsideColor),
      separated: color(settings.separatedColor),
    },
    milliseconds: settings.milliseconds === true,
    previousLevel1: settings.previousLevel1 === true,
    cumulative: settings.cumulative === true,
    cumulativeMin: amount(settings.cumulativeMin),
    cumulativeMax: amount(settings.cumulativeMax),
    separatedMin: amount(settings.separatedMin),
    separatedMax: amount(settings.separatedMax),
    level1BidMin: amount(settings.level1BidMin),
    level1AskMin: amount(settings.level1AskMin),
    showBest: settings.showBest !== false,
    speedThreshold: amount(settings.speedThreshold),
    speedWindowMs: Math.max(1, Number(settings.speedWindow ?? 10) || 10) * 1000,
    strengthHalfLifeMs: Math.max(1, Number(settings.strengthWindow ?? 10) || 10) * 1000,
    showStrength: settings.showStrength !== false,
  }
}
