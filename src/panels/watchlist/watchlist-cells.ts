// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { productName } from '@katanaview/market'
import { translateText } from '../../i18n/translate-message'
import {
  changeAmount,
  formatAmount,
  formatChange,
  formatChangeAmount,
  formatFunding,
  formatPrice,
  type ColumnId,
  type WatchRow,
} from '../kit/watchlist-model'

// 自选表一格的字与样子（从 WatchlistTable 拆出来，行为不变）；没有的数写「—」，悬停说为什么。

/** 没有数时悬停说为什么：读的时候才取字，切语言跟着变。 */
const dashHint = (column: ColumnId): string => {
  switch (column) {
    case 'symbol':
      return ''
    case 'price':
      return t({ message: '还没有价格：数据源没连，或者还没推过来', context: 'tooltip' })
    case 'changeAbs':
      return t({ message: '还没有 24 小时涨跌额：数据源没连，或者还没推过来', context: 'tooltip' })
    case 'change':
      return t({ message: '还没有 24 小时涨跌', context: 'tooltip' })
    case 'volume':
      return t({ message: '还没有 24 小时成交额', context: 'tooltip' })
    case 'oi':
      return t({ message: '数据源没给持仓量', context: 'tooltip' })
    case 'funding':
      return t({ message: '数据源没给资金费率', context: 'tooltip' })
  }
}

/** 一格的字与样子；没有的数写「—」，悬停说为什么。 */
export function cell(row: WatchRow, column: ColumnId): { text: string; tone?: 'up' | 'down'; title?: string } {
  const data = row.data
  const dash = (title: string) => ({ text: '—', title })
  switch (column) {
    case 'symbol':
      return { text: row.code }
    case 'price':
      return data ? { text: formatPrice(data.last, row.precision) } : dash(dashHint('price'))
    case 'changeAbs': {
      if (!data) return dash(dashHint('changeAbs'))
      const amount = changeAmount(data)
      // 颜色跟同一行的涨跌%一致（同一个符号来源）。
      const tone = data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined
      return amount === null
        ? dash(t({ message: '算不出涨跌额：数据源没给，涨跌幅又不能倒推出 24 小时前的价', context: 'tooltip' }))
        : { text: formatChangeAmount(amount, row.precision), tone }
    }
    case 'change':
      return data
        ? {
            text: formatChange(data.changePercent),
            tone: data.changePercent > 0 ? 'up' : data.changePercent < 0 ? 'down' : undefined,
          }
        : dash(dashHint('change'))
    case 'volume':
      return data ? { text: formatAmount(data.quoteVolume) } : dash(dashHint('volume'))
    case 'oi':
      return data?.openInterest !== undefined
        ? { text: formatAmount(data.openInterest) }
        : dash(row.product === 'spot' ? t({ message: '现货没有持仓量', context: 'tooltip' }) : dashHint('oi'))
    case 'funding': {
      if (row.product && row.product !== 'perp') {
        const product = translateText(productName(row.product))
        return dash(t({ message: `${product}没有资金费率，只有永续有`, context: 'tooltip' }))
      }
      if (data?.fundingRate === undefined) return dash(dashHint('funding'))
      return { text: formatFunding(data.fundingRate), tone: data.fundingRate < 0 ? 'down' : undefined }
    }
  }
}
