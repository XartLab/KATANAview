// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from './datafeed'

// 补推主动方向（#2308）：数据源没给方向（side 是 unknown）的成交，不进买量也不进卖量，Delta 偏小、足迹的 Delta 整张是空的。
// 照 TradingView 的按 tick 计算（Tick-based calculations for Footprint, Volume Delta and CVD，
// tradingview.com/blog/en/tick-based-calculations-footprint-volume-delta-cvd-62523/，2026-11-25 读），次序：
// 1. 交易所给了方向的，原样用。
// 2. 买卖价规则：成交价 ≥ 成交前卖一算主动买，≤ 买一算主动卖；落在买一卖一中间的按离哪边近，正中间不判，落到下一步。
//    用 Trade.before；没有 before、或买一卖一不成立（卖一不高于买一、不是有限数）时跳过这一步，不猜。
// 3. tick 规则：比上一笔价格高算买、低算卖，平价沿用上一笔的方向；第一笔没有参照，留 unknown。
// 页面没写的两处由这里定（待核对：TradingView 实图）：「上一笔」包括交易所给了方向的成交（它的方向就是上一笔的方向）；
// 上一笔留了 unknown 时平价也留 unknown。
// 只改算出来的买卖量用的方向，不改原始成交；返回新对象，传进来的 Trade 不动。
// 状态（上一笔的价格与方向）只靠喂进来的顺序：同一串成交分几批喂、一次喂，结果一样。逐笔建柱每个 UTC 日各起一份，
// 所以一天的结果只取决于这一天的成交。

export type SideInferrer = (trade: Trade) => Trade

/** 买卖价规则的判断：买一卖一不成立、或价格正好在正中间时是 null。 */
function bySpread(trade: Trade): 'buy' | 'sell' | null {
  const quote = trade.before
  if (!quote || !Number.isFinite(quote.bid) || !Number.isFinite(quote.ask) || quote.ask <= quote.bid) return null
  if (trade.price >= quote.ask) return 'buy'
  if (trade.price <= quote.bid) return 'sell'
  const toAsk = quote.ask - trade.price
  const toBid = trade.price - quote.bid
  return toAsk < toBid ? 'buy' : toAsk > toBid ? 'sell' : null
}

export function sideInferrer(): SideInferrer {
  let lastPrice: number | null = null
  let lastSide: Trade['side'] = 'unknown'
  return (trade) => {
    let side = trade.side
    if (side === 'unknown') side = bySpread(trade) ?? 'unknown'
    if (side === 'unknown' && lastPrice !== null)
      side = trade.price > lastPrice ? 'buy' : trade.price < lastPrice ? 'sell' : lastSide
    lastPrice = trade.price
    lastSide = side
    return side === trade.side ? trade : { ...trade, side }
  }
}
