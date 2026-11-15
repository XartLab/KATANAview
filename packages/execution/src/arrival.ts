// SPDX-License-Identifier: AGPL-3.0-only
import type { Arrival } from '@katanaview/ledger'
import type { VenueQuote } from './types.ts'

// 到达价的取法（#1992，独立审的第 1 条）：决定那一刻取一个价，并如实记它是哪一种价、数据多旧。纯函数，行情由调用方给。
// 取价顺序：有盘口（买一卖一都有、都新）→ 买卖中间价（source 'mid'）；否则场所最新成交价（'last'）；再否则标记价（'mark'）；
// 都没有、或都超过新鲜度阈值 → null，滑点算不出，不拿别的价顶替。某一种价太旧就跳到下一种（不是整体放弃）。
// 新鲜度 = 取价时刻减这个价自己的数据时间戳。时间戳是我们收到它的时刻（交易所的时钟与我们的对不齐，不用它的）；断线后不再有新数据，
// 数据自然越来越旧、超阈值作废（场所自己也在断线时清掉缓存）。
// 阈值 ARRIVAL_MAX_AGE_MS 没有测量依据：10 秒是占位，待定，挂测量票 #2011（量真实行情的推送间隔与过期的价对 bps 的影响后再定）。

/** 到达价允许的最大陈旧度（毫秒）。待定（#2011）：占位值，量过再改。 */
export const ARRIVAL_MAX_AGE_MS = 10_000

export function pickArrival(
  quote: VenueQuote | null | undefined,
  now: number,
  maxAgeMs: number = ARRIVAL_MAX_AGE_MS,
): Arrival | null {
  if (!quote) return null
  // 时间戳比 now 还新（两个时钟差一点）算刚收到；记下来的数据时间戳不晚于取价时刻
  const fresh = (time: number) => now - time <= maxAgeMs
  const stamp = (time: number) => Math.min(time, now)
  if (quote.book && fresh(quote.book.time))
    return {
      time: now,
      bid: quote.book.bid,
      ask: quote.book.ask,
      last: null,
      mark: null,
      source: 'mid',
      dataTime: stamp(quote.book.time),
    }
  if (quote.last && fresh(quote.last.time))
    return {
      time: now,
      bid: null,
      ask: null,
      last: quote.last.price,
      mark: null,
      source: 'last',
      dataTime: stamp(quote.last.time),
    }
  if (quote.mark && fresh(quote.mark.time))
    return {
      time: now,
      bid: null,
      ask: null,
      last: null,
      mark: quote.mark.price,
      source: 'mark',
      dataTime: stamp(quote.mark.time),
    }
  return null
}
