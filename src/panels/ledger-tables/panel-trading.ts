// SPDX-License-Identifier: AGPL-3.0-only
import { D, dec, exitLegOf, type Account, type Order } from '@katanaview/ledger'
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import type { DomOrderMark } from './click-orders'

// 盘口点价下单的纯函数（#1700）：委托 → 盘口标记、价位 → 价格串、数量预设、改价走改单还是撤了重下（走哪条看网关报的场所能力，host.execution.canAmend）。
// 下单、改单、撤单都不在这里发：主线程的 use-panel-trading.ts 经 host.execution（唯一入口，决策记录 0016、0029）发给服务里的网关。

/** 价位（最小变动价位的整数倍）→ 价格串：十进制算，不经浮点（60000.1 不会变成 60000.10000000001）。 */
export const priceOfTicks = (ticks: number, tick: number): string => new D(ticks).times(new D(String(tick))).toFixed()

/** 价格串 → 价位（四舍五入到最小变动价位）；不是正数是 null。 */
export function ticksOfPrice(price: string | null, tick: number): number | null {
  if (price === null) return null
  const value = Number(price)
  return Number.isFinite(value) && value > 0 && tick > 0 ? Math.round(value / tick) : null
}

/** 这个账户这个品种上还挂着的委托（orders 给还在挂的，读台账的 readLiveOrders），各画成一个标记（止损单按触发价；止损限价按触发价）。没成交的数量是总量减已成交。 */
export function orderMarks(
  orders: readonly Order[],
  accountId: string,
  instrument: string,
  tick: number,
): DomOrderMark[] {
  const marks: DomOrderMark[] = []
  for (const order of orders) {
    if (order.accountId !== accountId || order.instrument !== instrument) continue
    const stop = order.type === 'stop' || order.type === 'stop_limit'
    const ticks = ticksOfPrice(stop ? order.stopPrice : order.price, tick)
    const left = dec(order.qty).minus(dec(order.filledQty))
    if (ticks === null || !left.gt(0)) continue
    const leg = exitLegOf(order)?.leg
    marks.push({ ...(leg ? { leg } : {}), id: order.id, side: order.side, stop, ticks, qty: left.toNumber() })
  }
  return marks
}

/** 数量预设：最小量、×2、×5、×10（票里写死）。最小量取品种的最小下单量，没有取数量步长；都没有没有预设。 */
export function qtyPresets(minQty: number | undefined, qtyStep: number | undefined): { label: string; qty: string }[] {
  const base = minQty !== undefined && minQty > 0 ? minQty : qtyStep !== undefined && qtyStep > 0 ? qtyStep : null
  if (base === null) return []
  return [1, 2, 5, 10].map((times) => ({
    label: times === 1 ? 'min' : `×${times}`,
    qty: new D(String(base)).times(times).toFixed(),
  }))
}

/** 人定过的数量（自己填、点预设、或在确认框里点过头），记在哪个品种上。 */
export type ConfirmedQty = { symbol: string; qty: string }

/**
 * 沪深北实盘账户上点一下就下单：数量是预填的一手、人没定过时不直接发，先让人确认数量（确认门槛空着也一样）。
 * 模拟盘和交易所的模拟账户不拦。
 */
export function needsQtyConfirm(order: {
  symbol: string
  source: Account['source']
  qty: string
  confirmed: ConfirmedQty | null
}): boolean {
  if (order.source !== 'live' || !isCnVenue(parseSymbolRef(order.symbol).venue?.id ?? '')) return false
  return order.confirmed?.symbol !== order.symbol || order.confirmed.qty !== order.qty
}
