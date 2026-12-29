// SPDX-License-Identifier: AGPL-3.0-only
import { guardedQty } from './legs.ts'
import { D, ZERO, type Dec } from './num.ts'
import type { Order } from './types.ts'

/** 深交所 3.3.8 的余额扣挂卖余量，不扣今日买入。T+1 可卖上限另算。 */
export function sellBalance(held: Dec, reserved: Dec): Dec {
  return D.max(ZERO, held.minus(reserved))
}

export function liveSellBalance(held: Dec, liveOrders: readonly Order[], accountId: string, instrument: string): Dec {
  let reserved = ZERO
  for (const order of liveOrders) {
    if (order.side === 'sell' && order.accountId === accountId && order.instrument === instrument)
      reserved = reserved.plus(
        guardedQty(order, order.parentId ? liveOrders.find((parent) => parent.id === order.parentId) : undefined),
      )
  }
  return sellBalance(held, reserved)
}

/** 可一次带走的零头。逐股递增的板块只有余额低于起报量时才有例外。 */
export function oddLot(balance: Dec, step: Dec, min: Dec): Dec {
  if (balance.lt(min)) return balance
  return min.eq(step) ? balance.mod(step) : ZERO
}

/**
 * 不超过目标的最大申报量：从 min 起、按 step 递增。
 * 卖出时传入扣除挂卖后的余额，零头要一次卖完（深交所 3.3.8：余额不足 100 股的部分应当一次性申报卖出；上交所科创板投教同理）：
 * 持仓 350 股可以卖 150、250、350，不能卖 120；科创板 200 股起、1 股递增，不足 200 只能清掉全部。
 */
export function floorLot(want: Dec, step: Dec, min = step, sellHolding?: Dec): Dec {
  if (step.isZero()) return want
  const whole = want.lt(min) ? ZERO : want.minus(min).dividedToIntegerBy(step).times(step).plus(min)
  if (!sellHolding?.gt(0)) return whole
  if (want.eq(sellHolding) || (want.lt(min) && want.gte(sellHolding))) return sellHolding
  const odd = oddLot(sellHolding, step, min)
  if (!min.eq(step) || odd.isZero() || want.lt(odd)) return whole
  return D.max(whole, want.minus(odd).dividedToIntegerBy(step).times(step).plus(odd))
}
