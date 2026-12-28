// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import type { DailyEntry } from '../../connections/sources/daily-prepare'

// 自选的缺日 K 补齐管哪些品种（W19，#2653 审查定）：TSP 的补齐只对 A 股（股票、ETF、指数）；我们也只对沪深京三所的品种问、标、汇总，
// 别的市场（加密、模拟行情、美股……）既不标行也不进表下的汇总——它们的「待配置」不是用户能处理的事，只是噪声。

const DAILY_VENUES = new Set(['XSHG', 'XSHE', 'BJSE'])

/** 这只品种在不在补日 K 的范围里：沪深京三所的股票、ETF、指数。 */
export const isDailyMarket = (ref: string): boolean => DAILY_VENUES.has(parseSymbolRef(ref).venue?.id ?? '')

export type DailySummary = { preparing: string[]; data: string[]; config: string[] }

/** 表下面的汇总：只数范围里的品种；齐了、在问、没问过的不数。 */
export function summarizeDaily(refs: readonly string[], entryOf: (ref: string) => DailyEntry | null): DailySummary {
  const out: DailySummary = { preparing: [], data: [], config: [] }
  for (const ref of refs) {
    if (!isDailyMarket(ref)) continue
    const state = entryOf(ref)?.state
    if (state === 'preparing') out.preparing.push(ref)
    else if (state === 'unsupported') out.config.push(ref)
    else if (state && state !== 'ready' && state !== 'checking') out.data.push(ref)
  }
  return out
}
