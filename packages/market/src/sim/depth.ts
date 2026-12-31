// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel } from '@katanaview/chart/datafeed'
import { ASK, BID, levelAmount } from './levels'
import type { SimInstrument } from './minute'
import { lastTouch } from './trades'

// 模拟盘口：任意时刻的整本都是「种子 + 时间」的纯函数，可以随时算、每次一样；增量就是前后两本的差。
// - 最优买卖价就是最近一笔成交的成交后买一卖一（trades.ts）；价差里没有挂单。
// - 每侧覆盖最优价往外 BAND 的价格范围（相对最近成交价，最多 MAX_TICKS 个价位）；每档的量见 levels.ts。
// - 要合并档位时（盘口历史）按桶合并：买盘往下归到桶的下沿、卖盘往上归到上沿，跟 DOM 合并档位一样；只截前 depth 个桶时
//   只算这些桶覆盖到的价位，不先算整本。

/** 每侧最多 MAX_TICKS 个价位：每 100ms 算一本，SIM1 一本约 2–3ms。 */
const BAND = 0.02
const MAX_TICKS = 4000

export type SimBook = { bids: DepthLevel[]; asks: DepthLevel[] }

/**
 * time 时的整本：买盘从高到低、卖盘从低到高；起点之前是空的。group 是几个最小价位一桶（默认 1，不合并）；
 * depth 是每侧从最优价所在的桶往外数几个桶（默认不限）。空桶不给。
 */
export function simDepth(
  instrument: SimInstrument,
  time: number,
  group = 1,
  depth = Infinity,
  liquidity = instrument,
): SimBook {
  const top = lastTouch(instrument, time)
  if (!top) return { bids: [], asks: [] }
  const factor = 10 ** instrument.precision
  const reach = Math.min(MAX_TICKS, Math.ceil(top.price * BAND))
  const bids: DepthLevel[] = []
  const asks: DepthLevel[] = []
  // 买盘往下归、卖盘往上归；桶序号乘 group 就是桶的价位。
  const firstBid = Math.floor(top.bid / group)
  const firstAsk = Math.ceil(top.ask / group)
  let bidBucket = NaN
  let askBucket = NaN
  for (let k = 0; k <= reach; k += 1) {
    const bid = top.bid - k
    const bucket = Math.floor(bid / group)
    if (bid <= 0 || firstBid - bucket >= depth) break
    const amount = levelAmount(liquidity, BID, bid, k, time)
    if (amount <= 0) continue
    if (bucket === bidBucket) bids[bids.length - 1].amount += amount
    else bids.push({ price: (bucket * group) / factor, amount })
    bidBucket = bucket
  }
  for (let k = 0; k <= reach; k += 1) {
    const ask = top.ask + k
    const bucket = Math.ceil(ask / group)
    if (bucket - firstAsk >= depth) break
    const amount = levelAmount(liquidity, ASK, ask, k, time)
    if (amount <= 0) continue
    if (bucket === askBucket) asks[asks.length - 1].amount += amount
    else asks.push({ price: (bucket * group) / factor, amount })
    askBucket = bucket
  }
  return { bids, asks }
}
