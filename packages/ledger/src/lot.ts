// SPDX-License-Identifier: AGPL-3.0-only
import { floorSell, oddLot as oddUnits } from './lot-core.ts'
import { sellReservation } from './sell-reservation.ts'
import { D, ZERO, parseDec, canon, type Dec } from './num.ts'
import type { Account, Order, Side } from './types.ts'

/** 深交所 3.3.8 的余额扣挂卖余量，不扣今日买入。T+1 可卖上限另算。 */
export function sellBalance(held: Dec, reserved: Dec): Dec {
  return D.max(ZERO, held.minus(reserved))
}

export function liveSellBalance(
  held: Dec,
  orders: readonly Order[],
  accountId: string,
  instrument: string,
  include?: (order: Order) => boolean,
): Dec {
  return sellBalance(held, sellReservation(orders, accountId, instrument, include).qty)
}

/** 可一次带走的零头。逐股递增的板块只有余额低于起报量时才有例外。 */
export function oddLot(balance: Dec, step: Dec, min: Dec): Dec {
  if (!balance.gt(0) || !step.gt(0)) return ZERO
  if (!min.gt(0)) min = step
  const scale = Math.max(balance.dp()!, step.dp()!, min.dp()!)
  return new D(oddUnits(units(balance, scale), units(step, scale), units(min, scale))).shiftedBy(-scale)
}

function units(value: Dec, scale: number) {
  const n = value.shiftedBy(scale)
  if (!n.isInteger() || n.isNegative() || n.gt(Number.MAX_SAFE_INTEGER)) throw new RangeError('数量超出安全整数范围')
  return n.toNumber()
}

/**
 * 不超过目标的最大申报量：从 min 起、按 step 递增。
 * 只有适用零股规则的股票卖出才传入余额（深交所 3.3.8、上交所科创板投教）：
 * 持仓 350 股可以卖 150、250、350，不能卖 120；科创板 200 股起、1 股递增，不足 200 只能清掉全部。
 */
export function floorLot(want: Dec, step: Dec, min = step, sellHolding?: Dec): Dec {
  if (step.isZero()) return want
  if (!want.gt(0)) return ZERO
  if (!min.gt(0)) min = step
  const balance = sellHolding?.gt(0) ? sellHolding : ZERO
  const scale = Math.max(step.dp()!, min.dp()!, balance.dp()!)
  // 目标是人填的，多大都有可能：算到能精确表示的最大数为止，结果小于目标，照常按「数量不对」「钱不够」拒
  const most = new D(Number.MAX_SAFE_INTEGER).shiftedBy(-scale)
  const result = floorSell(
    units(D.min(want, most).dp(scale, D.ROUND_DOWN), scale),
    units(step, scale),
    units(min, scale),
    units(balance, scale),
  )
  return new D(result).shiftedBy(-scale)
}

/** TWAP 时间表在下单前和本机撮合共用。末片只放剩余量，时间是计划时刻，不保证成交。 */
export function twapPlan(quantity: string, size: string, step: string, interval: string) {
  const qty = parseDec(quantity),
    limit = parseDec(size),
    lot = parseDec(step),
    seconds = parseDec(interval)
  if (!qty?.gt(0) || !limit?.gt(0) || !lot?.gt(0) || !seconds?.gt(0) || !seconds.isInteger() || !qty.mod(lot).isZero())
    return null
  const piece = floorLot(limit, lot)
  if (!piece.gt(0) || piece.gt(qty)) return null
  const leftover = qty.mod(piece)
  const count = qty
    .dividedToIntegerBy(piece)
    .plus(leftover.isZero() ? 0 : 1)
    .toNumber()
  const intervalMs = seconds.times(1000).toNumber()
  const duration = count * intervalMs
  if (!Number.isSafeInteger(duration)) return null
  return { size: canon(piece), count, tail: canon(leftover.isZero() ? piece : leftover), intervalMs, duration }
}

export function allowsExactClose(account: Account, side: Side, reduceOnly: boolean, allowShort: boolean) {
  return (
    (account.paper?.market === 'crypto' || account.source === 'replay') &&
    (reduceOnly || (side === 'sell' && !allowShort))
  )
}

/** 逐笔成交可留下非整步余量。只在精确全平时使用它，部分卖出只按规格取整。 */
export function floorQuantity(want: Dec, step: Dec, min: Dec, balance?: Dec): Dec {
  if (balance && want.eq(balance)) return want
  if (want.lt(min)) return ZERO
  return floorLot(want, step, min)
}

export function validQuantity(qty: Dec, step: Dec, min: Dec, balance?: Dec) {
  return qty.isFinite() && qty.gt(0) && qty.eq(floorQuantity(qty, step, min, balance))
}
