import type { Quote24h } from '@katanaview/market'
import { formatAmount, formatChange, formatFunding, formatPrice } from '../watchlist/watchlist-model'

// 图表头的价格与行情块的内容（纯函数）。照 OpenMarket 图表头（2026-10-17 读自其截图）：品种、周期、图型之后是大字最新价与 24 小时涨跌，
// 再是几个「小标签在上、读数在下」的块（24H 成交量、未平仓合约、资金费率）。数字的写法跟自选一致（千分位、成交额 K / M / B）。
// 数据源没给的块整块不出现，不放「—」占位：没有行情时价格与统计都不画（工具条的这些位置不占宽度）。

export type HeaderPrice = { last: string; change: string; tone: 'up' | 'down' | null }
export type HeaderStat = {
  id: 'volume24h' | 'openInterest' | 'funding'
  label: string
  value: string
  tone: 'down' | null
}

const finite = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value)

/** 最新价与 24 小时涨跌；没有行情（或价格不是数）是 null。 */
export function headerPrice(quote: Quote24h | null, precision: number | null): HeaderPrice | null {
  if (!quote || !finite(quote.last)) return null
  const change = finite(quote.changePercent) ? quote.changePercent : undefined
  return {
    last: formatPrice(quote.last, precision),
    change: formatChange(change),
    tone: change === undefined || change === 0 ? null : change > 0 ? 'up' : 'down',
  }
}

/**
 * 有数据的统计块，按固定顺序。持仓量、资金费率只有永续与期货的行情里才有；
 * 「下一事件」（结算、解锁……）没有任何数据源给，等有了再加，现在不放空块。
 */
export function headerStats(quote: Quote24h | null): HeaderStat[] {
  if (!quote) return []
  const stats: HeaderStat[] = []
  if (finite(quote.quoteVolume))
    stats.push({ id: 'volume24h', label: '24H 成交量', value: formatAmount(quote.quoteVolume), tone: null })
  if (finite(quote.openInterest))
    stats.push({ id: 'openInterest', label: '持仓量', value: formatAmount(quote.openInterest), tone: null })
  if (finite(quote.fundingRate))
    stats.push({
      id: 'funding',
      label: '资金费率',
      value: formatFunding(quote.fundingRate),
      tone: quote.fundingRate < 0 ? 'down' : null,
    })
  return stats
}
