// SPDX-License-Identifier: AGPL-3.0-only
// 做市商 Gamma 敞口（GEX）与零 Gamma 位（#2448，给 #2451 用）。
// OpenAlgo（AGPL-3.0，提交 31a37b7）的 services/gex_service.py 算的是 Gamma × 持仓量 × 手数、看涨减看跌，
// 不换成金额，不同价位之间不可比，也没有零 Gamma 位。这里沿用它「看涨减看跌」的符号约定，换成
// 「现价变 1% 时要对冲的金额」，并求合计由负转正的现价。没有搬它的代码。
//
// **假设**：做市商持有看涨多头、看跌空头（客户卖看涨、买看跌）。这是这类读数的惯用假设，不是事实；
// 调用这两个函数的界面必须把这句话常驻显示（#2451 实现决定第 4 条）。
import { rawGreeks } from './black76.ts'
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

/**
 * 每个行权价在给定现价下的敞口：Gamma ×（看涨持仓量 − 看跌持仓量）× 乘数 × 现价² × 1%，计价货币。
 * 有一行算不出来（输入无效，或波动率 0 且现价正好等于行权价）返回 null。
 */
export function dealerGamma(chain: ChainInput, spot: number): { byStrike: number[]; total: number } | null {
  const exposure = rawExposure(chain, spot)
  return exposure.byStrike.every(Number.isFinite) && Number.isFinite(exposure.total) ? exposure : null
}

function rawExposure(chain: ChainInput, spot: number): { byStrike: number[]; total: number } {
  const byStrike = chain.strikes.map((row) => {
    // 同一行权价的看涨与看跌 Gamma 相同，算一次。
    const { gamma } = rawGreeks({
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

const bits = new DataView(new ArrayBuffer(8))

/** 正数 value 往上（steps > 0）或往下数第 |steps| 个可表示数。 */
function neighbour(value: number, steps: bigint): number {
  bits.setFloat64(0, value)
  bits.setBigInt64(0, bits.getBigInt64(0) + steps)
  return bits.getFloat64(0)
}

/** 从敞口为零的现价 from 往 bound 一侧逐步外扩（1、2、4… 个可表示数，最远到 bound），第一个非零敞口的符号与所在现价；一路都是零给 0。 */
function firstSign(chain: ChainInput, from: number, bound: number): { sign: number; spot: number } {
  const direction = bound > from ? 1n : -1n
  for (let step = 1n; from !== bound; step *= 2n) {
    let spot = neighbour(from, direction * step)
    if (direction > 0n ? spot >= bound : spot <= bound) spot = bound
    const { total } = rawExposure(chain, spot)
    if (total !== 0) return { sign: Math.sign(total), spot }
    if (spot === bound) break
  }
  return { sign: 0, spot: from }
}

/**
 * 零 Gamma 位：合计敞口由负转正的现价，在 [low, high] 里用二分法找。
 * 要求 low 处为负、high 处为正；同号、由正转负、端点为零（全区间无敞口）一律返回 no-sign-change，不猜。
 * 二分撞上敞口正好为零的点时再看它两侧：不是由负转正（多次穿越里的正转负、一段全零）同样返回 no-sign-change。
 * 区间无效或链里有算不出 Gamma 的行返回 bad-input。
 */
export function gammaFlip(chain: ChainInput, low: number, high: number): Result<number> {
  if (!(low > 0) || !(high > low) || !Number.isFinite(high)) return { ok: false, reason: 'bad-input' }
  let [a, b] = [low, high]
  const fa = rawExposure(chain, a).total
  const fb = rawExposure(chain, b).total
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) return { ok: false, reason: 'bad-input' }
  if (!(fa < 0 && fb > 0)) return { ok: false, reason: 'no-sign-change' }
  for (let step = 0; step < FLIP_ITERATIONS; step++) {
    const middle = a + 0.5 * (b - a)
    const fm = rawExposure(chain, middle).total
    if (!Number.isFinite(fm)) return { ok: false, reason: 'bad-input' }
    if (fm === 0) {
      // 两侧各自最远看到当前二分区间的端点，再收到紧邻的行权价上。
      let [low, high] = [a, b]
      for (const { strike } of chain.strikes) {
        if (strike < middle) low = Math.max(low, strike)
        if (strike > middle) high = Math.min(high, strike)
      }
      const [left, right] = [firstSign(chain, middle, low), firstSign(chain, middle, high)]
      if (left.sign < 0 && right.sign > 0) return { ok: true, value: middle }
      // 同号：撞上的零是舍入抵消或只碰一下，穿越在异号端点那一侧，接着二分；其余是正转负或两侧看不出符号。
      if (left.sign > 0 && right.sign > 0) b = left.spot
      else if (left.sign < 0 && right.sign < 0) a = right.spot
      else return { ok: false, reason: 'no-sign-change' }
      continue
    }
    if (fm < 0) {
      a = middle
    } else {
      b = middle
    }
  }
  return { ok: true, value: a + 0.5 * (b - a) }
}
