// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { costReport, type CostFill } from './execution-cost'
import { executionRows } from './execution-monitor'
import { venueComparison } from './venue-comparison'
import type { BoardOrder } from './types'

const scope = { currency: 'USDT', basis: 'mid' } as const
const instrument = 'BTCUSDT-PERP.OKX'
function fill(key: string, patch: Partial<CostFill> = {}): CostFill {
  return {
    key,
    order: key,
    instrument,
    qty: '1',
    price: '101',
    side: 'buy',
    time: 100,
    fees: [],
    bench: { price: '100', basis: 'mid', time: 60, dataTime: 59 },
    spec: { kind: 'linear', contractSize: '1', quote: 'USDT' },
    ...patch,
  }
}

it('同基准同币种才汇总，成交额按成交价，含费损耗 bp 按基准名义额加权', () => {
  const report = costReport([
    fill('a', { fees: [{ kind: 'commission', amount: '1', currency: 'USDT' }] }),
    fill('b', { qty: '3', price: '100' }),
    fill('other-basis', { bench: { price: '80', basis: 'last', time: 50, dataTime: null } }),
    fill('other-currency', { spec: { kind: 'spot', contractSize: '1', quote: 'USD' } }),
  ])
  const prices = report.sections.flatMap((section) => section.rows)
  const [row] = venueComparison([], prices, scope)
  expect(row).toMatchObject({
    venue: 'OKX',
    fills: 2,
    amount: '401',
    bps: '25',
    fee: '1',
    cost: '2',
    costBps: '50',
    orders: 0,
    fillRate: null,
    p95: null,
  })
  expect(venueComparison([], prices, undefined)).toHaveLength(0)
})

it('缺费和未折算的异币费用不参加损耗排名，无基准只能比较同币手续费', () => {
  for (const fees of [null, [{ kind: 'commission' as const, amount: '0.1', currency: 'BTC' }]]) {
    const { rows } = costReport([fill('a'), fill('b', { fees })]).sections[0]
    expect(venueComparison([], rows, scope)[0]).toMatchObject({
      amount: '202',
      bps: '100',
      fills: 2,
      gaps: 1,
      fee: null,
      cost: null,
      costBps: null,
    })
  }
  const section = costReport([
    fill('c', { bench: null, price: '100', fees: [{ kind: 'commission', amount: '-0.2', currency: 'USDT' }] }),
  ]).feeSections[0]
  expect(venueComparison([], section.rows, section)[0]).toMatchObject({
    amount: '100',
    bps: null,
    fee: '-0.2',
    feeBps: '-20',
    cost: null,
    costBps: null,
  })
})

it('母单不重复计数。部分成交后撤单算有成交，冲突量和缺时间均不冒充零样本', () => {
  function order(id: string, patch: Partial<BoardOrder> = {}): BoardOrder {
    return {
      clientOrderId: id,
      strategyId: 'A',
      instrumentId: instrument,
      orderSide: 'BUY',
      venueOrderId: null,
      orderType: 'LIMIT',
      orderStatus: 'ACCEPTED',
      quantity: '4',
      filledQty: '0',
      price: '100',
      avgPx: null,
      triggerPrice: null,
      reduceOnly: false,
      planId: null,
      role: null,
      tsLast: 50,
      submittedAt: 10,
      ...patch,
    }
  }
  const orders = executionRows(
    [
      order('root', { ackAt: 1000 }),
      order('part', { parentClientId: 'root', filledQty: '1', orderStatus: 'CANCELED', ackAt: 20 }),
      order('open', { ackAt: 40 }),
      order('missing'),
      order('bad', { filledQty: '6', ackAt: 500 }),
      order('reject', { orderStatus: 'REJECTED', ackAt: 100 }),
    ],
    1000,
    null,
  )
  expect(venueComparison(orders, [], scope)[0]).toMatchObject({
    orders: 5,
    eligible: 4,
    withFill: 1,
    fillRate: 25,
    cancelRate: 20,
    ackCount: 2,
    median: 20,
    p95: 30,
    amount: null,
  })
})
