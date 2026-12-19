// SPDX-License-Identifier: AGPL-3.0-only
// 做市商 Gamma 敞口（GEX）与零 Gamma 位（#2448，给 #2451 用）。
// OpenAlgo（AGPL-3.0，提交 31a37b7）的 services/gex_service.py 算的是 Gamma × 持仓量 × 手数、看涨减看跌，
// 不换成金额，不同价位之间不可比，也没有零 Gamma 位。这里沿用它「看涨减看跌」的符号约定，换成
// 「现价变 1% 时要对冲的金额」，并求合计由负转正的现价。没有搬它的代码。
//
// **假设**：做市商持有看涨多头、看跌空头（客户卖看涨、买看跌）。这是这类读数的惯用假设，不是事实；
// 调用这两个函数的界面必须把这句话常驻显示（#2451 实现决定第 4 条）。
import { greeks } from './black76.ts'
import type { Result } from './types.ts'

export type ChainStrike = {
  strike: number
  /** 这个行权价的隐含波动率，小数。重算别的现价下的 Gamma 时保持不变（粘行权价）。 */
  vol: number
  /** 看涨持仓量，张。 */
  callOpenInterest: number
  /** 看跌持仓量，张。 */
  putOpenInterest: number
}

export type ChainInput = {
  strikes: readonly ChainStrike[]
  /** 到期年数。 */
  years: number
  rate: number
  /** 一张合约对应多少份标的。 */
  multiplier: number
}

/** 「现价变 1%」里的 1%。 */
const ONE_PERCENT = 0.01

/** 每个行权价在给定现价下的敞口：Gamma ×（看涨持仓量 − 看跌持仓量）× 乘数 × 现价² × 1%，计价货币。 */
export function dealerGamma(chain: ChainInput, spot: number): { byStrike: number[]; total: number } {
  const byStrike = chain.strikes.map((row) => {
    // 同一行权价的看涨与看跌 Gamma 相同，算一次。
    const { gamma } = greeks({
      forward: spot,
      strike: row.strike,
      years: chain.years,
      rate: chain.rate,
      vol: row.vol,
      kind: 'call',
    })
    return gamma * (row.callOpenInterest - row.putOpenInterest) * chain.multiplier * spot * spot * ONE_PERCENT
  })
  let total = 0
  for (const value of byStrike) total += value
  return { byStrike, total }
}

/** 求根的迭代上限与容差。依据：推导，区间每次减半，60 次后宽度是原来的 2⁻⁶⁰，远小于价格的最小变动。 */
const FLIP_ITERATIONS = 60

/**
 * 零 Gamma 位：合计敞口变号的现价，在 [low, high] 里用二分法找。
 * 区间两端同号，或端点敞口为零（全区间无敞口、区间里不翻转，或翻转了偶数次）返回 no-sign-change，不猜。
 */
export function gammaFlip(chain: ChainInput, low: number, high: number): Result<number> {
  if (!(low > 0) || !(high > low)) return { ok: false, reason: 'bad-input' }
  let [a, b] = [low, high]
  let fa = dealerGamma(chain, a).total
  const fb = dealerGamma(chain, b).total
  // 敞口为零不是翻转：端点取到零说明这一侧没有敞口（常是整条链的看涨与看跌持仓相抵），
  // 区间里没有可证的「由负转正」，照 #2448 的不变号契约带原因失败，不猜（#2457 审查）。
  if (fa === 0 || fb === 0) return { ok: false, reason: 'no-sign-change' }
  if (fa > 0 === fb > 0) return { ok: false, reason: 'no-sign-change' }
  for (let step = 0; step < FLIP_ITERATIONS; step++) {
    const middle = 0.5 * (a + b)
    const fm = dealerGamma(chain, middle).total
    if (fm === 0) return { ok: true, value: middle }
    if (fm > 0 === fa > 0) {
      a = middle
      fa = fm
    } else {
      b = middle
    }
  }
  return { ok: true, value: 0.5 * (a + b) }
}
