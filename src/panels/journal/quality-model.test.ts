// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { frameMs } from '@katanaview/market/frames'
import type { TraceData } from '../ledger-tables/order-trace-view'
import type { TradeTableRow } from '../ledger-tables/ledger-view'
import { edgeBps, feeBps, qualityRows, qualityTotals, takerShare, VWAP_BAR, VWAP_FRAME, vwapOf } from './quality-model'

const REF = 'BTCUSDT-PERP.OKX'
const fill = (id: string, orderId: string | null, side: 'buy' | 'sell', qty: string, price: string, fee: string) =>
  ({
    id,
    orderId,
    side,
    qty,
    price,
    accountId: 'a',
    account: '甲',
    instrument: REF,
    time: Number(id.slice(1)) * 1000,
    places: { price: 1, qty: 3 },
    fees: [{ kind: 'commission', currency: 'USDT', amount: fee }],
  }) as unknown as TradeTableRow
const order = (id: string, side: string, extra = {}) => ({
  id,
  side,
  accountId: 'a',
  instrument: REF,
  deletedAt: null,
  intentId: `i${id}`,
  parentId: null,
  ...extra,
})
const intent = (bid: string | null, ask: string | null) => ({
  accountId: 'a',
  instrument: REF,
  deletedAt: null,
  arrival: { bid, ask, last: null, mark: null, time: 1 },
})
const data = (liquidity: Record<string, 'maker' | 'taker' | null>, kind = 'linear') =>
  ({
    orders: [order('1', 'buy'), order('2', 'sell')],
    trades: Object.entries(liquidity).map(([id, value]) => ({ id, kind: 'fill', liquidity: value })),
    intents: new Map([
      ['i1', intent('99', '101')],
      ['i2', intent('199', '201')],
    ]),
    specs: new Map([[REF, { kind, contractSize: '0.1', quote: 'USDT' }]]),
  }) as unknown as TraceData

it('同一委托只报了部分手续费时没有整单费率，明确零费则计入', () => {
  const first = fill('t1', '1', 'buy', '1', '101', '0.01')
  const second = fill('t2', '1', 'buy', '3', '101', '0')
  const snapshot = data({ t1: 'maker', t2: 'taker' })
  const [partial] = qualityRows([first, { ...second, fees: [] }], snapshot)
  expect(partial!.fee).toBeNull()
  expect(feeBps(partial!)).toBeNull()
  expect(qualityRows([first, second], snapshot)[0]!.fee).toBe('0.01')
})

it('碎成交按委托合并，合约面值算进成交额，正数是占便宜', () => {
  const trades = [
    fill('t1', '1', 'buy', '1', '101', '0.01'),
    fill('t2', '1', 'buy', '3', '101', '0.03'),
    fill('t3', '2', 'sell', '1', '202', '0.01'),
  ]
  const rows = qualityRows(trades, data({ t1: 'taker', t2: 'maker', t3: null }))
  expect(rows).toHaveLength(2)
  const [buy, sell] = rows
  expect(buy).toMatchObject({ qty: '4', price: '101', notional: '40.4', fee: '0.04', mid: '100', basis: 'mid' })
  expect(edgeBps(buy!, buy!.mid)).toBeCloseTo(-100)
  expect(edgeBps(sell!, sell!.mid)).toBeCloseTo(100)
  expect(takerShare(buy!)).toBeCloseTo(0.25)
  expect(takerShare(sell!)).toBeNull()
  expect(feeBps(buy!)).toBeCloseTo(9.901, 3)
  const [total] = qualityTotals(rows, (row) => (row === buy ? '101' : null))
  expect(total).toMatchObject({ quote: 'USDT', orders: 2, notional: '60.6' })
  expect(total!.mid!.bps).toBeCloseTo((-100 * 40.4 + 100 * 20.2) / 60.6)
  expect(total!.vwap).toEqual({ bps: 0, covered: 1 })
  expect(total!.taker).toMatchObject({ covered: 1 })
})

it('算不出的留空：币本位没有成交额，止损单不拿进场时的价当基准', () => {
  const [inverse] = qualityRows([fill('t1', '1', 'buy', '1', '101', '0.01')], data({ t1: 'taker' }, 'inverse'))
  expect(inverse).toMatchObject({ notional: null, fee: null })
  expect(qualityTotals([inverse!], () => null)).toEqual([])
  const child = data({ t3: 'taker' })
  child.orders[1] = order('2', 'sell', { parentId: '1', intentId: null }) as never
  expect(qualityRows([fill('t3', '2', 'sell', '1', '90', '0')], child)[0]).toMatchObject({ mid: null, basis: null })
})

it('取行情用的周期真是一分钟', () => {
  expect(frameMs(VWAP_FRAME)).toBe(VWAP_BAR)
})

it('VWAP 按成交量加权，没有量是空', () => {
  const bar = (price: number, volume: number) => ({
    time: 0,
    open: price,
    high: price,
    low: price,
    close: price,
    volume,
  })
  expect(vwapOf([bar(100, 1), bar(200, 3)])).toBe('175')
  expect(vwapOf([bar(100, 0)])).toBeNull()
})
