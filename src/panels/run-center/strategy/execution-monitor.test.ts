// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { expect, it } from 'vite-plus/test'
import { costReport, type CostFill } from './execution-cost'
import { executionRows, venueQuality } from './execution-monitor'
import { costParts, leafKeys, orderWindow, printsInWindow, type WindowSpec } from './interval-cost'
import { ackDistribution, marketBreakdown, volumeBins } from './market-breakdown'
import type { BoardOrder } from './types'

const instrument = 'BTCUSDT-PERP.OKX'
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
    ackAt: 20,
    ...patch,
  }
}
const w: WindowSpec = { instrument, start: 10, end: 50, side: 'buy', limit: '100' }
const print = (time: number, price: number, amount = 1): Trade => ({
  id: String(time),
  time,
  price,
  amount,
  side: 'buy',
})
const fill: CostFill = {
  instrument,
  order: 'p',
  key: 'f',
  side: 'buy',
  time: 20,
  qty: '2',
  price: '100',
  fees: [{ kind: 'commission', currency: 'USDT', amount: '0.10' }],
  bench: { price: '96', time: 10, basis: 'mid', dataTime: 10 },
  spec: { kind: 'linear', quote: 'USDT', contractSize: '1' },
  tradeId: '20',
}

it('母单只对账，子单用母单限价和时间窗，部分成交后撤单同时计入有成交和撤单', () => {
  const rows = executionRows(
    [
      order('p', { filledQty: '3', orderStatus: 'CANCELED' }),
      order('a', {
        parentClientId: 'p',
        quantity: '2',
        filledQty: '2',
        orderStatus: 'FILLED',
        price: '99',
        tsLast: 30,
      }),
      order('b', { parentClientId: 'p', quantity: '2', filledQty: '1', orderStatus: 'CANCELED', ackAt: 40 }),
    ],
    100,
    20,
  )
  expect(rows[0]).toMatchObject({ filled: '3', remaining: '1', percent: 75, problem: null })
  expect(leafKeys(rows, rows[0])).toEqual(new Set([rows[1].key, rows[2].key]))
  expect(orderWindow(rows, rows[1])).toEqual(w)
  expect(venueQuality(rows)).toMatchObject([
    { orders: 2, fillRate: 100, fullRate: 50, cancelRate: 50, p95: 30, ackCount: 2 },
  ])
})
it('累计量冲突、循环父号和未分段的改价不算区间偏差', () => {
  for (const orders of [
    [order('p', { filledQty: '3' }), order('a', { filledQty: '2', parentClientId: 'p' })],
    [order('p', { parentClientId: 'a' }), order('a', { parentClientId: 'p' })],
    [order('p'), order('p'), order('x', { parentClientId: 'p' })],
    [order('x', { amended: true })],
    [order('x', { submittedAt: undefined })],
    [order('x', { parentClientId: 'absent' })],
  ]) {
    const rows = executionRows(orders, 100, null)
    expect(orderWindow(rows, rows[0])).toBeNull()
  }
})
it('停滞阈值只作用于未终结且有余量的订单，负耗时不进入分布', () => {
  const rows = executionRows(
    [
      order('x', { ackAt: 9 }),
      order('y', { orderStatus: 'REJECTED', ackAt: undefined }),
      order('z', { orderStatus: 'PENDING_CANCEL' }),
    ],
    100,
    50,
  )
  expect(rows.map((r) => r.problem)).toEqual(['stalled', 'rejected', 'cancel'])
  expect(ackDistribution(rows)[0].samples).toEqual([10])
  expect(orderWindow(rows, rows[0], 100)).toEqual({ ...w, end: 100 })
  expect(executionRows([order('x')], 100, null)[0].problem).toBeNull()
})
it('买入限价 100，排除 103 后 VWAP 为 99.50，等量成交在 100 多付 0.50', () => {
  const input = [print(10, 99), print(30, 100), print(50, 103), print(30, 100), print(1, 88), print(60, 90)]
  const result = printsInWindow(w, input)
  expect(result).toMatchObject({ vwap: '99.5', twap: '99.5', count: 2, excluded: 1 })
  const report = costReport([
    { ...fill, qty: '1', bench: { price: result!.vwap, basis: 'vwap', time: 10, dataTime: null } },
  ])
  expect(report.sections[0].stats).toMatchObject({ slippage: '0.5', cost: '0.6' })
  expect(printsInWindow({ ...w, side: 'sell' }, input)?.vwap).toBe('101.5')
})
it('区间按量与按时间分别计算，首笔前不填价，零时长与空区间无基准', () => {
  expect(printsInWindow(w, [print(40, 100, 3), print(20, 97), print(30, NaN)])).toMatchObject({
    vwap: '99.25',
    twap: '98',
    from: 20,
  })
  expect(printsInWindow(w, [print(50, 99)])?.twap).toBeNull()
  expect(printsInWindow(w, [print(20, 110), print(10, 10, 0)])).toBeNull()
})
it('逐笔前后盘口与到达价可核对才分解，等待、冲击和价差还原买卖滑点，不混入手续费', () => {
  const quote = (bid: number) => ({ bid, ask: bid + 2, bidSize: 1, askSize: 1 })
  const p = { ...print(20, 100), before: quote(97), after: quote(98) }
  expect(costParts([fill], [p])).toEqual({ wait: '4', impact: '2', spread: '2' })
  expect(costParts([{ ...fill, side: 'sell' }], [p])).toEqual({ wait: '-4', impact: '-2', spread: '-2' })
  for (const invalid of [
    { ...p, id: 'x' },
    { ...p, price: 99 },
    { ...p, time: 21 },
    { ...p, after: undefined },
  ])
    expect(costParts([fill], [invalid])).toBeNull()
})
it('同币种成交分时保留空档，不用基准名义金额冒充成交额', () => {
  const rows = costReport([fill, { ...fill, key: 'b', instrument: 'BTCUSDT-PERP.BINANCE', time: 2020 }]).sections[0]
    .rows
  const venues = ['OKX', 'BINANCE']
  expect(marketBreakdown(rows, '—', venues).map((n) => n.children[0].value)).toEqual([200, 200])
  expect(volumeBins(rows, venues, '—').map((n) => n.count)).toEqual([200, 0, 200])
})
