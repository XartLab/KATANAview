// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { Datafeed } from '@katanaview/chart'
import type { BoardOrder } from './types'
import type { CostFill } from './execution-cost'
import { orderWindow, readExecutionBook } from './interval-cost'
import { executionRows } from './execution-monitor'
import { bookEvents, bookEventDelta } from './book-events'

const instrument = '600000.XSHG'
const order: BoardOrder = {
  clientOrderId: 'p',
  strategyId: 'A',
  instrumentId: instrument,
  orderSide: 'BUY',
  venueOrderId: null,
  orderType: 'LIMIT',
  orderStatus: 'FILLED',
  quantity: '100',
  filledQty: '100',
  price: '100',
  avgPx: '99',
  triggerPrice: null,
  reduceOnly: false,
  planId: null,
  role: null,
  submittedAt: 10,
  ackAt: 12,
  tsLast: 50,
}
const fill = (key: string, time: number, owner: string): CostFill => ({
  key,
  tradeId: key,
  instrument,
  time,
  order: owner,
  side: 'buy',
  qty: '50',
  price: '99',
  fees: [],
  bench: null,
  spec: { kind: 'stock', quote: 'CNY', contractSize: '1' },
})

it('按所选母子委托的真实时间排序，首末同时只列一次，最近回报时间不充当末笔', () => {
  const rows = executionRows(
    [
      order,
      {
        ...order,
        clientOrderId: 'a',
        parentClientId: 'p',
        submittedAt: 11,
        ackAt: 13,
        quantity: '50',
        filledQty: '50',
      },
      {
        ...order,
        clientOrderId: 'b',
        parentClientId: 'p',
        submittedAt: 23,
        ackAt: 25,
        quantity: '50',
        filledQty: '50',
      },
    ],
    100,
    null,
  )
  const w = orderWindow(rows, rows[0])!
  const a = fill('a', 20, rows[1].key),
    b = fill('b', 30, rows[2].key)
  expect(bookEvents(w, rows, rows[0], [b, a])).toEqual([
    { kind: 'ack', time: 12 },
    { kind: 'first', time: 20 },
    { kind: 'last', time: 30 },
  ])
  expect(bookEvents(w, rows, rows[2], [b])).toEqual([
    { kind: 'ack', time: 25 },
    { kind: 'first', time: 30 },
  ])
  expect(bookEvents(w, rows, rows[2], [a])).toEqual([{ kind: 'ack', time: 25 }])
  expect(bookEvents(w, rows, rows[0], [a, { ...b, tradeId: a.tradeId }])).toEqual([{ kind: 'ack', time: 12 }])
  expect(bookEvents(w, rows, rows[0], [{ ...a, time: 30 }, b])).toEqual([
    { kind: 'ack', time: 12 },
    { kind: 'first', time: 30 },
  ])
})

it('在途只报已核对的最近成交，确认晚于首笔、缺量或同提交毫秒不补造时点', () => {
  const rows = executionRows([{ ...order, orderStatus: 'PARTIALLY_FILLED', quantity: '200', ackAt: 25 }], 100, null)
  const w = orderWindow(rows, rows[0])!
  const a = fill('a', 20, rows[0].key),
    b = fill('b', 30, rows[0].key)
  expect(bookEvents(w, rows, rows[0], [a, b])).toEqual([
    { kind: 'first', time: 20 },
    { kind: 'latest', time: 30 },
  ])
  expect(bookEvents(w, rows, rows[0], [a])).toEqual([{ kind: 'ack', time: 25 }])
  expect(bookEvents(w, rows, rows[0], [{ ...a, time: 10 }, b])).toEqual([{ kind: 'latest', time: 30 }])
  expect(bookEvents({ ...w, instrument: 'other' }, rows, rows[0], [a, b])).toEqual([])
})

const source = { id: 'trade-history' }
const start = {
  source,
  instrument,
  time: 10,
  book: {
    instrument,
    time: 10,
    mid: '99',
    quote: { ask: 100, bid: 98, askSize: 60, bidSize: 80 },
    asks: [
      { price: 100, amount: 60 },
      { price: 101, amount: 100 },
    ],
    bids: [{ price: 98, amount: 80 }],
  },
}
const event = {
  source,
  instrument,
  time: 30,
  book: {
    instrument,
    time: 30,
    mid: '100.5',
    quote: { ask: 101, bid: 100, askSize: 50, bidSize: 100 },
    asks: [
      { price: 101, amount: 50 },
      { price: 103, amount: 50 },
    ],
    bids: [{ price: 100, amount: 100 }],
  },
}

it('按同量比较原盘口和成交时盘口，买看卖量，卖看买量，不足不外推均价', () => {
  expect(bookEventDelta(start, event, 30, true, '100')).toEqual({
    before: { mid: '99', spread: '2', depth: '160', covered: '100', average: '100.4' },
    after: { mid: '100.5', spread: '1', depth: '100', covered: '100', average: '102' },
    delta: { mid: '1.5', spread: '-1', depth: '-60', average: '1.6' },
  })
  expect(bookEventDelta(start, event, 30, false, '100')).toMatchObject({
    before: { depth: '80', covered: '80', average: null },
    after: { average: '100' },
    delta: { depth: '20', average: null },
  })
  expect(bookEventDelta(start, event, 30, false, null)).toMatchObject({
    before: { covered: null, average: null },
    delta: { average: null },
  })
})

it('错源、错品种、非请求毫秒与缺档均不复用上一帧或当前盘口', async () => {
  for (const bad of [
    { source: { ...source } },
    { book: null },
    { instrument: 'other' },
    { book: { ...event.book, time: 29 } },
    { time: 31 },
  ]) {
    expect(bookEventDelta(start, { ...event, ...bad }, 30, true, '100')).toBeNull()
  }
  const feed: Datafeed = {
    getBars: async () => [],
    subscribeBars: () => () => {},
    getDepthHistory: async ({ symbol, start, end, step, depth }) => {
      expect({ symbol, start, end, step, depth }).toEqual({ symbol: instrument, start: 30, end: 30, step: 1, depth: 5 })
      return [{ ...event.book, time: 29 }]
    },
  }
  expect(await readExecutionBook(feed, instrument, 30, new AbortController().signal)).toBeNull()
})
