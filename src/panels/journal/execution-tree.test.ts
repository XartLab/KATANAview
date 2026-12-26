// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { TradeTableRow } from '../ledger-tables/ledger-view'
import { execTreeRows, mergeByOrder } from './execution-tree'

const row = (
  id: string,
  orderId: string | null,
  qty: string,
  price: string,
  time: number,
  accountId = 'acc-1',
): TradeTableRow =>
  ({
    id,
    execId: id,
    orderId,
    account: 'a',
    accountId,
    accountSource: 'paper',
    stale: false,
    instrument: 'X',
    side: 'buy',
    qty,
    price,
    time,
    fees: [{ kind: 'commission', amount: '0.5', currency: 'USDT' }],
    note: '',
    origin: 'ui',
    owner: null,
    places: { price: 2, qty: 3 },
    pricing: null,
  }) as unknown as TradeTableRow

describe('成交页按委托合并', () => {
  // 一张 0.5 的市价单拆成 60 条碎成交：合并后是 1 行
  const fills = Array.from({ length: 60 }, (_, i) => row(`f${i}`, 'o1', '0.00833333333', '100', 1 + i))
  const groups = mergeByOrder([...fills, row('solo', null, '1', '90', 100)])

  it('60 条碎成交 + 1 条无委托号的 = 2 行；数量相加、手续费相加', () => {
    expect(groups).toHaveLength(2)
    const head = groups[0]!.head
    expect(head.count).toBe(60)
    expect(Number(head.qty)).toBeCloseTo(0.5, 8)
    expect(head.fees).toEqual([{ kind: 'commission', amount: '30', currency: 'USDT' }])
    expect(groups[1]!.head.count).toBe(1)
  })

  it('点开才列逐笔；只有一笔的不用展开', () => {
    expect(execTreeRows(groups, new Set())).toHaveLength(2)
    const open = execTreeRows(groups, new Set([groups[0]!.head.id]))
    expect(open).toHaveLength(2 + 60)
    expect(open.filter((r) => r.level === 2)).toHaveLength(60)
    expect(execTreeRows(groups, new Set([groups[1]!.head.id]))).toHaveLength(2)
  })
})

describe('合并键不用账户显示名', () => {
  it('两个同名账户、同一个交易所委托号：各是各的一行，删除只带走自己那一组的成交', () => {
    const groups = mergeByOrder([
      row('a1', '42', '1', '100', 1, 'acc-1'),
      row('a2', '42', '1', '110', 2, 'acc-1'),
      row('b1', '42', '1', '200', 1, 'acc-2'),
      row('b2', '42', '1', '180', 2, 'acc-2'),
    ])
    expect(groups).toHaveLength(2)
    expect(groups.map((g) => g.head.fillIds.sort())).toEqual([
      ['a1', 'a2'],
      ['b1', 'b2'],
    ])
  })
})
