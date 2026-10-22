// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, type Dec } from './num.ts'
import type { InstrumentSpec } from './types.ts'

// 滑点（#433）：成交价相对「决定那一刻的到达价」的偏离。纯函数，盘口由调用方给，这一层不拿行情。
//
// 口径（我们自定的，照 IBKR 的到达价中间价基准，2026-10-20 读）：
// - 基准 = 到达价的中间价 (bid + ask) ÷ 2；市价单和限价单都用它。没记下到达价就是 computable: false，不拿成交价顶替。
// - 符号：正 = 对我们不利（成本），负 = 对我们有利。有利的一边必须保留为负，不夹到零、不丢掉。
//   照 #428 调研：Nautilus 只记不利一边、TradingView 把滑点并进价格，都不学。
// - 金额：线性 / 现货 / 股票 / 期货 = s·q·cv·(p − mid)，计价币；反向合约 = s·q·cv·(1/mid − 1/p)，基础币。
// - 基点 = s·(p − mid) ÷ mid × 10000，所有品种一样。
// - 限价单另给「相对限价的改善」（每单位价格）：买 = 限价 − 成交价，卖 = 成交价 − 限价，正 = 比限价好。
// - 部分成交就是数量更小的一笔成交，没有单独处理。
// s = +1 买、−1 卖；只看 side，不看开平（开空和平多的符号由 side 决定）。

export type SlippageFill = { side: 'buy' | 'sell'; price: string; qty: string }
export type SlippageIntent = {
  orderType: 'market' | 'limit'
  /** 限价单的限价 */
  limitPrice?: string
  /** 决定那一刻的盘口买一卖一（到达价）；没记下就是 null */
  arrival: { bid: string; ask: string } | null
}
export type Slippage =
  | { computable: false; reason: 'no_arrival' }
  | {
      computable: true
      /** 基准：到达价中间价 */
      benchmark: string
      /** 金额，带符号：正 = 对我们不利（成本），负 = 对我们有利。币种：线性/现货/股票是计价币，反向合约是基础币 */
      amount: string
      /** 基点，同样的符号约定 */
      bps: string
      /** 限价单：相对限价改善了多少（每单位价格，正 = 比限价好）；市价单没有这个字段 */
      limitImprovement?: string
    }

export function slippageOf(
  fill: SlippageFill,
  intent: SlippageIntent,
  spec: Pick<InstrumentSpec, 'kind' | 'contractSize'>,
): Slippage {
  if (!intent.arrival) return { computable: false, reason: 'no_arrival' }
  const mid: Dec = dec(intent.arrival.bid).plus(intent.arrival.ask).div(2)
  // 中间价为零或负（盘口没有有效价）时算不出基点，同样当作没有到达价。
  if (mid.lte(0)) return { computable: false, reason: 'no_arrival' }

  const sign = dec(fill.side === 'buy' ? '1' : '-1')
  const qty = dec(fill.qty)
  const price = dec(fill.price)
  const size = dec(spec.contractSize)
  const perUnit = spec.kind === 'inverse' ? dec('1').div(mid).minus(dec('1').div(price)) : price.minus(mid)
  const amount = sign.times(qty).times(size).times(perUnit)
  const bps = sign.times(price.minus(mid)).div(mid).times(10000)

  const base = { computable: true as const, benchmark: canon(mid), amount: canon(amount), bps: canon(bps) }
  if (intent.orderType !== 'limit' || intent.limitPrice === undefined) return base
  const limit = dec(intent.limitPrice)
  const improvement = fill.side === 'buy' ? limit.minus(price) : price.minus(limit)
  return { ...base, limitImprovement: canon(improvement) }
}
