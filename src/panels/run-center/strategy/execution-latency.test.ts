// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { costReport, type CostFill } from './execution-cost'
import { fillData } from './fill-data'
import { latencyDistribution, latencyObservations, type LatencyEvent } from './execution-latency'
import { executionRows } from './execution-monitor'
import { fillKey, orderKey } from './selection'
import type { BoardOrder } from './types'

const order: BoardOrder = {
  clientOrderId: '1',
  strategyId: 'A',
  instrumentId: '600000.XSHG',
  orderSide: 'BUY',
  venueOrderId: null,
  orderType: 'LIMIT',
  orderStatus: 'FILLED',
  quantity: '300',
  filledQty: '300',
  price: '10',
  avgPx: '10',
  triggerPrice: null,
  reduceOnly: false,
  planId: null,
  role: null,
  tsLast: 999,
  submittedAt: 100,
  ackAt: 105,
}

function fill(tradeId: string, qty: string, time: number | null, row = order): CostFill {
  return {
    tradeId,
    key: fillKey({ ...row, tradeId }),
    order: orderKey(row),
    instrument: row.instrumentId,
    side: 'buy',
    qty,
    time,
    price: '10',
    fees: [],
    bench: null,
    spec: null,
  }
}

it('成交联动只认本实例同合约的回报，金额取实际成交价，缺委托时间不补时长', () => {
  const other = { ...order, instrumentId: '000001.XSHE', submittedAt: undefined }
  const orders = [order, other]
  const instance = {
    engine: 'SIM',
    account: 'A',
    id: 'cn',
    catalogId: 'k',
    catalogVersion: '1',
    orders,
    fills: orders.map((o) => ({ ...o, tradeId: 'a' })),
  }
  const records = orders.map((o, i) => ({
    ...fill('a', String((i + 1) * 100), 120, o),
    bench: { basis: 'mid' as const, price: '9', time: 101, dataTime: 100 },
    spec: { kind: 'stock' as const, contractSize: '1', quote: 'CNY' },
  }))
  const rows = costReport(records).sections[0].rows
  const data = fillData(instance, rows)
  expect(data.data.map((p) => p.values.amount).sort((a, b) => a - b)).toEqual([1000, 2000])
  expect(new Set(data.points.map((p) => p.id)).size).toBe(2)
  expect(data.nodes).toHaveLength(4)
  const child = { ...order, parentClientId: 'parent' }
  const family = fillData({ ...instance, orders: [{ ...order, clientOrderId: 'parent' }, child, other] }, rows)
  expect(family.nodes.find((n) => n.id === orderKey(child))?.parentIds).toEqual([
    orderKey({ ...order, clientOrderId: 'parent' }),
  ])
  expect(family.nodes.find((n) => n.id === records[0].key)?.parentIds).toEqual([orderKey(child)])
  expect(data.handoffs).toMatchObject([{ value: 20, seconds: 0.02, link: { symbol: '600000.XSHG', account: 'A' } }])
  expect(fillData({ ...instance, fills: instance.fills.slice(1) }, rows).drivers).toHaveLength(1)
})

const early = fill('a', '100', 120)
const late = fill('b', '200', 145)
function samples(event: LatencyEvent, patch: Partial<BoardOrder>, fills: CostFill[] = []) {
  return latencyDistribution(executionRows([{ ...order, ...patch }], 1000, null), fills, event)[0].samples
}

it('首尾按实际成交时间计算，同订单号、成交号跨品种互不串单', () => {
  const other = { ...order, instrumentId: '000001.XSHE' }
  const rows = executionRows([order, other], 1000, null)
  const fills = [late, fill('a', '300', 130, other), early]
  expect(latencyDistribution(rows, fills, 'first')).toEqual([
    { id: 'XSHG', samples: [20] },
    { id: 'XSHE', samples: [30] },
  ])
  expect(latencyDistribution(rows, fills, 'final')).toEqual([
    { id: 'XSHG', samples: [45] },
    { id: 'XSHE', samples: [30] },
  ])
})

it('部分成交后改价、撤单可算首笔，不能充当确认或全成', () => {
  const patch = { orderStatus: 'CANCELED', amended: true, filledQty: '100', ackAt: undefined, endTime: 900 }
  expect(samples('first', patch, [early])).toEqual([20])
  expect(samples('final', patch, [early])).toEqual([])
  expect(samples('ack', patch, [early])).toEqual([])
  expect(samples('ack', { ...patch, ackAt: 100 }, [early])).toEqual([0])
})

it('拒单只读明确的拒单时间，不能用最后更新时间或其他终态代替', () => {
  const patch = { orderStatus: 'REJECTED', filledQty: '0', endTime: 140 }
  expect(samples('reject', patch)).toEqual([])
  expect(samples('reject', { ...patch, rejectedAt: 130 })).toEqual([30])
  expect(samples('reject', { ...patch, rejectedAt: 80 })).toEqual([])
  expect(samples('reject', { rejectedAt: 111 })).toEqual([])
  expect(samples('ack', patch)).toEqual([])
})

it('历史截断、时间缺失或倒序、身份冲突及重复回报不推断首尾耗时', () => {
  for (const event of ['first', 'final'] as const) {
    expect(samples(event, { submittedAt: undefined }, [early, late])).toEqual([])
    expect(samples(event, {}, [late])).toEqual([])
    expect(samples(event, {}, [early, { ...late, time: null }])).toEqual([])
    expect(samples(event, {}, [early, { ...late, time: 99 }])).toEqual([])
    expect(samples(event, {}, [early, { ...late, instrument: '000001.XSHE' }])).toEqual([])
    expect(samples(event, { ledgerId: 'x' }, [early, { ...late, ledgerOrderId: 'y' }])).toEqual([])
    expect(samples(event, {}, [early, early, early])).toEqual([])
  }
})

it('逐单图保留等耗时、跨场所同号订单的原始行，切换四个事件与分位图同源', () => {
  const second = { ...order, instrumentId: '000001.XSHE' }
  const reject = { ...order, clientOrderId: 'r', orderStatus: 'REJECTED', filledQty: '0', rejectedAt: 119 }
  const rows = executionRows([order, second, reject], 1000, null)
  const fills = [late, fill('a', '300', 145, second), early]
  for (const event of ['ack', 'first', 'final', 'reject'] as const) {
    const groups = latencyObservations(rows, fills, event)
    expect(groups.map(({ id, samples }) => ({ id, samples: samples.map((point) => point.ms) }))).toEqual(
      latencyDistribution(rows, fills, event),
    )
    const points = groups.flatMap((group) => group.samples)
    if (event === 'reject') {
      expect(points).toHaveLength(1)
      expect(points[0].row).toBe(rows[2])
      expect(points[0].ms).toBe(19)
    } else {
      expect(points).toHaveLength(2)
      expect(points[0].row).toBe(rows[0])
      expect(points[1].row).toBe(rows[1])
      expect(points[0].row.key).not.toBe(points[1].row.key)
    }
  }
})

it('零耗时仍有独立点，身份冲突、重复成交与残缺成交不能生成伪点', () => {
  const rows = executionRows([{ ...order, ackAt: 100 }], 1000, null)
  expect(latencyObservations(rows, [], 'ack')[0].samples).toEqual([{ row: rows[0], ms: 0 }])
  expect(latencyObservations(rows, [late], 'first')[0].samples).toEqual([])
  expect(latencyObservations(rows, [early, early, early], 'final')[0].samples).toEqual([])
  const conflict = executionRows([order, { ...order, ledgerId: 'other' }], 1000, null)
  expect(latencyObservations(conflict, [], 'ack')[0].samples).toEqual([])
})
