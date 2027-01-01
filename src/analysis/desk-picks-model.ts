// SPDX-License-Identifier: AGPL-3.0-only
import { cnLimitPricesOf } from '@katanaview/market/cn-intraday-signals'

/** 离涨停还差百分之几（从现在的价往上算）；没有涨停价（新股）或没有昨收是 null。 */
export function roomToLimit(
  quote: { symbol: string; name: string; prevClose: number | null; change: number | null },
  time: number,
): number | null {
  const { symbol, name, prevClose, change } = quote
  if (prevClose === null || change === null) return null
  const limits = cnLimitPricesOf({ symbol, name, prevClose }, time)
  if (!limits) return null
  return Math.max(0, (limits.up / (prevClose * (1 + change / 100)) - 1) * 100)
}
