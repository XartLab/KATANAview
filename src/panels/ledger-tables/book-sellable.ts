// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  sellReservation,
  sellableOfTrades,
  type BookInput,
  type Ledger,
  type Order,
  type SellableBreakdown,
  type Trade,
} from '@katanaview/ledger'
import { settlementBasis } from '@katanaview/market/rules'
import { type Instrument } from '@katanaview/market/instruments'

// 仓位簿「仓位 / 可卖」格的来源（#461）：可卖由台账包的 sellableOfTrades 算（成交按买入交易日记批次、卖出 FIFO、挂卖占用），
// 模拟盘下单校验读的是同一个函数（service/src/trading/paper.ts）。交收口径与交易日历在市场包（settlementBasis），这里只把台账的成交、
// 挂单与品种目录接上去，面板不认市场（决策记录 0019）。

const SEP = '\u0000'

/** 台账里已生效的全部成交，最旧的在前（可卖要从头按批次记账，跨日现算，不读物化值）。 */
export const readFills = (ledger: Ledger): Trade[] => ledger.queryAll({ kind: 'trades' }) as Trade[]

/** 按（账户，品种）算可卖分解；品种目录里没有这个品种、或交易所没有交收规则时返回 null，可卖等于持仓。 */
export function sellableOf(
  fills: readonly Trade[],
  orders: readonly Order[],
  instrumentOf: (ref: string) => Instrument | undefined,
  now: number,
  include?: (order: Order) => boolean,
): (...args: Parameters<NonNullable<BookInput['sellable']>>) => SellableBreakdown | null {
  const byPosition = new Map<string, Trade[]>()
  for (const trade of fills) {
    const key = trade.accountId + SEP + trade.instrument
    const list = byPosition.get(key) ?? []
    list.push(trade)
    byPosition.set(key, list)
  }
  const sells = new Map<string, Order[]>()
  for (const order of orders) {
    const key = order.accountId + SEP + order.instrument
    const list = sells.get(key) ?? []
    list.push(order)
    sells.set(key, list)
  }
  return (position) => {
    const instrument = instrumentOf(position.instrument)
    const basis = instrument ? settlementBasis(instrument, now) : null
    if (!basis) return null
    const key = position.accountId + SEP + position.instrument
    const trades = (byPosition.get(key) ?? []).map((trade) => ({
      side: trade.side,
      qty: trade.qty,
      time: trade.time,
      opening: trade.kind === 'opening',
    }))
    const reserved = sellReservation(sells.get(key) ?? [], position.accountId, position.instrument, include).qty
    return sellableOfTrades(trades, canon(reserved), basis)
  }
}
