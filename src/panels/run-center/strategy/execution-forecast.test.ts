// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { EnginePreTrade } from '@katanaview/market/wire/engine'
import { executionRows } from './execution-monitor'
import { executionForecast, parentForecast } from './execution-forecast'
import type { BoardOrder, BoardFill } from './types'

const instrument = 'SIM1USDT-PERP.SIM'
function sample() {
  const first: EnginePreTrade = {
    account: 'a',
    parentClientId: 'p',
    instrument,
    side: 'BUY',
    qty: '4',
    limit: '102',
    currency: 'USDT',
    version: 1,
    at: 9,
    mid: '100',
    feeBp: 1,
    spreadBp: 2,
    waitBp: 4,
    impactBp: 3,
  }
  const second = { ...first, version: 2, at: 39, mid: '101', feeBp: 2 }
  const parent: BoardOrder = {
    clientOrderId: 'p',
    strategyId: 's',
    instrumentId: instrument,
    orderSide: 'BUY',
    venueOrderId: null,
    orderType: 'LIMIT',
    orderStatus: 'ACCEPTED',
    quantity: '6',
    filledQty: '3',
    price: '102',
    avgPx: null,
    triggerPrice: null,
    reduceOnly: false,
    planId: 'plan',
    role: null,
    tsLast: 61,
    submittedAt: 10,
    preTrade: first,
    planVersion: 2,
    executionPlan: {
      id: 'plan',
      account: 'a',
      events: [],
      versions: [1, 2].map((version) => ({
        version,
        effectiveAt: version === 1 ? 10 : 40,
        start: 20,
        end: 80,
        totalQty: version === 1 ? '4' : '6',
        slices: [
          { no: 1, qty: '2', clientOrderId: 'a1', start: 20, end: 40 },
          { no: 2, qty: version === 1 ? '2' : '4', clientOrderId: 'a2', start: 50, end: 80 },
        ],
      })),
    },
  }
  const firstChild: BoardOrder = {
    ...parent,
    executionPlan: undefined,
    clientOrderId: 'a1',
    parentClientId: 'p',
    planVersion: 1,
    quantity: '2',
    filledQty: '2',
    submittedAt: 20,
  }
  const secondChild: BoardOrder = {
    ...firstChild,
    clientOrderId: 'a2',
    planVersion: 2,
    quantity: '4',
    filledQty: '1',
    preTrade: second,
    submittedAt: 50,
  }
  const one: BoardFill = {
    tradeId: 'first',
    clientOrderId: 'a1',
    instrumentId: instrument,
    strategyId: 's',
    orderSide: 'BUY',
    venueOrderId: null,
    lastQty: '2',
    lastPx: '100.2',
    commission: '0.01',
    commissionCurrency: 'USDT',
    tsEvent: 30,
    beforeMid: '100.1',
    afterMid: '100.15',
    planVersion: 1,
  }
  const two: BoardFill = {
    ...one,
    tradeId: 'second',
    clientOrderId: 'a2',
    lastQty: '1',
    lastPx: '101.1',
    tsEvent: 60,
    beforeMid: '101',
    afterMid: '101.05',
    planVersion: 2,
  }
  const instance: Parameters<typeof executionForecast>[0] = {
    account: 'a',
    id: 's',
    orders: [parent, firstChild, secondChild],
    fills: [one, two],
    instrumentTerms: new Map([[instrument, { kind: 'linear', base: 'SIM1', quote: 'USDT' }]]),
  }
  function report(index = 0) {
    const rows = executionRows(instance.orders, 80, null)
    return executionForecast(instance, rows, rows[index])
  }
  return { report, instance, one, two, first, second, parent, firstChild, secondChild }
}

