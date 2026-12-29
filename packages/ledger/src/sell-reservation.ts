// SPDX-License-Identifier: AGPL-3.0-only
import { bracketEntryOf } from './legs.ts'
import { D, dec, ZERO, type Dec } from './num.ts'
import type { Order } from './types.ts'

type ReservationOrder = Pick<
  Order,
  'id' | 'side' | 'accountId' | 'instrument' | 'qty' | 'filledQty' | 'state' | 'type' | 'parentId' | 'exchangeOrderId'
>

/** 持仓保护的第一腿没有标记，另一腿用 oco:<首腿> 指向它。普通算法子单不因此互撤。 */
export function sellGroup(order: ReservationOrder, entry = bracketEntryOf(order)): string {
  if (entry) return `bracket:${entry}`
  const tag = order.exchangeOrderId
  return tag?.startsWith('oco:') ? tag : `oco:${order.id}`
}

/**
 * 交易所报的可用余额是不是已经扣掉了这张卖单：只有自己单独挂着的限价单会冻结币。
 * 止盈止损成对的限价腿发出去的是触发市价单（OKX 的 tpOrdPx: -1），没触发前不冻结，当它冻结了就会放行超卖。
 */
export function balanceExcludes(order: ReservationOrder, orders: readonly ReservationOrder[]): boolean {
  if (order.type !== 'limit' || bracketEntryOf(order) || order.exchangeOrderId?.startsWith('oco:')) return false
  return !orders.some(
    (other) => other.exchangeOrderId === `oco:${order.id}` || (other.id === order.parentId && other.side === 'buy'),
  )
}

/** 同账户、同一份可卖余额的最大可成交挂卖量。历史成交不受撤单、改单豁免影响。 */
export function sellReservation<T extends ReservationOrder>(
  orders: readonly T[],
  accountId: string,
  scope: string | ((instrument: string) => boolean),
  include: (order: T) => boolean = (order) => order.state === 'working' || order.state === 'partial',
  limitsFrozen = false,
): { qty: Dec; total: Dec; orders: T[] } {
  const matches = typeof scope === 'string' ? (ref: string) => ref === scope : scope
  const buys = new Map<string, string>()
  for (const order of orders) {
    if (order.accountId === accountId && order.side === 'buy' && matches(order.instrument))
      buys.set(order.id, order.filledQty)
  }
  const groups = new Map<string, { entry: string | null; sold: Dec; live: T[] }>()
  for (const order of orders) {
    if (order.accountId !== accountId || order.side !== 'sell' || !matches(order.instrument)) continue
    // 算法卖单也可有同方向父单；只有买入父单或明确的括号标记才共用成交量。
    const entry = order.parentId && buys.has(order.parentId) ? order.parentId : bracketEntryOf(order)
    const active = include(order)
    if (!active && (!entry || order.filledQty === '0')) continue
    const key = sellGroup(order, entry)
    let group = groups.get(key)
    if (!group) {
      group = { entry, sold: ZERO, live: [] }
      groups.set(key, group)
    }
    if (entry) group.sold = group.sold.plus(order.filledQty)
    if (active) group.live.push(order)
  }
  let total = ZERO
  let excluded = ZERO
  const occupying: T[] = []
  for (const { entry, sold, live } of groups.values()) {
    const bought = entry ? buys.get(entry) : undefined
    const room = bought === undefined ? null : dec(bought).minus(sold)
    let maximum = ZERO
    let frozen = ZERO
    for (const order of live) {
      const left = dec(order.qty).minus(order.filledQty)
      const effective = room ? D.min(room, left) : left
      if (!effective.gt(0)) continue
      occupying.push(order)
      maximum = D.max(maximum, effective)
      if (limitsFrozen && balanceExcludes(order, orders)) frozen = D.max(frozen, effective)
    }
    total = total.plus(maximum)
    if (frozen.gt(0)) excluded = excluded.plus(frozen)
  }
  return { qty: excluded.isZero() ? total : total.minus(excluded), total, orders: occupying }
}
