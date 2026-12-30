// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { executionRows } from './execution-monitor'
import { orderJourney } from './order-journey'
import { fillKey } from './selection'
import type { BoardFill, BoardOrder } from './types'

const root: BoardOrder = {
  clientOrderId: 'P',
  strategyId: 'alpha',
  instrumentId: '600000.XSHG',
  orderSide: 'BUY',
  venueOrderId: null,
  orderType: 'LIMIT',
  orderStatus: 'FILLED',
  quantity: '200',
  filledQty: '200',
  price: '10',
  avgPx: '10',
  triggerPrice: null,
  reduceOnly: false,
  planId: null,
  role: null,
  tsLast: 900,
  submittedAt: 100,
  ackAt: 105,
}
const first: BoardOrder = {
  ...root,
  clientOrderId: 'A',
  parentClientId: 'P',
  quantity: '100',
  filledQty: '100',
  submittedAt: 112,
  ackAt: 114,
}
const second: BoardOrder = { ...first, clientOrderId: 'B', submittedAt: 113, ackAt: 115 }
function fill(order: BoardOrder, tradeId: string, tsEvent: number | null): BoardFill {
  return {
    tradeId,
    clientOrderId: order.clientOrderId,
    strategyId: order.strategyId,
    instrumentId: order.instrumentId,
    orderSide: order.orderSide,
    venueOrderId: order.venueOrderId,
    lastQty: order.filledQty,
    lastPx: '10',
    commission: null,
    commissionCurrency: null,
    tsEvent,
  }
}

it('关联树只采用同品种原始父子关系，成交不重复计算母单累计量和重复推送', () => {
  const unrelated = { ...first, instrumentId: '000001.XSHE' }
  const rows = executionRows([root, first, second, unrelated], 2000, null)
  const a = fill(first, 'F1', 127)
  const b = fill(second, 'F2', 120)
  const journey = orderJourney(rows, rows[0], [
    a,
    { ...a, fromLedger: true },
    b,
    fill(root, 'TOTAL', 130),
    fill(unrelated, 'F1', 120),
    { ...a, strategyId: 'other', tradeId: 'F3' },
    { ...a, orderSide: 'SELL', tradeId: 'F4' },
  ])!
  expect(journey.events.filter((x) => x.kind === 'order')).toHaveLength(3)
  expect(journey.events.find((x) => x.id === rows[1].key)?.parentId).toBe(rows[0].key)
  expect(journey.events.find((x) => x.id === fillKey(a))?.parentId).toBe(rows[1].key)
  expect(journey.steps.filter((x) => x.fill).map((x) => x.fill)).toEqual([b, a])
  expect(journey.steps.map((x) => x.time)).toEqual([100, 105, 112, 113, 114, 115, 120, 127])
  expect(journey.steps.at(-1)?.seconds).toBe(0.007)
})

it('按台账父单号认领，聚焦子单时保留兄弟节点，但仅重放当前子树', () => {
  const rows = executionRows(
    [{ ...root, ledgerId: 'L' }, { ...first, parentClientId: undefined, parentLedgerId: 'L' }, second],
    2000,
    null,
  )
  const a = fill(first, 'F1', 114)
  const journey = orderJourney(rows, rows[1], [a, fill(second, 'F2', 115)])!
  expect(journey.root).toBe(rows[0])
  expect(journey.events.some((x) => x.row === rows[2])).toBe(true)
  expect(journey.steps.map((x) => x.kind)).toEqual(['order', 'ack', 'fill'])
  expect(journey.steps.map((x) => x.seconds)).toEqual([0, 0.002, 0])
  expect(journey.steps.at(-1)?.fill).toBe(a)
})

it('拒单时间只读事件，不拿确认、末次刷新或其他终态凑数', () => {
  const reject = { ...root, orderStatus: 'REJECTED', filledQty: '0', rejectedAt: 140, endTime: 800 }
  const rows = executionRows([reject], 2000, null)
  expect(orderJourney(rows, rows[0], [])!.steps.map((x) => x.time)).toEqual([100, 140])
  const missing = executionRows([{ ...reject, rejectedAt: undefined }], 2000, null)
  expect(orderJourney(missing, missing[0], [])!.steps.map((x) => x.kind)).toEqual(['order'])
})

it('时间未知时保留可选记录但不回放，重号和环形父子关系拒绝串联', () => {
  const rows = executionRows([{ ...root, submittedAt: undefined, ackAt: undefined }], 2000, null)
  const result = orderJourney(rows, rows[0], [fill(root, 'F1', null)])!
  expect(result.events).toHaveLength(2)
  expect(result.steps).toHaveLength(0)
  expect(result.untimed).toBe(2)
  const duplicate = executionRows([root, { ...root }], 2000, null)
  expect(orderJourney(duplicate, duplicate[0], [])).toBeNull()
  const cycle = executionRows([{ ...root, parentClientId: 'A' }, first], 2000, null)
  expect(orderJourney(cycle, cycle[0], [])).toBeNull()
})
