// SPDX-License-Identifier: AGPL-3.0-only
import { D, dec, ZERO, type Dec } from './num.ts'
import type { Order } from './types.ts'

/** 本机策略的委托号首段随订单落盘。反手平腿的编号属于未来入场，不能当作现仓批次。 */
export function strategyLeg(client: string | null | undefined) {
  const match =
    client && /^([ecgr])(\d+)\.(?:[a-f0-9]{24}\.)?(?:market|limit|stop|stop_limit)\.[a-f0-9]{24}$/.exec(client)
  if (!match) return null
  const key = Number(match[2])
  switch (match[1]) {
    case 'e':
      return { kind: 'entry', key } as const
    case 'r':
      return { kind: 'reverse', key } as const
    case 'g':
      return { kind: 'guard', key } as const
    default:
      return { kind: 'close', key } as const
  }
}

type Lot = { qty: Dec; average: Dec; spent: Map<string, Dec> }
/** 只记录无成交换仓后的批次归属。台账的实际成交、持仓成本和盈亏保持原样。 */
export type StrategyAllocation = {
  fill: string
  lots: { key: number; qty: string; average: string; spent: [string, string][] }[]
}
export type StrategyReduction = { lots: StrategyLots | undefined; lot: Lot | undefined; qty: Dec }

/** 会计盈亏仍按台账配对。策略的指定退出只消耗绑定批次，手平才按入场顺序收口。 */
export class StrategyLots extends Map<number, Lot> {
  snapshot(fill: string): StrategyAllocation {
    return {
      fill,
      lots: Array.from(this, ([key, lot]) => ({
        key,
        qty: lot.qty.toFixed(),
        average: lot.average.toFixed(),
        spent: Array.from(lot.spent, ([group, qty]) => [group, qty.toFixed()]),
      })),
    }
  }

  restore(allocation: StrategyAllocation) {
    this.clear()
    for (const { key, qty, average, spent } of allocation.lots)
      this.set(key, { qty: dec(qty), average: dec(average), spent: new Map(spent.map(([id, n]) => [id, dec(n)])) })
  }

  apply(before: Dec, after: Dec, price: string, order?: Order) {
    const leg = strategyLeg(order?.clientId)
    if (after.isZero() || before.times(after).lt(0)) this.clear()
    if (after.isZero()) return
    const delta = after.abs().minus(before.times(after).lt(0) ? ZERO : before.abs())
    if (delta.gt(0) && leg?.kind === 'entry' && !order?.reduceOnly) {
      const lot = this.get(leg.key)
      if (!lot) this.set(leg.key, { qty: delta, average: dec(price), spent: new Map() })
      else {
        const qty = lot.qty.plus(delta)
        lot.average = lot.average.times(lot.qty).plus(delta.times(price)).div(qty)
        lot.qty = qty
      }
      return
    }
    if (!delta.lt(0)) return
    const group = order?.exit && order.ocoGroupId
    const consume = (key: number, lot: Lot, amount: Dec) => {
      const used = D.min(amount, lot.qty)
      if (group) lot.spent.set(group, (lot.spent.get(group) ?? ZERO).plus(used))
      lot.qty = lot.qty.minus(used)
      if (lot.qty.isZero()) this.delete(key)
      return amount.minus(used)
    }
    let left = delta.negated()
    if (leg?.kind === 'guard' || leg?.kind === 'close') {
      const lot = this.get(leg.key)
      if (lot) left = consume(leg.key, lot, left)
    }
    for (const [key, lot] of this) {
      if (left.isZero()) break
      left = consume(key, lot, left)
    }
  }
}
