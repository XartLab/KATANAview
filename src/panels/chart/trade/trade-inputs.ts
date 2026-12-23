// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Order } from '@katanaview/ledger'
import { tickSizeOf, type PricedInstrument } from '@katanaview/market/rules'

/** 首单前台账可能还没有规格。按当前行情源的品种和交易规则取价位，不用价轴精度或合并后的档位。 */
export function tradeStep(instrument: PricedInstrument | null, ledgerTick: string | undefined): number | undefined {
  const tick = instrument ? tickSizeOf(instrument) : 0
  if (Number.isFinite(tick) && tick > 0) return tick
  const fallback = Number(ledgerTick)
  return Number.isFinite(fallback) && fallback > 0 ? fallback : undefined
}

/** 改价确认按该笔挂单的剩余量计算。全部账户同号时不猜，交给现有金额未知的确认规则。 */
export function remainingQty(
  orders: readonly Pick<Order, 'accountId' | 'id' | 'qty' | 'filledQty'>[],
  accountId: string | null,
  orderId: string,
): string | null {
  const matches = orders.filter(
    (order) => order.id === orderId && (accountId === null || order.accountId === accountId),
  )
  if (matches.length !== 1) return null
  const [order] = matches
  return orderRemaining(order)
}

export const orderRemaining = (order: Pick<Order, 'qty' | 'filledQty'>) =>
  dec(order.qty).minus(dec(order.filledQty)).toFixed()
