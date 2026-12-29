// SPDX-License-Identifier: AGPL-3.0-only
import { D, ZERO, type Dec } from './num.ts'

/**
 * 不超过目标的最大申报量：从 min 起、按 step 递增。
 * 卖出时传入总持仓，零头要一次卖完（深交所 3.3.8：余额不足 100 股的部分应当一次性申报卖出；上交所科创板投教同理）：
 * 持仓 350 股可以卖 150、250、350，不能卖 120；科创板 200 股起、1 股递增，不足 200 只能清掉全部。
 */
export function floorLot(want: Dec, step: Dec, min = step, sellHolding?: Dec): Dec {
  if (step.isZero()) return want
  const whole = want.lt(min) ? ZERO : want.minus(min).dividedToIntegerBy(step).times(step).plus(min)
  if (!sellHolding?.gt(0)) return whole
  if (want.eq(sellHolding) || (want.lt(min) && want.gte(sellHolding))) return sellHolding
  const odd = sellHolding.mod(step)
  if (!min.eq(step) || odd.isZero() || want.lt(odd)) return whole
  return D.max(whole, want.minus(odd).dividedToIntegerBy(step).times(step).plus(odd))
}
