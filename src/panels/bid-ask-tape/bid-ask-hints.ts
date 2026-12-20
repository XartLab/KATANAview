// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { unitName, type UnitSymbols } from '../kit/market/volume-unit'
import type { SpreadColumnId } from './bid-ask-draw'

// Bid/Ask Tape 的列头提示：Bid、Ask 两列是这一段的买一价、卖一价，不是量；量都在后面几列，固定按币，没有 $ / 币 的切换。

/** 写量的列（单位是币）。 */
export const QUANTITY_COLUMNS: readonly SpreadColumnId[] = ['delta', 'bidSize', 'between', 'askSize']

export function spreadColumnHint(id: SpreadColumnId, symbols: UnitSymbols): string {
  const unit = unitName('base', symbols)
  switch (id) {
    case 'time':
      return t({ message: '时间：这一段（买一卖一没变的那一阵）里第一笔成交的时间', context: 'tooltip' })
    case 'bid':
      return t({ message: 'Bid：这一段的买一价（价格，不是量）', context: 'tooltip' })
    case 'ask':
      return t({ message: 'Ask：这一段的卖一价（价格，不是量）', context: 'tooltip' })
    case 'delta':
      return t({
        message: `Delta：累计到这一行为止的 主动买 − 主动卖，正数带 +；表里全部数据一起累计，清空后从零开始。单位：${unit}`,
        context: 'tooltip',
      })
    case 'bidSize':
      return t({
        message: `Bid 成交：打在买一（含低于买一的扫穿）的成交量，也就是主动卖。单位：${unit}`,
        context: 'tooltip',
      })
    case 'between':
      return t({ message: `价差内：打在买一与卖一之间的成交量。单位：${unit}`, context: 'tooltip' })
    case 'askSize':
      return t({
        message: `Ask 成交：打在卖一（含高于卖一的扫穿）的成交量，也就是主动买。单位：${unit}`,
        context: 'tooltip',
      })
  }
}
