// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Money, type Trade } from '@katanaview/ledger'
import { sortHeads, type SortSpec } from '../kit/table/data-table-model'
import type { TripRow } from './trips-view'

// 「交易」页的三层：一笔交易 → 它的委托 → 每张委托的逐笔成交（TradingView List of trades 与 TradeZella / Tradervue 的「一笔一行，点开看成交」）。
// 委托层是按 orderId 把这一笔里的成交并起来：一张市价单被撮合拆成几十笔碎成交，在这里是一行。没有 orderId 的成交（导入的、手工补的）各算一张。
// 反手那张成交同时平旧仓、开新仓：两笔各自只带分到的数量与手续费（tripFills 已经拆好，传进来的就是拆过的）。

export type OrderGroup = {
  /** 这一笔里的唯一键：orderId，没有就是成交 id。 */
  key: string
  orderId: string | null
  side: Trade['side']
  /** 这张委托在这一笔里成交的总数量。 */
  qty: string
  /** 成交均价（数量加权）。 */
  price: string
  /** 第一笔成交的时间。 */
  time: number
  fees: Money[]
  fills: Trade[]
}

const sumFees = (trades: readonly Trade[]): Money[] => {
  const totals = new Map<string, ReturnType<typeof dec>>()
  for (const trade of trades)
    for (const fee of trade.fees) totals.set(fee.currency, (totals.get(fee.currency) ?? dec('0')).plus(dec(fee.amount)))
  return [...totals].map(([currency, amount]) => ({ currency, amount: amount.toFixed() }))
}

/** 按委托合并成交，委托按第一笔成交的先后排。同一张委托的成交方向一致；不一致（数据异常）时以第一笔为准。 */
export function groupByOrder(trades: readonly Trade[]): OrderGroup[] {
  const groups = new Map<string, Trade[]>()
  for (const trade of [...trades].sort((a, b) => a.time - b.time || a.seq - b.seq || (a.id < b.id ? -1 : 1))) {
    const key = trade.orderId ?? trade.id
    const list = groups.get(key)
    if (list) list.push(trade)
    else groups.set(key, [trade])
  }
  return [...groups].map(([key, fills]) => {
    const qty = fills.reduce((acc, fill) => acc.plus(dec(fill.qty)), dec('0'))
    const value = fills.reduce((acc, fill) => acc.plus(dec(fill.qty).times(dec(fill.price))), dec('0'))
    return {
      key,
      orderId: fills[0]!.orderId,
      side: fills[0]!.side,
      qty: qty.toFixed(),
      price: qty.isZero() ? fills[0]!.price : value.div(qty).toFixed(),
      time: fills[0]!.time,
      fees: sumFees(fills),
      fills,
    }
  })
}

export type TripTreeRow =
  | { kind: 'trip'; id: string; row: TripRow; expanded: boolean }
  | { kind: 'order'; id: string; tripId: string; order: OrderGroup; expanded: boolean }
  | { kind: 'fill'; id: string; tripId: string; trade: Trade }

export const orderRowId = (tripId: string, key: string) => `${tripId}#o:${key}`

/** 笔排好以后，展开的笔后面跟它的委托，展开的委托后面跟它的成交。 */
export function tripTreeRows(
  rows: readonly TripRow[],
  openTrips: ReadonlySet<string>,
  openOrders: ReadonlySet<string>,
  ordersOf: (tripId: string) => readonly OrderGroup[],
): TripTreeRow[] {
  return rows.flatMap((row): TripTreeRow[] => {
    const expanded = openTrips.has(row.id)
    const head: TripTreeRow = { kind: 'trip', id: row.id, row, expanded }
    if (!expanded) return [head]
    return [
      head,
      ...ordersOf(row.id).flatMap((order): TripTreeRow[] => {
        const id = orderRowId(row.id, order.key)
        const open = openOrders.has(id)
        return [
          { kind: 'order', id, tripId: row.id, order, expanded: open },
          ...(open
            ? order.fills.map((trade): TripTreeRow => ({
                kind: 'fill',
                id: `${id}#f:${trade.id}`,
                tripId: row.id,
                trade,
              }))
            : []),
        ]
      }),
    ]
  })
}

/** 只排「笔」这一层（子行跟着）；同值按开仓时间、id 定序。 */
export const sortTrips = (
  rows: readonly TripRow[],
  column: Parameters<typeof sortHeads<TripRow>>[1],
  sort: SortSpec | null,
) => sortHeads(rows, column, sort, (a, b) => a.openTime - b.openTime || (a.id < b.id ? -1 : 1))

/** 「在交易日志里打开」要落到哪一笔：focus 是 `last@时间戳`（这几行里开仓最晚的一笔）或某一笔的 id；没有是 null。 */
export function focusedTripId(focus: unknown, rows: readonly Pick<TripRow, 'id' | 'openTime'>[]): string | null {
  if (typeof focus !== 'string' || focus === '') return null
  if (focus.startsWith('last@'))
    return (
      rows.reduce<Pick<TripRow, 'id' | 'openTime'> | null>(
        (best, row) => (best === null || row.openTime > best.openTime ? row : best),
        null,
      )?.id ?? null
    )
  return rows.some((row) => row.id === focus) ? focus : null
}
