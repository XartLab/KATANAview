// SPDX-License-Identifier: AGPL-3.0-only
import { boardOf, type Board } from './rules'
import type { CnPools } from './cn-pools-derived'
import type { DatasetRow } from './wire/dataset'
import type { CN_SENTIMENT_MARKETS } from './wire/cn/history'

// A 股分市场（#2368，跟踪票 #2164）：把涨停四池、全市场快照按「主板 / 创业板 / 科创板 / 北交所 / 沪 / 深」切开，情绪走势的 market 参数用它。
// 归属只认板块规则 boardOf（rules.ts，按代码段与交易所，出处在那里），不另写一套：
// - main 主板 = 沪主板 + 深主板；chinext 创业板；star 科创板；bse 北交所（920 段，2025-10-09 起新旧代码全部切到 920，boardOf 只认新段）。
// - sh 沪 = 沪主板 + 科创板；sz 深 = 深主板 + 创业板。三者的口径是「boardOf 认得出的股票」：基金、债券、B 股、指数（boardOf 是 null）不在任何一个市场里，
//   所以 沪 + 深 + 北交所 = 全部认得出的 A 股，主板 + 创业板 + 科创板 + 北交所 也一样。全 A（all）不过滤，什么行都算。

export type CnMarketScope = (typeof CN_SENTIMENT_MARKETS)[number]

const REF = /^(\d{6})\.(XSHG|XSHE|BJSE)$/

/** 一只股票（ref，600519.XSHG）的交易所与板块；不是 ref 或认不出板块是 null。 */
export function classifyCnSymbol(symbol: unknown): { venue: 'XSHG' | 'XSHE' | 'BJSE'; board: Board } | null {
  const match = typeof symbol === 'string' ? REF.exec(symbol) : null
  if (!match) return null
  const venue = match[2] as 'XSHG' | 'XSHE' | 'BJSE'
  const board = boardOf(venue, match[1]!)
  return board ? { venue, board } : null
}

/** 这只票在不在这个市场里。all 一律在；其余的认不出板块的不在。 */
export function inCnMarket(symbol: unknown, scope: CnMarketScope): boolean {
  if (scope === 'all') return true
  const found = classifyCnSymbol(symbol)
  if (!found) return false
  if (scope === 'sh') return found.venue === 'XSHG'
  if (scope === 'sz') return found.venue === 'XSHE'
  return found.board === scope
}

/** 把一批行按市场切一刀；all 原样返回。 */
export const filterCnMarket = (rows: readonly DatasetRow[], scope: CnMarketScope): DatasetRow[] =>
  scope === 'all' ? [...rows] : rows.filter((row) => inCnMarket(row.symbol, scope))

/** 四池按市场切一刀。认不出板块的票（unclassified，去重后的只数）在非全 A 的市场里被排除，调用方要把这个数写进「缺什么」，不悄悄丢。 */
export function filterPoolsByMarket(pools: CnPools, scope: CnMarketScope): { pools: CnPools; unclassified: number } {
  if (scope === 'all') return { pools, unclassified: 0 }
  const lost = new Set<string>()
  for (const rows of Object.values(pools))
    for (const row of rows) if (classifyCnSymbol(row.symbol) === null) lost.add(String(row.symbol))
  return {
    pools: {
      limitUp: filterCnMarket(pools.limitUp, scope),
      broken: filterCnMarket(pools.broken, scope),
      limitDown: filterCnMarket(pools.limitDown, scope),
      prevLimitUp: filterCnMarket(pools.prevLimitUp, scope),
    },
    unclassified: lost.size,
  }
}

/** 涨停池按连板数分档的只数：首板（streak 0 或缺也算首板，同 cnLadderRows）、2 板、3 板、4 板及以上。 */
export function limitUpTierCounts(limitUp: readonly DatasetRow[]): {
  tier1: number
  tier2: number
  tier3: number
  tier4Plus: number
} {
  const counts = { tier1: 0, tier2: 0, tier3: 0, tier4Plus: 0 }
  for (const row of limitUp) {
    const streak = typeof row.streak === 'number' && Number.isFinite(row.streak) ? Math.max(1, row.streak) : 1
    if (streak >= 4) counts.tier4Plus++
    else if (streak === 3) counts.tier3++
    else if (streak === 2) counts.tier2++
    else counts.tier1++
  }
  return counts
}
