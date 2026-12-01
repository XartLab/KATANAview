// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatAxisPrice } from '@katanaview/chart'
import type { Quote24h } from '@katanaview/market/instruments'
import { formatAmount, formatChange, formatFunding } from '../kit/watchlist-model'
import type { LastClose } from './last-close'
import { formatVolume24h, volume24hLabel, type Volume24h } from './volume-24h'

// 图表头的价格与行情块的内容（纯函数）。照 OpenMarket 图表头（2026-10-17 读自其截图）：品种、周期、图型之后是大字最新价与 24 小时涨跌，
// 再是几个「小标签在上、读数在下」的块（24H 成交额、持仓量、资金费率）。价格用图表自己的写法（formatAxisPrice，按品种精度、不带千分位，跟价格轴、图例、买卖条是同一种）；成交额、持仓量这类金额照自选的缩写加 K / M / B。
// 数据源没给的块整块不出现，不放「—」占位：没有行情时价格与统计都不画（工具条的这些位置不占宽度）。

export type HeaderPrice = { last: string; change: string | null; tone: 'up' | 'down' | null }
export type HeaderStat = {
  id: 'volume24h' | 'turnover24h' | 'openInterest' | 'funding'
  label: string
  value: string
  tone: 'down' | null
}

const finite = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value)

/**
 * 最新价与 24 小时涨跌。价是图上最后一根的收盘（跟价格轴、图例同一个数，2026-10-17 评审：头上 107,740.6、轴上 107738.5 会让人不信），
 * 图还没有数据时没有价（null）。涨跌幅按 24 小时前的开盘价算：行情给的 last 与涨跌幅反推出开盘价，再拿这个收盘价去比；
 * 没有行情（或反推不出来）时只有价、没有涨跌。
 * rescaled：图上的价跟行情不在同一个标度上（后复权，#460：图上的最后一根乘了复权因子，行情是真实成交价），
 * 这时拿图上的价跟行情的开盘价比会差出整个因子，涨跌直接用行情的涨跌幅（同一天里两边按同一个比例调，涨跌幅不变）。
 */
export function headerPrice(last: LastClose | null, quote: Quote24h | null, rescaled = false): HeaderPrice | null {
  if (!last || !Number.isFinite(last.close)) return null
  const open = quote && finite(quote.changePercent) ? quote.last / (1 + quote.changePercent / 100) : Number.NaN
  // 按显示的两位小数取整：浮点误差（99999.99999999999）不能把「0.00%」变成「+0.00%」。
  let change: number | undefined
  if (rescaled) change = quote && finite(quote.changePercent) ? Math.round(quote.changePercent * 100) / 100 : undefined
  else change = Number.isFinite(open) && open > 0 ? Math.round((last.close / open - 1) * 10_000) / 100 : undefined
  return {
    last: formatAxisPrice(last.close, last.precision),
    change: change === undefined ? null : formatChange(change),
    tone: change === undefined || change === 0 ? null : change > 0 ? 'up' : 'down',
  }
}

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
