// SPDX-License-Identifier: AGPL-3.0-only
import fc from 'fast-check'
import { expect, it } from 'vite-plus/test'
import { liveSellBalance } from './lot.ts'
import { sellReservation } from './sell-reservation.ts'
import { dec } from './num.ts'
import type { Order } from './types.ts'

const sale = (id: string, qty: number, extra: Partial<Order> = {}): Order =>
  ({
    id,
    accountId: 'a',
    instrument: 'X',
    side: 'sell',
    state: 'working',
    qty: String(qty),
    filledQty: '0',
    exchangeOrderId: null,
    ...extra,
  }) as Order
const reserved = (orders: Order[]) =>
  dec('10000')
    .minus(liveSellBalance(dec('10000'), orders, 'a', 'X'))
    .toNumber()

it('分档互撤的首腿没有父单，部分成交后同档只占较大余量，各档与独立挂卖相加', () => {
  const orders = [
    sale('a', 40, { state: 'partial', filledQty: '10' }),
    sale('b', 30, { exchangeOrderId: 'oco:a' }),
    sale('c', 60),
    sale('d', 55, { exchangeOrderId: 'oco:c' }),
    sale('e', 5),
  ]
  expect(reserved(orders)).toBe(95)
  expect(reserved(orders.reverse())).toBe(95)
})

it('同方向的算法子单可同时成交，不能当作买单的互撤腿', () => {
  const orders = [
    sale('algo', 100, { state: 'canceled' }),
    sale('one', 40, { parentId: 'algo' }),
    sale('two', 60, { parentId: 'algo' }),
  ]
  expect(reserved(orders)).toBe(100)
})

it('撤余和改单豁免不抹去腿的历史成交，现货余额只再扣限价未冻结的部分', () => {
  const orders = [
    sale('entry', 200, { side: 'buy', state: 'canceled', filledQty: '100' }),
    sale('tp', 200, { parentId: 'entry', state: 'partial', filledQty: '30', type: 'limit' }),
    sale('sl', 200, { parentId: 'entry', type: 'stop' }),
  ]
  expect(sellReservation(orders, 'a', 'X', (o) => o.id === 'sl').qty.toFixed()).toBe('70')
  // 随单止盈发出去的是触发市价腿，交易所没冻结它：这一组照样占满
  expect(sellReservation(orders, 'a', 'X', undefined, true).qty.toFixed()).toBe('70')
  const pair = [sale('tp2', 20, { type: 'limit' }), sale('sl2', 20, { type: 'stop', exchangeOrderId: 'oco:tp2' })]
  expect(sellReservation(pair, 'a', 'X', undefined, true).qty.toFixed()).toBe('20')
  expect(sellReservation([sale('own', 20, { type: 'limit' })], 'a', 'X', undefined, true).qty.toFixed()).toBe('0')
  expect(reserved([...orders, sale('other', 15)])).toBe(85)
})

it('随机成交历史下挂卖占用恰好等于每笔买入分别选择一条出场路径能卖出的最大总量', () => {
  const amount = fc.integer({ min: 0, max: 100 })
  const entry = fc.record({
    bought: amount,
    legs: fc.integer({ min: 0, max: 2 }),
    sold: amount,
    cancel: fc.boolean(),
    independent: amount,
  })
  fc.assert(
    fc.property(fc.array(entry, { minLength: 2, maxLength: 6 }), (entries) => {
      const orders: Order[] = []
      let outcomes = [0]
      for (const [index, { bought, legs, sold, cancel, independent }] of entries.entries()) {
        const id = String(index)
        const filled = legs ? Math.min(bought, sold) : 0
        orders.push(
          sale(id, 100, { side: 'buy', state: bought === 100 ? 'filled' : 'canceled', filledQty: String(bought) }),
        )
        const paths = [0]
        for (let leg = 0; leg < legs; leg++) {
          const done = leg === 0 ? filled : 0
          const canceled = leg === 0 && cancel
          orders.push(
            sale(`${id}-${leg}`, 100, {
              parentId: id,
              exchangeOrderId: `bracket:${id}`,
              filledQty: String(done),
              state: canceled ? 'canceled' : done === 100 ? 'filled' : done ? 'partial' : 'working',
            }),
          )
          if (!canceled) paths.push(bought - filled)
        }
        if (independent) orders.push(sale(`independent-${id}`, independent))
        outcomes = outcomes.flatMap((total) => paths.map((qty) => total + qty + independent))
      }
      expect(reserved(orders.reverse())).toBe(Math.max(...outcomes))
    }),
    { seed: 3506, numRuns: 300 },
  )
})

it('同账户跨报价币的活动卖单按未成交量占用，冻结限价只扣一次', () => {
  const order = fc.record({
    instrument: fc.constantFrom('X/B', 'X/A', 'Y/A'),
    accountId: fc.constantFrom('a', 'b'),
    type: fc.constantFrom('stop' as const, 'limit' as const, 'stop_limit' as const),
    left: fc.integer({ min: 1, max: 100 }),
    filled: fc.nat(100),
    canceled: fc.boolean(),
  })
  fc.assert(
    fc.property(fc.array(order, { minLength: 1, maxLength: 12 }), (rows) => {
      const orders = rows.map(({ instrument, accountId, type, left, filled, canceled }, i) =>
        sale(String(i), left + filled, {
          instrument,
          accountId,
          type,
          filledQty: String(filled),
          state: canceled ? 'canceled' : filled ? 'partial' : 'working',
        }),
      )
      const active = rows.filter((r) => r.accountId === 'a' && r.instrument !== 'Y/A' && !r.canceled)
      for (const frozen of [false, true]) {
        const expected = active.reduce((sum, r) => sum + (frozen && r.type === 'limit' ? 0 : r.left), 0)
        expect(
          sellReservation(
            orders,
            'a',
            (ref: string) => ref === 'X/A' || ref === 'X/B',
            undefined,
            frozen,
          ).qty.toNumber(),
        ).toBe(expected)
      }
    }),
    { seed: 3530, numRuns: 300 },
  )
})
