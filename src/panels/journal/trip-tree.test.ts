// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { buildTrips, type Trade, type TripFill } from '@katanaview/ledger'
import { focusedTripId, groupByOrder, orderRowId, tripTreeRows } from './trip-tree'
import { netRounding, tripFills, tripRows } from './trips-view'
import { utcClock, type Account, type JournalFilter } from '@katanaview/ledger'

const spec = {
  ref: 'BTCUSDT-PERP.OKX',
  kind: 'linear' as const,
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.001',
  allowShort: true,
} as unknown as Parameters<typeof buildTrips>[1]
const REF = 'BTCUSDT-PERP.OKX'
let seq = 0
const mk = (
  id: string,
  order: string | null,
  side: 'buy' | 'sell',
  qty: string,
  price: string,
  t: number,
  fee = '0.1',
) =>
  ({
    id,
    accountId: 'a1',
    instrument: REF,
    kind: 'fill',
    side,
    qty,
    price,
    time: Date.UTC(2026, 11, 1, 0, t),
    seq: seq++,
    execId: null,
    orderId: order,
    fees: [{ kind: 'commission', amount: fee, currency: 'USDT' }],
  }) as unknown as Trade & TripFill

// 一张市价买单被撮合拆成 3 笔碎成交；另一张市价卖单拆成 2 笔，只平一半；再卖一张把剩下的平掉
const trades = [
  mk('f1', 'o1', 'buy', '0.4', '100', 1),
  mk('f2', 'o1', 'buy', '0.35', '101', 1),
  mk('f3', 'o1', 'buy', '0.25', '102', 1),
  mk('f4', 'o2', 'sell', '0.3', '110', 5),
  mk('f5', 'o2', 'sell', '0.2', '111', 5),
  mk('f6', 'o3', 'sell', '0.5', '120', 9),
]
const trip = buildTrips(trades, spec, { accountId: 'a1', instrument: REF }, 'fifo', 'net')[0]!

describe('一笔 → 委托 → 逐笔成交', () => {
  it('这一笔只有一行，三张委托各一行，碎成交不算行', () => {
    expect(trip.status).toBe('closed')
    const orders = groupByOrder(tripFills(trip, trades).map((part) => part.trade))
    expect(orders.map((o) => [o.orderId, o.side, o.qty, o.fills.length])).toEqual([
      ['o1', 'buy', '1', 3],
      ['o2', 'sell', '0.5', 2],
      ['o3', 'sell', '0.5', 1],
    ])
    // 数量加权均价：(0.4*100 + 0.35*101 + 0.25*102) / 1 = 100.85
    expect(orders[0]!.price).toBe('100.85')
    expect(orders[0]!.fees).toEqual([{ currency: 'USDT', amount: '0.3' }])
  })

  it('展开笔才有委托，展开委托才有逐笔；每一层的手续费相加等于上一层', () => {
    const account = { id: 'a1', name: 'a1', source: 'replay', currency: 'USDT', archivedAt: null } as unknown as Account
    const filter: JournalFilter = {
      period: 'all',
      from: '',
      to: '',
      account: '',
      source: '',
      instrument: '',
      playbook: '',
      fills: '',
    }
    const rows = tripRows({
      trips: [trip],
      reviews: [],
      accounts: [account],
      filter,
      now: Date.UTC(2026, 11, 2),
      clock: utcClock,
    })
    const ordersOf = () => groupByOrder(tripFills(trip, trades).map((part) => part.trade))
    expect(tripTreeRows(rows, new Set(), new Set(), ordersOf).map((r) => r.kind)).toEqual(['trip'])
    const open = tripTreeRows(rows, new Set([trip.id]), new Set(), ordersOf)
    expect(open.map((r) => r.kind)).toEqual(['trip', 'order', 'order', 'order'])
    const firstOrder = orderRowId(trip.id, 'o1')
    const deep = tripTreeRows(rows, new Set([trip.id]), new Set([firstOrder]), ordersOf)
    expect(deep.map((r) => r.kind)).toEqual(['trip', 'order', 'fill', 'fill', 'fill', 'order', 'order'])
    // 手续费：委托之和 = 这一笔
    const sum = ordersOf().reduce((acc, o) => acc + Number(o.fees[0]!.amount), 0)
    expect(sum.toFixed(1)).toBe(trip.fees[0]!.amount)
    // 净盈亏 = 毛盈亏 − 手续费，笔那一行写的就是这个
    expect(Number(rows[0]!.net)).toBeCloseTo(Number(rows[0]!.pnl) - Number(trip.fees[0]!.amount), 8)
  })

  it('没有委托号的成交各算一张委托', () => {
    const orders = groupByOrder([mk('x1', null, 'buy', '1', '1', 1), mk('x2', null, 'buy', '1', '1', 1)])
    expect(orders).toHaveLength(2)
  })

  it('反手：旧仓平掉、新仓另起一笔，同一张委托在两笔里各带分到的数量和手续费', () => {
    const flip = [mk('g1', 'p1', 'buy', '1', '100', 1, '0.1'), mk('g2', 'p2', 'sell', '3', '110', 5, '0.3')]
    const result = buildTrips(flip, spec, { accountId: 'a1', instrument: REF }, 'fifo', 'net')
    expect(result.map((t) => [t.direction, t.status])).toEqual([
      ['long', 'closed'],
      ['short', 'open'],
    ])
    const closing = groupByOrder(tripFills(result[0]!, flip).map((p) => p.trade))
    const opening = groupByOrder(tripFills(result[1]!, flip).map((p) => p.trade))
    expect(closing.map((o) => [o.orderId, o.qty])).toEqual([
      ['p1', '1'],
      ['p2', '1'],
    ])
    expect(opening.map((o) => [o.orderId, o.qty])).toEqual([['p2', '2']])
    const fee = (o: { fees: { amount: string }[] }) => Number(o.fees[0]!.amount)
    expect(fee(closing[1]!) + fee(opening[0]!)).toBeCloseTo(0.3, 8)
  })
})

describe('在交易日志里打开：落到哪一笔', () => {
  const rows = [
    { id: 'a', openTime: 1, fillIds: ['x1'] },
    { id: 'b', openTime: 5, fillIds: ['x2'] },
    { id: 'c', openTime: 3, fillIds: ['x3'] },
  ]
  const trades = [
    { id: 'x1', time: 1, seq: 1 },
    { id: 'x2', time: 5, seq: 2 },
    { id: 'x3', time: 3, seq: 3 },
  ]
  it('last@ 是含最后一笔成交的那一笔，给 id 就是那一笔，找不到或没给是 null', () => {
    expect(focusedTripId('last@123', rows, trades)).toBe('b')
    expect(focusedTripId('c', rows)).toBe('c')
    expect(focusedTripId('zzz', rows)).toBeNull()
    expect(focusedTripId('', rows)).toBeNull()
    expect(focusedTripId('last@1', [], [])).toBeNull()
  })
})

describe('毛盈亏 − 手续费 = 净盈亏', () => {
  it('取整后对不上时给出提示数据，对得上是 null', () => {
    const base = { pnlCurrency: 'USDT', status: 'closed' as const, closedFees: [] }
    expect(
      netRounding({ ...base, pnl: '13.52', net: '12.5417785', fees: [{ currency: 'USDT', amount: '0.9782215' }] }),
    ).toBeNull()
    expect(
      netRounding({ ...base, pnl: '10.004', net: '9.998', fees: [{ currency: 'USDT', amount: '0.006' }] }),
    ).toMatchObject({ diff: '0.01' })
  })
})
