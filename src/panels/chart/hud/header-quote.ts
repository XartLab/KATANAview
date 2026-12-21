// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Quote24h } from '@katanaview/market/instruments'
import { formatAmount, formatFunding } from '../../kit/symbol/watchlist-model'
import { formatVolume24h, volume24hLabel, type Volume24h } from './volume-24h'

// 图表头行情块的内容（纯函数）。照 OpenMarket 图表头（2026-10-17 读自其截图）：品种、周期、图型之后是几个「小标签在上、读数在下」的块（24H 成交额、持仓量、资金费率）。最新价不放标题栏（2026-12-02 用户定：本身就是看图，价在价格轴与图例上）；成交额、持仓量这类金额照自选的缩写加 K / M / B。
// 数据源没给的块整块不出现，不放「—」占位：没有行情时统计不画（工具条的这些位置不占宽度）。

export type HeaderStat = {
  id: 'volume24h' | 'turnover24h' | 'openInterest' | 'funding'
  label: string
  value: string
  tone: 'down' | null
}

const finite = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value)

/**
 * 有数据的统计块，按固定顺序。
 * 成交额与持仓量数据源给的都是计价货币的数（Quote24h 里只有 quoteVolume，没有按币计的成交量），所以叫「成交额」、带计价币写在数后面（13.8B USDT），
 * 不叫「成交量」：成交量是币的个数，13.8B 个 BTC 不可能（2026-10-17 评审）。
 * 「24H 成交量」（按币计，图上的柱加起来，#208）排在最前，成交额另放，名字区分开，不混着叫。
 * 持仓量、资金费率只有永续与期货的行情里才有；「下一事件」（结算、解锁……）没有任何数据源给，等有了再加，现在不放空块。
 */
export function headerStats(
  quote: Quote24h | null,
  quoteCurrency: string | null,
  volume: Volume24h | null = null,
): HeaderStat[] {
  const unit = quoteCurrency ? ` ${quoteCurrency}` : ''
  const stats: HeaderStat[] = []
  // 成交量是图上的柱算的（volume-24h.ts），不靠行情；只算到一部分时标签写算到哪。
  if (volume) stats.push({ id: 'volume24h', label: volume24hLabel(volume), value: formatVolume24h(volume), tone: null })
  if (!quote) return stats
  if (finite(quote.quoteVolume))
    stats.push({ id: 'turnover24h', label: t`24H 成交额`, value: formatAmount(quote.quoteVolume) + unit, tone: null })
  if (finite(quote.openInterest))
    stats.push({ id: 'openInterest', label: t`持仓量`, value: formatAmount(quote.openInterest) + unit, tone: null })
  if (finite(quote.fundingRate))
    stats.push({
      id: 'funding',
      label: t`资金费率`,
      value: formatFunding(quote.fundingRate),
      tone: quote.fundingRate < 0 ? 'down' : null,
    })
  return stats
}
