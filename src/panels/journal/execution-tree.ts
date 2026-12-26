// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Fee } from '@katanaview/ledger'
import type { TradeTableRow } from '../ledger-tables/ledger-view'

// 「成交」页按委托合并：同一张委托的成交（一张市价单被撮合拆成几十笔碎成交）是一行，点开看逐笔。
// 合并行仍是一条 TradeTableRow（数量相加、价格按数量加权、手续费相加、时间取最后一笔成交：委托成交完的那一刻，同「交易」页平仓委托与出场时间的口径），所以列和复制导出不用改。
// 没有委托号的成交（导入的、手工补的）各算一行。笔数按合并行数，不按碎成交数。

export type ExecRow = TradeTableRow & {
  /** 1 是委托行（或没有委托号的单笔），2 是展开后的逐笔成交。 */
  level: 1 | 2
  /** 这一行背后有几笔成交（逐笔行是 1）。 */
  count: number
  expanded: boolean
  /** 这一行代表的全部成交 id（删除时用）。 */
  fillIds: string[]
}

const sumFees = (rows: readonly TradeTableRow[]): Fee[] => {
  const totals = new Map<string, { fee: Fee; amount: ReturnType<typeof dec> }>()
  for (const row of rows)
    for (const fee of row.fees) {
      const key = `${fee.kind}|${fee.currency}`
      const prior = totals.get(key)
      totals.set(key, { fee, amount: (prior?.amount ?? dec('0')).plus(dec(fee.amount)) })
    }
  return [...totals.values()].map(({ fee, amount }) => ({ ...fee, amount: amount.toFixed() }))
}

export type ExecGroup = { head: ExecRow; fills: TradeTableRow[] }

/** 按委托合并；组内成交按先后，合并行的时间是最后一笔成交的时间。 */
export function mergeByOrder(rows: readonly TradeTableRow[]): ExecGroup[] {
  const groups = new Map<string, TradeTableRow[]>()
  for (const row of [...rows].sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : 1))) {
    const key = row.orderId ? `o:${row.accountId}:${row.orderId}` : `t:${row.id}`
    const list = groups.get(key)
    if (list) list.push(row)
    else groups.set(key, [row])
  }
  return [...groups].map(([key, fills]) => {
    const first = fills[0]!
    if (fills.length === 1)
      return { head: { ...first, level: 1, count: 1, expanded: false, fillIds: [first.id] }, fills }
    const qty = fills.reduce((acc, fill) => acc.plus(dec(fill.qty)), dec('0'))
    const value = fills.reduce((acc, fill) => acc.plus(dec(fill.qty).times(dec(fill.price))), dec('0'))
    return {
      head: {
        ...first,
        id: key,
        execId: null,
        qty: qty.toFixed(),
        price: qty.isZero() ? first.price : value.div(qty).toFixed(),
        fees: sumFees(fills),
        time: fills.at(-1)!.time,
        level: 1,
        count: fills.length,
        expanded: false,
        fillIds: fills.map((fill) => fill.id),
      },
      fills,
    }
  })
}

/** 头排好以后，展开的头后面跟它的逐笔成交。 */
export function execTreeRows(groups: readonly ExecGroup[], open: ReadonlySet<string>): ExecRow[] {
  return groups.flatMap(({ head, fills }): ExecRow[] => {
    if (head.count === 1) return [head]
    const expanded = open.has(head.id)
    return [
      { ...head, expanded },
      ...(expanded
        ? fills.map((fill): ExecRow => ({ ...fill, level: 2, count: 1, expanded: false, fillIds: [fill.id] }))
        : []),
    ]
  })
}
