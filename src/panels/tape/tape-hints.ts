// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { QuantityUnits } from '@katana-ui/react/quant/format'
import { restingHeader, sameUnitHint, unitName, volumeHeader, type UnitSymbols } from '../kit/market/volume-unit'
import type { TapeColumnId } from './tape-draw'

// 智能磁带的列头提示（鼠标停在列头上看）：量纲、方向与钉在最上面的买一卖一两行怎么写，免得把挂单量当成交量读。

/** 带单位的列头：数量列跟着 $ / 币，挂单量列固定按币；其余列没有单位，用 fallback（设置里的列名）。 */
export function tapeColumnName(
  id: TapeColumnId,
  units: QuantityUnits,
  symbols: UnitSymbols,
  fallback: string | undefined,
): string | undefined {
  if (id === 'size') return volumeHeader(units, symbols)
  if (id === 'sizes') return restingHeader(symbols)
  return fallback
}

/** 列头的提示；强度条那一列没有列名，没有提示。 */
export function tapeColumnHint(id: TapeColumnId, units: QuantityUnits, symbols: UnitSymbols): string | undefined {
  switch (id) {
    case 'bar':
      return undefined
    case 'price':
      return t({
        message: '价格：这一笔的价格，按主动买或卖上色；打在价差内或扫穿买一卖一的，另用价差内外的颜色',
        context: 'tooltip',
      })
    case 'size': {
      const unit = unitName(units, symbols)
      return units === 'usd'
        ? t({
            message: `成交额等于价格乘数量，单位 ${unit}；上面用价格乘挂单量折成同一单位，没有盘口或缺价写「—」`,
            context: 'tooltip',
          })
        : t({
            message: `成交量：这一笔的数量，单位 ${unit}；上面买一和卖一两行是挂单量，单位相同；没有盘口就写「—」`,
            context: 'tooltip',
          })
    }
    case 'time':
      return t({ message: '时间：这一笔成交的时间', context: 'tooltip' })
    case 'tick':
      return t({
        message: '+/-：价格连续涨跌的第几笔，不变时沿用上一笔；超过 5 笔写成 +6 这样',
        context: 'tooltip',
      })
    case 'bids':
      return t({ message: '买一：成交时的买一价（设置里可改用成交前的）', context: 'tooltip' })
    case 'asks':
      return t({ message: '卖一：成交时的卖一价（设置里可改用成交前的）', context: 'tooltip' })
    case 'sizes': {
      const unit = unitName('base', symbols)
      return t({
        message: `挂单量是成交时买一和卖一的量，固定按币（${unit}）算，盘口里没有金额，不随美元或币切换`,
        context: 'tooltip',
      })
    }
    case 'avg': {
      const same = sameUnitHint(units, symbols)
      return t({ message: `平均量：合成的这一笔里每一笔平均多大。${same}`, context: 'tooltip' })
    }
  }
}
