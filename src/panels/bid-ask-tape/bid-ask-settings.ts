// SPDX-License-Identifier: AGPL-3.0-only
import { tableAppearance, type TableAppearance } from '../kit/table/table-appearance'
import type { ColumnState, Settings } from '../kit/types'
import type { SpreadColors } from './bid-ask-draw'

// 面板设置 → Bid/Ask Tape 的显示参数：表格面板共用的外观，加 ATAS 的买、卖、价差内三个颜色与我们的价差外颜色，和毫秒。

export type BidAskView = TableAppearance & {
  columns: readonly ColumnState[]
  colors: SpreadColors
  milliseconds: boolean
}

const color = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

export function bidAskView(settings: Settings, columns: readonly ColumnState[]): BidAskView {
  return {
    ...tableAppearance(settings),
    columns,
    colors: {
      buy: color(settings.buyColor),
      sell: color(settings.sellColor),
      between: color(settings.betweenColor),
      outside: color(settings.outsideColor),
    },
    milliseconds: settings.milliseconds === true,
  }
}
