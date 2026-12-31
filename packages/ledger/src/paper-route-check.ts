// SPDX-License-Identifier: AGPL-3.0-only
import { dec, ZERO } from './num.ts'
import type { Side, Trade } from './types.ts'

type Leg = { account: string; instrument: string; price: string; qty: string; fee: string }
type Fill = Pick<
  Trade,
  'id' | 'accountId' | 'instrument' | 'side' | 'orderId' | 'kind' | 'deletedAt' | 'qty' | 'price' | 'fees'
>

// 网关按两段档位的顺序返回委托号。没有原报价或对应的委托号时不能用委托备注、价格或数组位置去猜成交。
export function paperRouteCheck(
  ticket: { side: Side; quote: string; legs: readonly Leg[]; conversion?: { legs: readonly Leg[] } },
  ids: readonly string[],
  fills: readonly Fill[],
) {
  const legs = [...ticket.legs, ...(ticket.conversion?.legs ?? [])]
  if (!legs.length || legs.length !== ids.length || ids.some((id) => !id) || new Set(ids).size !== ids.length)
    return null
  const byId = new Map<string, Fill[]>()
  const seen = new Set<string>()
  for (const fill of fills) {
    if (fill.deletedAt !== null || fill.kind !== 'fill' || !fill.orderId) continue
    if (seen.has(fill.id)) return null
    seen.add(fill.id)
    const group = byId.get(fill.orderId) ?? []
    group.push(fill)
    byId.set(fill.orderId, group)
  }
  return legs.map((leg, index) => {
    const id = ids[index]!
    const side = index < ticket.legs.length ? ticket.side : 'buy'
    const rows = byId.get(id) ?? []
    const issue: 'pending' | 'identity' | 'currency' | null = !rows.length
      ? 'pending'
      : rows.some((r) => r.accountId !== leg.account || r.instrument !== leg.instrument || r.side !== side)
        ? 'identity'
        : rows.some((r) => r.fees.some((f) => f.currency !== ticket.quote))
          ? 'currency'
          : null
    if (issue) return { id, leg, side, issue, qty: null, fees: null, priceCost: null, feeCost: null }
    const qty = rows.reduce((sum, r) => sum.plus(r.qty), ZERO)
    const fees = rows.reduce((sum, r) => r.fees.reduce((s, f) => s.plus(f.amount), sum), ZERO)
    // 数量不齐时不把少买或少卖的金额当成节省。
    if (!qty.eq(leg.qty))
      return { id, leg, side, issue: 'quantity' as const, qty, fees, priceCost: null, feeCost: null }
    const priceCost = rows
      .reduce((sum, r) => sum.plus(dec(r.price).minus(leg.price).times(r.qty)), ZERO)
      .times(side === 'buy' ? 1 : -1)
    const feeCost = fees.minus(leg.fee)
    return {
      id,
      leg,
      side,
      issue: priceCost.isZero() && feeCost.isZero() ? null : ('cost' as const),
      qty,
      fees,
      priceCost,
      feeCost,
    }
  })
}
