// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import type { DailyEntry } from '../../connections/sources/daily-prepare'

// 自选的缺日 K 补齐管哪些品种（W19，#2653 审查定）：TSP 的补齐只对 A 股（股票、ETF、指数）；我们也只对沪深京三所的品种问、标、汇总，
// 别的市场（加密、模拟行情、美股……）既不标行也不进表下的汇总——它们的「待配置」不是用户能处理的事，只是噪声。

const DAILY_VENUES = new Set(['XSHG', 'XSHE', 'BJSE'])

/** 这只品种在不在补日 K 的范围里：沪深京三所的股票、ETF、指数。 */
export const isDailyMarket = (ref: string): boolean => DAILY_VENUES.has(parseSymbolRef(ref).venue?.id ?? '')

/** locked：本机的仓库只读、存不了的那些；原因是整个仓库的（read_only、no_hard_links、lock_failed），哪一只都一样。 */
export type DailySummary = {
  preparing: string[]
  data: string[]
  config: string[]
  locked: { reason: string; refs: string[] }
}
/** 越靠后越要人动手：几只是在不同时候问的、原因不一样时，汇总给最靠后的那个。 */
const LOCKED: readonly string[] = ['read_only', 'lock_failed', 'no_hard_links']

/** 表下面的汇总：只数范围里的品种；齐了、在问、没问过的不数。 */
export function summarizeDaily(refs: readonly string[], entryOf: (ref: string) => DailyEntry | null): DailySummary {
  const out: DailySummary = { preparing: [], data: [], config: [], locked: { reason: '', refs: [] } }
  for (const ref of refs) {
    if (!isDailyMarket(ref)) continue
    const { state, reason = '' } = entryOf(ref) ?? {}
    if (state === 'preparing') out.preparing.push(ref)
    else if (state === 'unsupported' && LOCKED.includes(reason)) {
      if (LOCKED.indexOf(reason) > LOCKED.indexOf(out.locked.reason)) out.locked.reason = reason
      out.locked.refs.push(ref)
    } else if (state === 'unsupported') out.config.push(ref)
    else if (state && state !== 'ready' && state !== 'checking') out.data.push(ref)
  }
  return out
}
