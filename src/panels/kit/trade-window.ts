// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, Trade } from '@katanaview/chart'

export const TICK_PAGE = 5000
const TICK_PAGES = 20

/** 逐笔分页不足以覆盖区间时返回 null，由调用方决定是否改用 K 线。 */
export async function loadTradeWindow(
  feed: Datafeed,
  ref: string,
  start: number,
  end: number,
  signal: AbortSignal,
): Promise<Trade[] | null> {
  if (!feed.getTrades) return null
  const seen = new Set<string>()
  const points: Trade[] = []
  let until = end
  for (let page = 0; page < TICK_PAGES; page++) {
    const trades = await feed.getTrades({ symbol: ref, start, end: until, limit: TICK_PAGE, signal })
    let fresh = 0
    for (const trade of trades) {
      if (seen.has(trade.id)) continue
      seen.add(trade.id)
      fresh++
      points.push(trade)
    }
    if (trades.length < TICK_PAGE) return points
    // 同一毫秒的可能被页尾截开：下一页从这一毫秒（含）往前取，靠 id 去重；一页里全是同一毫秒又没有新的，拉不下去了
    if (fresh === 0) return null
    until = trades[0].time
  }
  return null
}