it('母单和任一子单均按冻结版本比较同量成本，修订不追溯，重复回报和母单回报不双计', () => {
  const { report, instance, one } = sample()
  instance.fills.push({ ...one }, { ...one, clientOrderId: 'p' }, { ...one, tradeId: 'other', strategyId: 'other' })
  const result = report(2)
  expect(result).toEqual(report())
  expect(result.gaps.size).toBe(0)
  expect(result.versions.map((v) => v.quantity)).toEqual(['2', '1'])
  expect(parentForecast(result.versions)).toEqual({ qty: '3', expected: '0.3111', actual: '0.52', delta: '0.2089' })
  const [a, b] = result.versions
  expect(a.parts.map((r) => r.actual)).toEqual(['0.01', '0.1', '0.2', '0.1', '0.41'])
  expect(a.parts.at(-1)).toMatchObject({ bp: '10', projected: '0.4', expected: '0.2', delta: '0.21' })
  expect(b.parts.at(-1)).toMatchObject({
    bp: '11',
    projected: '0.4444',
    expected: '0.1111',
    actual: '0.11',
    delta: '-0.0011',
  })
})

it('只对各自可观测的数量比较，缺盘口仍按冻结中价计总滑点，缺费或异币不推断为零', () => {
  const { report, one, two } = sample()
  delete one.afterMid
  two.commissionCurrency = 'BTC'
  const [a, b] = report().versions
  expect(parentForecast([a, b])).toEqual({ qty: '2', expected: '0.2', actual: '0.41', delta: '0.21' })
  expect(a.parts.map((r) => r.actual)).toEqual(['0.01', null, '0.2', null, '0.41'])
  expect(b.parts.map((r) => r.actual)).toEqual([null, '0.05', '0', '0.05', null])
  expect(b.parts.at(-1)).toMatchObject({ expected: null, actual: null, qty: '0', delta: null })
  two.commission = null
  expect(report().versions[1].parts.at(-1)?.actual).toBeNull()
  two.commission = '0'
  two.commissionCurrency = 'USDT'
  expect(report().versions[1].parts.at(-1)?.actual).toBe('0.1')
})

it('同号异账户、下单后才冻结、版本冲突、同品种单位未知均不出比较', () => {
  const { instance, report, firstChild, first, second } = sample()
  instance.account = 'b'
  expect(report().versions).toHaveLength(0)
  instance.account = 'a'
  firstChild.preTrade = { ...first, mid: '99' }
  second.at = 51
  expect(report().gaps.has('freeze')).toBe(true)
  expect(report().versions).toHaveLength(0)
  instance.rawQuantitySymbols = [instrument]
  expect(report().gaps.has('spec')).toBe(true)
})

it('没有逐笔版本、超限成交、超出实报量或错误方向不借用其他版本的预测', () => {
  const { report, one, two } = sample()
  delete one.planVersion
  two.lastPx = '103'
  expect(report().versions.map((v) => v.quantity)).toEqual(['0', '0'])
  expect(report().gaps.has('receipt')).toBe(true)
  one.planVersion = 1
  one.lastQty = '3'
  two.orderSide = 'SELL'
  expect(report().gaps.has('quantity')).toBe(true)
  expect(report().versions.map((v) => v.quantity)).toEqual(['0'])
})

it('缺事前快照不从成交价倒推；卖单负滑点、返佣保留原符号', () => {
  const { instance, report, first, second, one } = sample()
  for (const o of instance.orders) {
    o.orderSide = 'SELL'
    o.price = '99'
  }
  for (const f of instance.fills) f.orderSide = 'SELL'
  for (const p of [first, second]) {
    p.side = 'SELL'
    p.limit = '99'
  }
  one.commission = '-0.01'
  expect(report().versions[0].parts.map((r) => r.actual)).toEqual(['-0.01', '-0.1', '-0.2', '-0.1', '-0.41'])
  for (const o of instance.orders) delete o.preTrade
  expect(report().gaps.has('missing')).toBe(true)
  expect(report().versions).toEqual([])
})

it('回报迟到只更新原版本，同一母单发生改量后不重算旧成交的预测', () => {
  const { parent, report, one } = sample()
  const plan = parent.executionPlan!
  plan.asOf = 65
  one.receivedAt = 70
  expect(report().versions.map((v) => v.quantity)).toEqual(['0', '1'])
  plan.asOf = 70
  expect(report().versions.map((v) => v.quantity)).toEqual(['2', '1'])
  plan.versions[1].totalQty = '7'
  expect(report().versions.map((v) => v.quantity)).toEqual(['2'])
  expect(report().gaps.has('freeze')).toBe(true)
})
