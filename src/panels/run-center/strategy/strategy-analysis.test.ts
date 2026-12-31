// SPDX-License-Identifier: AGPL-3.0-only
import { buildTrips, type Ledger } from '@katanaview/ledger'
import { fill as tripFill, PERP, usdt } from '@katanaview/ledger/testing'
import type { EngineFill, EngineSnapshot, EngineView } from '@katanaview/market/wire/engine'
import { beforeAll, expect, it, vi } from 'vite-plus/test'
import { traceFromEngine } from './analysis-engine'
import { closedReturns } from './closed-returns'
import {
  applyPriorTrades,
  costFillsOf,
  engineInstances,
  priorTradeQueries,
  strategyReview,
  strategyScope,
} from './analysis'
import { costReport } from './execution-cost'
import { instanceActivity, inspectActivity, quantityText, averageText } from './activity'
import {
  fillKey,
  fillSelection,
  instanceKey,
  instanceCostTrips,
  instanceTrips,
  orderKey,
  orderSelection,
  selectionFor,
  tripForFill,
} from './selection'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const instrumentId = 'BTC-USDT-SWAP.OKX'
const account = 'OKX-001'
const common = { instrumentId, clientOrderId: 'C1', orderSide: 'BUY', venueOrderId: null }
const fill = (strategyId: string, tradeId = 'F1'): EngineFill => ({
  ...common,
  strategyId,
  tradeId,
  lastQty: '1',
  lastPx: '101',
  commission: '0.1',
  commissionCurrency: 'USDT',
  tsEvent: 20,
})

function view(exec = 'sandbox'): EngineView {
  const ids = ['alpha', 'beta']
  const snapshot: EngineSnapshot = {
    account: { accountId: account, balances: [] },
    engine: { node: 'node', exec, venue: 'OKX', state: 'running', halted: null, ts: 24 },
    instances: ids.map((id) => ({
      id,
      catalogId: 'trend',
      catalogVersion: '1',
      account,
      state: 'running',
      params: {},
      symbols: [instrumentId],
      fillsToday: null,
      pnlToday: null,
    })),
    positions: ids.map((strategyId) => ({
      strategyId,
      instrumentId,
      positionSide: 'LONG',
      quantity: '1',
      avgPxOpen: '101',
      realizedPnl: null,
      unrealizedPnl: null,
      tsOpened: 20,
    })),
    orders: ids.map((strategyId) => ({
      ...common,
      strategyId,
      orderType: 'MARKET',
      orderStatus: 'FILLED',
      quantity: '1',
      filledQty: '1',
      price: null,
      avgPx: '101',
      triggerPrice: null,
      reduceOnly: false,
      planId: null,
      role: null,
      tsLast: 21,
    })),
    fills: ids.map((id) => fill(id)),
    fillsTotal: 2,
    fillsTruncated: false,
    strategies: [],
    catalog: [],
    instruments: [],
    interventions: null,
  }
  return {
    snapshot,
    link: 'connected',
    receivedAt: 25,
    records: {},
    url: '',
    orderRejects: [{ at: 23, instance: 'beta', clientOrderId: 'C2', reason: '交易锁', check: 'lock' }],
  }
}

it('实例相同品种、相同订单和成交编号，只看自己的快照与拒单，失联不残留', () => {
  const source = view()
  const [alpha, beta] = engineInstances(source, null)
  expect(alpha.symbols).toEqual(['BTCUSDT-PERP.OKX'])
  expect(alpha.positions.map((row) => row.strategyId)).toEqual(['alpha'])
  expect(alpha.orders.map((row) => row.strategyId)).toEqual(['alpha'])
  expect(alpha.fills.map((row) => row.strategyId)).toEqual(['alpha'])
  expect(alpha.audit).toEqual([])
  expect(beta.audit).toMatchObject([{ label: '网关拒单', clientOrderId: 'C2' }])
  const selected = strategyScope(beta, beta.orders[0], null)
  expect(selected.audit.map((event) => event.label)).toEqual(['引擎订单', '引擎成交'])
  expect(selected.costs.get(beta.fills[0])?.bps).toBeNull()
  expect(strategyScope(beta, null, null).audit[0].label).toBe('网关拒单')
  expect(engineInstances({ ...source, link: 'connecting' }, null)).toEqual([])
  expect(strategyScope(null, null, null)).toMatchObject({ fills: [], orders: [], audit: [], fees: [] })
})

it('事件只取当前实例的订单末态、实际成交与网关拒单，回补去重，缺时间不打点', () => {
  const [alpha, beta] = engineInstances(view(), null)
  const first = alpha.fills[0]
  alpha.fills.push({ ...first, fromLedger: true }, { ...first, clientOrderId: 'C3', tsEvent: null })
  const activity = instanceActivity(alpha)
  expect(activity).toMatchObject({ fillCount: 2, missing: 1 })
  expect(activity.events.map(({ kind, at }) => [kind, at])).toEqual([
    ['run', 21],
    ['fill', 20],
  ])
  expect(activity.events[1].fill).toBe(first)
  expect(instanceActivity(beta).events[0]).toMatchObject({
    kind: 'alert',
    at: 23,
    ref: 'C2',
    detail: expect.stringContaining('交易锁'),
  })
  expect(instanceActivity({ ...alpha, orders: [], fills: [] })).toMatchObject({ events: [], missing: 0, fillCount: 0 })
})

it('事件检查沿用查单和逐笔成交入口，网关拒单能从其他订单的筛选里返回审计', () => {
  const [, beta] = engineInstances(view(), null)
  const [reject, order, trade] = instanceActivity(beta).events
  const target = { pickOrder: vi.fn(), pickFill: vi.fn(), order: beta.orders[0] }
  expect(inspectActivity(order, target)).toBe('orders')
  expect(target.pickOrder).toHaveBeenCalledWith(beta.orders[0])
  expect(inspectActivity(trade, target)).toBe('trades')
  expect(target.pickFill).toHaveBeenCalledWith(beta.fills[0])
  expect(inspectActivity(reject, target)).toBe('journal')
  expect(target.pickOrder).toHaveBeenLastCalledWith(null)
})

it('回补成交不重复收费，缺费、零费、返佣和多币种各自保留，聚焦只汇总所选订单', () => {
  const [alpha] = engineInstances(view(), null)
  const row = alpha.fills[0]
  const zero = { ...row, tradeId: 'F3', commission: '0' }
  const unknown = { ...row, tradeId: 'F4', commission: null }
  alpha.fills.push({ ...row }, { ...row, tradeId: 'F2', commission: '-0.01' }, zero, unknown, {
    ...row,
    clientOrderId: 'C2',
    commissionCurrency: 'BTC',
  })
  const scope = strategyScope(alpha, null, null)
  expect(scope.fills).toHaveLength(5)
  expect(scope.costs.get(zero)?.fees).toMatchObject([{ amount: '0' }])
  expect(scope.costs.get(unknown)?.fees).toEqual([])
  const measured = costFillsOf(alpha, null)
  expect(measured.find((f) => f.tradeId === 'F4')?.fees).toBeNull()
  expect(measured.find((f) => f.tradeId === 'F3')?.fees).toMatchObject([{ amount: '0' }])
  expect(scope.fees).toMatchObject([
    { amount: '0.09', currency: 'USDT' },
    { amount: '0.1', currency: 'BTC' },
  ])
  expect(strategyScope(alpha, alpha.orders[0], null).fees).toMatchObject([{ amount: '0.09', currency: 'USDT' }])
})

// 只替换台账读口。订单追踪、到达价、滑点和费用全部经过正式实现。
function ledger(instrument = 'BTCUSDT-PERP.OKX', ref = 'engine:OKX-001:demo'): Ledger {
  const identity = { accountId: 'A', instrument, deletedAt: null }
  const tables: Record<string, unknown[]> = {
    accounts: [{ id: 'A', external: { provider: 'engine', ref }, source: 'sim' }],
    orders: [
      {
        ...identity,
        id: 'O1',
        exchangeOrderId: 'C1',
        intentId: 'I1',
        by: 'strategy',
        comment: '',
        state: 'filled',
        createdAt: 15,
        endedAt: 21,
        events: [{ kind: 'filled', time: 21, note: '' }],
      },
    ],
    intents: [
      {
        ...identity,
        id: 'I1',
        by: 'strategy',
        strategyId: 'alpha',
        time: 14,
        verdict: 'allowed',
        arrival: { time: 14, bid: '99', ask: '101', last: null, source: 'book' },
      },
    ],
    trips: [],
    instruments: [
      { ref: instrument, kind: 'linear', base: 'BTC', quote: 'USDT', contractSize: '1', tickSize: '0.1', qtyStep: '0' },
    ],
    trades: [
      {
        ...identity,
        id: 'T1',
        orderId: 'O1',
        execId: 'F1',
        kind: 'fill',
        side: 'buy',
        time: 20,
        qty: '1',
        price: '101',
        fees: [{ kind: 'commission', amount: '0.1', currency: 'USDT' }],
      },
    ],
  }
  return {
    queryAll: ({ kind }: { kind: string }) => tables[kind] ?? [],
    query: ({ kind }: { kind: string }) => (kind === 'instruments' ? tables.instruments : []),
  } as unknown as Ledger
}

it('核对环境、账户、实例、品种、订单及成交号，追踪以真实到达中价计算成本', () => {
  const data = ledger()
  const [alpha, beta] = engineInstances(view(), data)
  expect(alpha.orders[0].ledgerId).toBe('O1')
  expect(alpha.fills[0].ledgerId).toBe('T1')
  expect(beta.orders[0].ledgerId).toBeUndefined()
  expect(beta.fills[0].ledgerId).toBeUndefined()
  const selected = strategyScope(alpha, alpha.orders[0], data)
  expect(selected.costs.get(alpha.fills[0])).toMatchObject({ bps: '+100.0', tone: 'down' })
  expect(selected.fees).toMatchObject([{ amount: '0.1' }])
  expect(selected.audit).toContainEqual(expect.objectContaining({ label: '下单前检查', trace: { orderId: 'O1' } }))
  expect(engineInstances(view('gateway'), data)[0].orders[0].ledgerId).toBeUndefined()
  expect(engineInstances(view(), ledger('ETHUSDT-PERP.OKX'))[0].orders[0].ledgerId).toBeUndefined()
  expect(engineInstances(view(), ledger(undefined, 'engine:OTHER:demo'))[0].orders[0].ledgerId).toBeUndefined()
  const changed = view()
  changed.snapshot!.fills[0].tradeId = 'F2'
  expect(engineInstances(changed, data)[0].fills[0].ledgerId).toBeUndefined()
})

function table(data: Ledger, kind: 'orders' | 'accounts' | 'trades' | 'intents' | 'trips' | 'instruments') {
  return data.queryAll({ kind }) as unknown as Record<string, unknown>[]
}

function withMultiplier(exec = 'sandbox') {
  const source = view(exec)
  source.snapshot!.instruments = [{ instrumentId, multiplier: '0.1', sizeIncrement: '1', priceIncrement: '0.01' }]
  return source
}

it('算法计划、试算和委托按相同乘数投影，保留成交时刻和版本，拒绝另一个账户的计划', () => {
  const source = withMultiplier()
  const order = source.snapshot!.orders[0]
  order.planId = 'parent'
  order.planVersion = 1
  order.executionPlan = {
    id: 'parent',
    account,
    asOf: 24,
    duplicateCount: 1,
    events: [],
    versions: [
      {
        version: 1,
        effectiveAt: 9,
        start: 10,
        end: 22,
        totalQty: '1',
        slices: [{ no: 1, qty: '1', start: 10, end: 22, clientOrderId: 'child' }],
      },
    ],
  }
  order.preTrade = {
    account,
    parentClientId: 'parent',
    instrument: order.instrumentId,
    side: 'BUY',
    qty: '1',
    limit: '101',
    currency: 'USDT',
    version: 1,
    at: 9,
    mid: '99',
    feeBp: 1,
    spreadBp: 2,
    waitBp: 3,
    impactBp: 4,
  }
  order.submittedAt = 10
  order.submitMid = '100'
  Object.assign(source.snapshot!.fills[0], { planVersion: 1, receivedAt: 21, beforeMid: '100', afterMid: '101' })
  const [alpha] = engineInstances(source, null)
  expect(alpha.orders[0]).toMatchObject({
    quantity: '0.1',
    planVersion: 1,
    submitMid: '100',
    preTrade: { qty: '0.1' },
    executionPlan: { asOf: 24, duplicateCount: 1, versions: [{ totalQty: '0.1', slices: [{ qty: '0.1' }] }] },
  })
  expect(alpha.fills[0]).toMatchObject({
    lastQty: '0.1',
    planVersion: 1,
    receivedAt: 21,
    beforeMid: '100',
    afterMid: '101',
  })
  expect(costFillsOf(alpha, null)[0].bench).toEqual({ price: '100', basis: 'mid', time: 10, dataTime: 10 })
  const stale = { ...alpha, orders: [{ ...alpha.orders[0], submittedAt: 23 }] }
  expect(costFillsOf(stale, null)[0].bench).toBeNull()
  const replaced = { ...alpha, orders: [{ ...alpha.orders[0], planVersion: 2 }] }
  expect(costFillsOf(replaced, null)[0].bench).toBeNull()
  order.executionPlan.account = 'other'
  order.preTrade.account = 'other'
  const unlinked = engineInstances(source, null)[0].orders[0]
  expect(unlinked.executionPlan).toBeUndefined()
  expect(unlinked.preTrade).toBeUndefined()
  expect(unlinked.submitMid).toBeUndefined()
})

it('镜像按引擎合约乘数换算基础数量，未知规格或未支持的市场保留原值', () => {
  const source = withMultiplier()
  const [alpha] = engineInstances(source, null)
  expect(alpha.orders[0]).toMatchObject({ quantity: '0.1', filledQty: '0.1' })
  expect(alpha.fills[0].lastQty).toBe('0.1')
  expect(averageText(alpha, alpha.fills[0].instrumentId, '48375.10096618357487922705314')).toBe('48,375.101')
  expect(averageText(alpha, alpha.fills[0].instrumentId, '48215.7')).toBe('48,215.70')
  expect(averageText(alpha, alpha.fills[0].instrumentId, null)).toBe('—')
  expect(alpha.positions[0].quantity).toBe('0.1')
  expect(quantityText(alpha, alpha.positions[0].instrumentId, alpha.positions[0].quantity)).toBe('0.1 BTC')
  expect(alpha.positionSizes?.get('BTCUSDT-PERP.OKX|LONG')).toEqual({ text: '0.1 BTC', hint: '1 张' })
  expect(instanceActivity(alpha).events.find((item) => item.fill)?.detail).toContain('0.1 BTC')
  const [raw] = engineInstances(view(), null)
  expect(raw).toMatchObject({ rawQuantitySymbols: ['BTCUSDT-PERP.OKX'] })
  expect(quantityText(raw, 'BTCUSDT-PERP.OKX', '1')).toBe('1 原量')
  expect(quantityText(raw, 'BTCUSDT-PERP.OKX', '0.1', true)).toBe('0.1')
  expect(raw.fills[0].lastQty).toBe('1')
  const snapshot = source.snapshot!
  snapshot.instruments.push({ ...snapshot.instruments[0], instrumentId: 'ES.CME' })
  snapshot.instruments.push({ ...snapshot.instruments[0], instrumentId: '600519.XSHG', multiplier: '100' })
  snapshot.positions.push({ ...snapshot.positions[0], instrumentId: 'ES.CME' })
  snapshot.positions.push({ ...snapshot.positions[0], instrumentId: '600519.XSHG' })
  expect(engineInstances(source, null)[0].positions.map((row) => row.quantity)).toEqual(['0.1', '1', '100'])
})

it('全部委托与单笔追踪使用相同的引擎母子关系，跨账户、数量冲突或原台账已有父号时不改写', () => {
  const data = ledger()
  Object.assign(data, { accountById: () => table(data, 'accounts')[0] })
  const orders = table(data, 'orders')
  const child = Object.assign(orders[0], { qty: '1', filledQty: '1', side: 'buy', parentId: null as string | null })
  const parent = { ...child, id: 'P', exchangeOrderId: 'P1' }
  orders.push(parent)
  const source = view()
  const snapshot = source.snapshot!
  snapshot.orders.push({ ...snapshot.orders[0], clientOrderId: 'P1' })
  snapshot.orders[0].parentClientId = 'P1'
  const parents = () => [undefined, 'O1', 'P'].map((id) => traceFromEngine(data, source, id).data.orders[0].parentId)
  expect(parents()).toEqual(['P', 'P', 'P'])
  expect(child.parentId).toBeNull()
  expect(traceFromEngine(data, null, undefined).data.orders[0].parentId).toBeNull()
  child.parentId = 'native'
  expect(parents()).toEqual(['native', 'native', 'native'])
  child.parentId = null
  child.qty = '20'
  expect(parents()).toEqual([null, null, null])
  child.qty = '1'
  Object.assign(parent, { accountId: 'B' })
  expect(parents()).toEqual([null, null, null])
})

it('追踪和损耗都只认同一笔成交的明报费用，不改原台账', () => {
  const data = ledger()
  Object.assign(data, { accountById: () => table(data, 'accounts')[0] })
  const trade = table(data, 'trades')[0]
  trade.fees = []
  const source = view()
  const fill = source.snapshot!.fills[0]
  const read = () => traceFromEngine(data, source, 'O1')
  const costs = () => costFillsOf(engineInstances(source, data)[0], data)[0].fees
  fill.commission = '0'
  const expected = [{ kind: 'commission', currency: 'USDT', amount: '0' }]
  expect(read().data.trades[0].fees).toEqual(expected)
  expect(read().reported?.has('T1')).toBe(true)
  expect(costs()).toEqual(expected)
  expect(trade.fees).toEqual([])
  expect(traceFromEngine(data, null, 'O1').data.trades[0].fees).toEqual([])
  for (const patch of [
    { lastPx: '102' },
    { lastQty: '2' },
    { tsEvent: 21 },
    { commission: null },
    { commissionCurrency: '' },
  ]) {
    const old = { ...fill }
    Object.assign(fill, patch)
    expect(read().data.trades[0].fees).toEqual([])
    expect(costs()).toBeNull()
    Object.assign(fill, old)
  }
  trade.fees = [{ kind: 'commission', currency: 'USDT', amount: '0.03' }]
  expect(read().data.trades[0].fees).toEqual(trade.fees)
  expect(read().reported?.has('T1')).toBe(false)
  expect(costs()).toEqual(trade.fees)
})

it('截断快照从同账户同实例同委托回补，不重复换算或收费，歧义单号不认领', () => {
  const data = ledger()
  const source = withMultiplier()
  const snapshot = source.snapshot!
  const trades = table(data, 'trades')
  trades[0].qty = '0.1'
  trades.push({ ...trades[0], id: 'T0', execId: 'F0', time: 12 })
  trades.push({ ...trades[0], id: 'T2', execId: 'F2', orderId: 'O2' })
  trades.push({ ...trades[0], id: 'T3', execId: 'F3', accountId: 'B' })
  trades.push({ ...trades[0], id: 'T4', execId: 'F4', instrument: 'ETHUSDT-PERP.OKX' })
  expect(engineInstances(source, data)[0].fills).toHaveLength(1)
  snapshot.fillsTruncated = true
  const [alpha, beta] = engineInstances(source, data)
  expect(alpha).toMatchObject({ fillsTruncated: true })
  expect(alpha.fills).toMatchObject([
    { tradeId: 'F1', ledgerId: 'T1', lastQty: '0.1' },
    { tradeId: 'F0', ledgerId: 'T0', lastQty: '0.1', fromLedger: true },
  ])
  const scope = strategyScope(alpha, alpha.orders[0], data)
  expect(scope.fees).toMatchObject([{ amount: '0.2', currency: 'USDT' }])
  expect(scope.audit.filter((row) => row.label === '成交')).toHaveLength(2)
  expect(beta.fills).toHaveLength(1)
  const orders = table(data, 'orders')
  orders.push({ ...orders[0], id: 'O2' })
  const [ambiguous] = engineInstances(source, data)
  expect(ambiguous.orders[0].ledgerId).toBeUndefined()
  expect(ambiguous.fills).toHaveLength(1)
  expect(ambiguous.fills[0].ledgerId).toBeUndefined()
})

it('同名账户经网关不改变模拟引擎的持仓单位', () => {
  const source = withMultiplier()
  source.accountGuards = { [account]: 'before' }
  const [alpha] = engineInstances(source, null)
  expect(alpha.positions[0].quantity).toBe('0.1')
  expect(alpha.positionSizes?.get('BTCUSDT-PERP.OKX|LONG')).toEqual({ text: '0.1 BTC', hint: '1 张' })
})

it('执行端未知时即使有合约乘数也保留张数并说明', () => {
  const [alpha] = engineInstances(withMultiplier('unknown'), null)
  expect(alpha.positions[0].quantity).toBe('1')
  expect(alpha.positionSizes?.get('BTCUSDT-PERP.OKX|LONG')).toMatchObject({
    text: '1 张',
    hint: expect.stringContaining('单位'),
  })
})

it('直连持仓明细和总览都用基础数量，不标张数', () => {
  const source = withMultiplier('gateway')
  const [alpha] = engineInstances(source, null)
  const row = alpha.positions[0]
  expect(alpha.positionSizes?.get(`${row.instrumentId}|${row.positionSide}`)).toEqual({ text: '1 BTC' })
  expect(quantityText(alpha, row.instrumentId, row.quantity)).toBe('1 BTC')
})

it('只从匹配的直连台账恢复改价记录，不混入别的策略的同号单', () => {
  const data = ledger()
  Object.assign(table(data, 'accounts')[0], { external: null, source: 'paper' })
  const amended = { kind: 'amended', time: 18, note: 'price 100 → 101' }
  Object.assign(table(data, 'orders')[0], {
    clientId: 'C1',
    price: '101',
    events: [{ kind: 'sent', time: 15, note: '' }, amended, { kind: 'filled', time: 21, note: '' }],
  })
  const source = withMultiplier('gateway')
  for (const i of source.snapshot!.instances) i.account = 'A'
  for (const o of source.snapshot!.orders) Object.assign(o, { venueOrderId: 'O1', orderType: 'LIMIT', price: '101' })
  const [alpha, beta] = engineInstances(source, data)
  expect(alpha.orders[0]).toMatchObject({ submittedAt: 15, endTime: 21, amendments: [amended] })
  expect(beta.orders[0].amendments).toBeUndefined()
})

it('只有同账户同策略同数量的本机 TWAP 才能恢复固定分片，外部场所只读约定间隔', () => {
  const data = ledger()
  const accountRow = table(data, 'accounts')[0],
    original = table(data, 'orders')[0]
  const run = {
    method: { kind: 'twap', timeInterval: '2', szLimit: '0.5', pxLimit: '101' },
    startedAt: 15,
    endsAt: 4015,
  }
  Object.assign(accountRow, { external: null, source: 'paper' })
  Object.assign(original, { clientId: 'C1', side: 'buy', qty: '1', slice: run })
  const source = withMultiplier('gateway')
  for (const instance of source.snapshot!.instances) instance.account = 'A'
  for (const order of source.snapshot!.orders) order.venueOrderId = 'O1'
  const read = () => engineInstances(source, data).map((x) => x.orders[0])
  const [alpha, beta] = read()
  expect(alpha).toMatchObject({ twapIntervalMs: 2000, localTwap: { source: 'paper', run } })
  expect(beta.localTwap).toBeUndefined()
  original.qty = '2'
  expect(read()[0].localTwap).toBeUndefined()
  original.qty = '1'
  Object.assign(accountRow, { source: 'replay', replay: { lastTime: 1000 } })
  expect(read()[0].localTwap).toMatchObject({ source: 'replay', replayAt: 1000 })
  Object.assign(accountRow, { external: { provider: 'okx' }, source: 'sim' })
  expect(read()[0].twapIntervalMs).toBe(2000)
  expect(read()[0].localTwap).toBeUndefined()
})

it('直连网关以实际账户、实例、委托号和台账成交号为准，不再乘一次合约规格', () => {
  const data = ledger()
  const accounts = table(data, 'accounts')
  Object.assign(accounts[0], { name: '练习账户', external: null, source: 'paper' })
  const order = table(data, 'orders')[0]
  Object.assign(order, { clientId: 'C1', exchangeOrderId: null })
  const source = withMultiplier('gateway')
  const snapshot = source.snapshot!
  snapshot.instances[0].account = '练习账户'
  snapshot.orders[0].venueOrderId = 'O1'
  Object.assign(snapshot.fills[0], { venueOrderId: 'O1', tradeId: 'T1' })
  const read = () => engineInstances(source, data)[0]
  const alpha = read()
  expect(alpha.orders[0]).toMatchObject({ ledgerId: 'O1', quantity: '1', filledQty: '1' })
  expect(alpha.fills[0]).toMatchObject({ ledgerId: 'T1', lastQty: '1' })
  expect(alpha.positions[0].quantity).toBe('1')
  expect(strategyScope(alpha, alpha.orders[0], data).costs.get(alpha.fills[0])?.bps).toBe('+100.0')
  snapshot.instances[0].account = 'A'
  expect(read().orders[0].ledgerId).toBe('O1')
  snapshot.fills[0].tradeId = 'F1'
  expect(read().fills[0].ledgerId).toBeUndefined()
  snapshot.orders[0].venueOrderId = 'O2'
  expect(read().orders[0].ledgerId).toBeUndefined()
  snapshot.orders[0].venueOrderId = 'O1'
  order.clientId = 'other'
  expect(read().orders[0].ledgerId).toBeUndefined()
  order.clientId = 'C1'
  accounts.push({ id: 'B', name: 'A', source: 'paper', external: null })
  expect(read().orders[0].ledgerId).toBeUndefined()
})

it('同名直连和镜像按执行端区分，直连无到达价不补算滑点，微小滑点保留原值', () => {
  const data = ledger()
  const accounts = table(data, 'accounts')
  Object.assign(accounts[0], { name: account, source: 'paper', external: null })
  accounts.push({ id: 'B', name: account, external: { provider: 'engine', ref: 'engine:OKX-001:demo' }, source: 'sim' })
  Object.assign(table(data, 'orders')[0], { clientId: 'C1' })
  const source = withMultiplier()
  const snapshot = source.snapshot!
  snapshot.orders[0].venueOrderId = 'O1'
  Object.assign(snapshot.fills[0], { venueOrderId: 'O1', tradeId: 'T1', lastPx: '100.0001' })
  table(data, 'trades')[0].price = '100.0001'
  const intent = table(data, 'intents')[0]
  intent.arrival = null
  snapshot.engine.exec = 'gateway'
  const direct = engineInstances(source, data)[0]
  expect(direct.orders[0]).toMatchObject({ ledgerId: 'O1', quantity: '1' })
  expect(direct.fills[0].ledgerId).toBe('T1')
  const cost = () => strategyScope(direct, direct.orders[0], data).costs.get(direct.fills[0])
  expect(cost()).toMatchObject({ bps: null, fees: [{ amount: '0.1' }] })
  expect(cost()?.rawBps).toBeUndefined()
  intent.arrival = { time: 14, bid: null, ask: null, last: '100', mark: null, dataTime: 14, source: 'last' }
  expect(cost()).toMatchObject({ bps: '+0.0', rawBps: '0.01', tone: 'down' })
  snapshot.engine.exec = 'sandbox'
  const mirrored = engineInstances(source, data)[0]
  expect(mirrored.orders[0]).toMatchObject({ ledgerId: undefined, quantity: '0.1' })
  expect(mirrored.fills[0].ledgerId).toBeUndefined()
})

it('实例切换后不跟随快照顺序，同号换执行端、账户或版本也不能继承复盘', () => {
  const source = view()
  const [alpha, beta] = engineInstances(source, null)
  const chosen = fillSelection(instanceKey(beta), beta.fills[0])
  const picked = selectionFor([beta, alpha], chosen)
  expect(picked.selected?.id).toBe('beta')
  expect(picked.order).toEqual({ instrumentId: 'BTCUSDT-PERP.OKX', clientOrderId: 'C1' })
  expect(picked.symbol).toBe('BTCUSDT-PERP.OKX')
  expect(selectionFor([alpha], chosen).selected).toBeNull()
  expect(selectionFor(engineInstances(view('gateway'), null), chosen).selected).toBeNull()
  expect(selectionFor(engineInstances({ ...source, url: 'ws://other' }, null), chosen).selected).toBeNull()
  expect(selectionFor([{ ...beta, account: 'other' }], chosen).selected).toBeNull()
  source.snapshot!.instances[1].catalogVersion = '2'
  expect(selectionFor(engineInstances(source, null), chosen).selected).toBeNull()
})

it('筛开仓订单仍能看完整一笔，不能捎带同账户的别的策略、缺口或别的品种', () => {
  const data = ledger()
  const [alpha, beta] = engineInstances(view(), data)
  const buy = alpha.fills[0]
  const symbol = buy.instrumentId
  const sell = { ...buy, clientOrderId: 'C2', orderSide: 'SELL', tradeId: 'F2', ledgerId: 'T2' }
  alpha.fills.push(
    sell,
    { ...sell, strategyId: 'beta', ledgerId: 'T3' },
    { ...sell, instrumentId: 'ETH', ledgerId: 'T4' },
  )
  const trip = { accountId: 'A', instrument: symbol, id: 'round', fillIds: ['T1', 'T2'], flags: [] }
  table(data, 'trips').push(
    trip,
    { ...trip, accountId: 'B' },
    { ...trip, instrument: 'ETH' },
    { ...trip, flags: ['fromOpening'] },
    { ...trip, flags: ['missingOpen'] },
    { ...trip, fillIds: ['T1', 'T3'] },
    { ...trip, fillIds: ['T1', 'T4'] },
    { ...trip, fillIds: ['T1', 'missing'] },
  )
  const second = { ...trip, id: 'eth', instrument: 'ETH', fillIds: ['T4'] }
  table(data, 'trips').push(second)
  expect(instanceCostTrips(data, alpha)).toEqual([trip, second])
  for (const order of [buy, sell, null]) {
    const visible = instanceTrips(data, alpha, symbol, order)
    expect(visible).toEqual([trip])
    expect(tripForFill(visible, buy)).toBe('round')
    expect(tripForFill(visible, { ...buy, tsEvent: null })).toBeUndefined()
    expect(tripForFill(visible, { ...buy, ledgerId: undefined })).toBeUndefined()
  }
  expect(instanceTrips(data, alpha, symbol, { instrumentId: symbol, clientOrderId: 'C3' })).toEqual([])
  expect(instanceTrips(data, beta, symbol, null)).toEqual([])
  expect(instanceTrips(null, alpha, symbol, null)).toEqual([])
  expect(instanceTrips(data, null, symbol, null)).toEqual([])
  expect(instanceTrips(data, { ...alpha, ledgerAccountId: undefined }, symbol, null)).toEqual([])
  table(data, 'trips').push({ ...trip, id: 'reverse', fillIds: ['T2'], flags: ['reversedIn'] })
  expect(tripForFill(instanceTrips(data, alpha, symbol, sell), sell)).toBeUndefined()
})

it('外部引擎同一实例同号跨合约，选第二行只保留其委托、成交、费用和有归属的审计', () => {
  const source = view()
  const snap = source.snapshot!
  const other = 'ETH-USDT-SWAP.OKX'
  snap.orders.unshift({ ...snap.orders[0], instrumentId: other, tsLast: 22 })
  snap.fills.unshift({ ...snap.fills[0], instrumentId: other, commission: '9' })
  snap.fillsTotal = snap.fills.length
  snap.positions.push({ ...snap.positions[0], instrumentId: other })
  source.orderRejects = [{ ...source.orderRejects![0], instance: 'alpha', clientOrderId: 'C1' }]
  const [row] = engineInstances(source, null)
  expect(new Set(row.orders.map(orderKey)).size).toBe(2)
  expect(new Set(row.fills.map(fillKey)).size).toBe(2)
  const pick = fillSelection(instanceKey(row), row.fills[1])
  const picked = selectionFor([row], pick)
  const { scope, focus } = strategyReview(picked, null)
  expect(picked.symbol).toBe('BTCUSDT-PERP.OKX')
  const click = orderSelection(instanceKey(row), row.orders[1])
  const onClick = strategyReview(selectionFor([row], click), null)
  expect(onClick.scope).toEqual(scope)
  expect(onClick.focus?.selected.orders).toEqual([row.orders[1]])
  expect(onClick.focus?.selected.fills).toEqual([row.fills[1]])
  expect(onClick.focus?.selected.positions).toEqual(row.positions)
  expect(strategyReview(selectionFor([{ ...row, account: 'other' }], click), null).focus).toBeNull()
  expect(scope.orders.map((o) => o.instrumentId)).toEqual(['BTCUSDT-PERP.OKX'])
  expect(scope.fills.map((f) => f.instrumentId)).toEqual(['BTCUSDT-PERP.OKX'])
  expect(scope.fees.map((f) => f.amount)).toEqual(['0.1'])
  expect(scope.audit.map((a) => a.label)).toEqual(['引擎订单', '引擎成交'])
  const cleared = strategyReview(selectionFor([row], { key: instanceKey(row), symbol: picked.symbol! }), null)
  expect(cleared.scope.orders).toEqual(row.orders)
  expect(cleared.scope.fills).toEqual(row.fills)
  expect(new Set(cleared.scope.audit.map((a) => a.id)).size).toBe(5)
  expect(instanceActivity(row).events).toHaveLength(5)
  const [refresh] = engineInstances(source, null)
  refresh.orders.reverse()
  refresh.fills.reverse()
  const renewed = strategyReview(selectionFor([refresh], click), null)
  expect(renewed.focus).toEqual(onClick.focus)
  expect(renewed.scope.audit).toEqual(scope.audit)
  expect(selectionFor([refresh], pick).fill).toBe(refresh.fills[0])
  refresh.orders.shift()
  expect(strategyScope(refresh, selectionFor([refresh], pick).order, null).fills).toEqual([refresh.fills[0]])
  refresh.fills.shift()
  refresh.symbols = [refresh.orders[0].instrumentId]
  refresh.positions = []
  const stale = selectionFor([refresh], pick)
  expect(stale.symbol).toBeNull()
  expect(stale.fill).toBeUndefined()
  expect(strategyScope(refresh, stale.order, null)).toMatchObject({ orders: [], fills: [], audit: [], fees: [] })
  const next = selectionFor([refresh], orderSelection(instanceKey(row), refresh.orders[0]))
  expect(strategyScope(refresh, next.order, null).fees).toMatchObject([{ amount: '9' }])
  const switched = strategyReview(selectionFor([refresh], fillSelection(instanceKey(row), refresh.fills[0])), null)
  expect(switched.focus?.reviewKey).not.toEqual(focus?.reviewKey)
  expect(switched.focus?.selected.orders).toEqual(refresh.orders)
  expect(switched.scope.audit.map((a) => a.instrumentId)).toEqual([refresh.symbols[0], refresh.symbols[0]])
})

it('镜像同号异合约能分别追踪，两张单各两笔成交，所选明细与整段开平费用分开', () => {
  const source = view()
  const snap = source.snapshot!
  const data = ledger()
  const instrument = 'BTCUSDT-PERP.OKX'
  const other = 'ETHUSDT-PERP.OKX'
  const orders = table(data, 'orders')
  const trades = table(data, 'trades')
  const intents = table(data, 'intents')
  intents.push({ ...intents[0], id: 'I2' }, { ...intents[0], id: 'I3', instrument: other })
  orders.push(
    { ...orders[0], id: 'O2', intentId: 'I2', exchangeOrderId: 'C2' },
    { ...orders[0], id: 'O3', intentId: 'I3', instrument: other },
  )
  const open = { ...snap.orders[0], quantity: '2', filledQty: '2' }
  const close = { ...open, clientOrderId: 'C2', orderSide: 'SELL', tsLast: 25, avgPx: '102' }
  snap.orders = [open, close, { ...snap.orders[0], instrumentId: 'ETH-USDT-SWAP.OKX' }]
  snap.fills = [1, 2, 3, 4].map((i) => ({
    ...fill('alpha', 'F' + i),
    clientOrderId: i <= 2 ? 'C1' : 'C2',
    orderSide: i <= 2 ? 'BUY' : 'SELL',
    lastPx: i <= 2 ? '101' : '102',
    tsEvent: 19 + i,
  }))
  const fills = snap.fills.map((row, i) => {
    const side = i < 2 ? 'buy' : 'sell'
    const id = 'T' + (i + 1)
    if (i)
      trades.push({
        ...trades[0],
        id,
        side,
        time: row.tsEvent,
        price: row.lastPx,
        orderId: i < 2 ? 'O1' : 'O2',
        execId: row.tradeId,
      })
    return tripFill(id, side, row.lastQty, row.lastPx, row.tsEvent!, { fees: [usdt('0.1')] })
  })
  const [round] = buildTrips(fills, PERP, { accountId: 'A', instrument }, 'fifo', 'net')
  table(data, 'trips').push(round)
  trades.push({ ...trades[0], id: 'T5', instrument: other, orderId: 'O3', fees: [usdt('9')] })
  snap.fills.push({ ...snap.fills[0], instrumentId: 'ETH-USDT-SWAP.OKX', commission: '9' })
  snap.fillsTotal = snap.fills.length
  const [row] = engineInstances(source, data)
  expect(row.orders).toHaveLength(3)
  for (const order of row.orders) {
    const picked = selectionFor([row], orderSelection(instanceKey(row), order))
    const { scope, trips, focus } = strategyReview(picked, data)
    expect(scope.orders).toEqual([order])
    const eth = order.instrumentId === other
    const ledgerId = eth ? 'O3' : order.clientOrderId === 'C1' ? 'O1' : 'O2'
    expect(order.ledgerId).toBe(ledgerId)
    expect(scope.audit.length).toBeGreaterThan(0)
    for (const event of scope.audit) expect(event.trace).toEqual({ orderId: ledgerId })
    expect(scope.fills).toHaveLength(eth ? 1 : 2)
    expect(scope.fees).toMatchObject([{ amount: eth ? '9' : '0.2' }])
    expect(focus?.trips).toEqual(trips)
    expect(trips).toEqual(eth ? [] : [round])
    if (!eth) {
      expect(tripForFill(trips, scope.fills[0])).toBe(round.id)
      const [result] = closedReturns(trips)
      expect(result.fees.toFixed()).toBe('0.4')
      expect(result.net.toFixed()).toBe('1.6')
    }
  }
})

it('镜像成交的台账缺到达价时保留引擎提交中价，实测台账优先，成交时间冲突拒绝替补', () => {
  const data = ledger()
  const source = view()
  Object.assign(source.snapshot!.orders[0], { submittedAt: 15, submitMid: '98' })
  const [alpha] = engineInstances(source, data)
  const value = () => costFillsOf(alpha, data)[0].bench
  expect(value()?.price).toBe('100')
  table(data, 'intents')[0].arrival = null
  table(data, 'trades')[0].time = alpha.fills[0].tsEvent
  expect(value()).toMatchObject({ basis: 'mid', price: '98', time: 15 })
  table(data, 'trades')[0].time = 31
  expect(value()).toBeNull()
})

it('成本输入：到达价基准、取价时刻与报价年龄来自台账，缺规格不补默认乘数，不随订单筛选缩小', () => {
  const data = ledger()
  const [alpha] = engineInstances(view(), data)
  const [row] = costFillsOf(alpha, data)
  expect(row).toMatchObject({
    order: orderKey(alpha.fills[0]),
    side: 'buy',
    qty: '1',
    price: '101',
    bench: { price: '100', basis: 'mid', time: 14, dataTime: null },
    spec: { kind: 'linear', contractSize: '1', quote: 'USDT' },
  })
  expect(costReport([row]).sections[0].stats).toMatchObject({ bps: '100', fee: '0.1', cost: '1.1' })

  table(data, 'intents')[0].arrival = {
    time: 14,
    bid: null,
    ask: null,
    last: '98',
    mark: null,
    dataTime: 9,
    source: 'last',
  }
  expect(costFillsOf(alpha, data)[0].bench).toEqual({ price: '98', basis: 'last', time: 14, dataTime: 9 })
  table(data, 'intents')[0].arrival = {
    time: 14,
    bid: null,
    ask: null,
    last: null,
    mark: '97',
    dataTime: null,
    source: 'mark',
  }
  expect(costFillsOf(alpha, data)[0].bench).toMatchObject({ price: '97', basis: 'mark' })

  table(data, 'instruments').length = 0
  expect(costFillsOf(alpha, data)[0].spec).toBeNull()
  expect(costReport(costFillsOf(alpha, data))).toMatchObject({ usable: 0, skipped: { no_spec: 1 } })

  const beta = engineInstances(view(), data)[1]
  expect(costFillsOf(beta, data)[0].bench).toBeNull()
  expect(costFillsOf(null, data)).toEqual([])
  expect(costFillsOf(alpha, null)[0]).toMatchObject({ bench: null, spec: null })
})

it('没有到达价的成交：按订单第一笔成交时刻去查，早于 5 秒或没存到的不用，绝不用成交之后的价', () => {
  const fill = (key: string, order: string, time: number | null, instrument = 'BTCUSDT-PERP.OKX') => ({
    key,
    order,
    instrument,
    side: 'buy' as const,
    time,
    qty: '1',
    price: '100',
    fees: [],
    bench: null,
    spec: { kind: 'linear' as const, contractSize: '1', quote: 'USDT' },
  })
  const rows = [fill('a', 'O1', 9_000), fill('b', 'O1', 7_000), fill('c', 'O2', 20_000), fill('d', 'O3', null)]
  const queries = priorTradeQueries(rows)
  expect(queries).toEqual([
    { instrument: 'BTCUSDT-PERP.OKX', at: 7_000 },
    { instrument: 'BTCUSDT-PERP.OKX', at: 20_000 },
  ])
  const answers = new Map([
    ['BTCUSDT-PERP.OKX\u00007000', { price: '99.9', time: 6_400 }],
    ['BTCUSDT-PERP.OKX\u000020000', null],
  ])
  const done = applyPriorTrades(rows, answers)
  expect(done[0].bench).toEqual({ price: '99.9', basis: 'before_fill', time: 7_000, dataTime: 6_400 })
  expect(done[1].bench).toEqual(done[0].bench)
  expect(done[2]).toMatchObject({ bench: null, benchMissing: 'not_stored' })
  expect(done[3]).toMatchObject({ bench: null })
  expect(done[3].benchMissing).toBeUndefined()
  // 还没问到（不在答案里）的保持原样，不标「没存到」
  expect(applyPriorTrades(rows, new Map())[2].benchMissing).toBeUndefined()
  // 已经有到达价的不查
  expect(priorTradeQueries([{ ...rows[0], bench: { price: '1', basis: 'mid', time: 1, dataTime: null } }])).toEqual([])
})

it('镜像的成交没链到台账也有规格：数量已按引擎乘数换成基础数量，计价币从品种名来；没有乘数的不猜', () => {
  const [alpha] = engineInstances(withMultiplier(), null)
  expect(costFillsOf(alpha, null)[0]).toMatchObject({
    qty: '0.1',
    spec: { kind: 'linear', contractSize: '1', quote: 'USDT' },
  })
  const [raw] = engineInstances(view(), null)
  expect(costFillsOf(raw, null)[0].spec).toBeNull()
  const source = withMultiplier()
  source.snapshot!.instruments[0].instrumentId = 'BTC-USD-SWAP.OKX'
  source.snapshot!.orders.forEach((order) => (order.instrumentId = 'BTC-USD-SWAP.OKX'))
  source.snapshot!.fills.forEach((row) => (row.instrumentId = 'BTC-USD-SWAP.OKX'))
  expect(costFillsOf(engineInstances(source, null)[0], null)[0].spec).toMatchObject({ kind: 'inverse', quote: 'USD' })
})

it('跨场所只用完整品种号查目录，按引擎乘数折一次。同代码不同场所和未知合约不借规格', () => {
  const source = withMultiplier()
  const ref = 'BTCUSDT-PERP.BINANCE'
  const snapshot = source.snapshot!
  snapshot.instruments[0].instrumentId = ref
  snapshot.orders[0].instrumentId = ref
  snapshot.fills[0].instrumentId = ref
  snapshot.instances[0].symbols.push(ref)
  const item = { ref, category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT' } as const
  const directory = new Map([[ref, item]])
  const [alpha] = engineInstances(source, null, directory)
  expect(costFillsOf(alpha, null)[0]).toMatchObject({
    qty: '0.1',
    spec: { quote: 'USDT', kind: 'linear', contractSize: '1' },
  })
  expect(alpha.daily?.currency).toBe('USDT')
  expect(alpha.orders[0].quantity).toBe('0.1')
  expect(costFillsOf(engineInstances(source, null, new Map([['BTCUSDT-PERP.OKX', item]]))[0], null)[0].spec).toBeNull()
  expect(engineInstances(source, null, new Map([[ref, { ...item, quote: 'USDC' }]]))[0].daily?.currency).toBeNull()
  expect(
    costFillsOf(engineInstances(source, null, new Map([[ref, { ...item, quote: 'USD' }]]))[0], null)[0].spec,
  ).toBeNull()
  snapshot.instruments[0].multiplier = '0'
  expect(costFillsOf(engineInstances(source, null, directory)[0], null)[0].spec).toBeNull()
})

it.each(['605990.XSHG', '004998.XSHE', '689990.XSHG', '309790.XSHE', '920999.BJSE'])(
  '股票 %s 的持仓、成交量和费用按股、人民币计，缺乘数时不猜手数',
  (ref) => {
    const source = withMultiplier()
    const snapshot = source.snapshot!
    snapshot.instruments[0] = { ...snapshot.instruments[0], instrumentId: ref, multiplier: '100' }
    snapshot.instances[0].symbols = [ref]
    for (const row of [snapshot.orders[0], snapshot.fills[0], snapshot.positions[0]]) row.instrumentId = ref
    snapshot.fills[0].commissionCurrency = 'CNY'
    const [row] = engineInstances(source, null)
    expect(row.daily?.currency).toBe('CNY')
    expect(quantityText(row, ref, row.positions[0].quantity)).toBe('100 股')
    const [trade] = costFillsOf(row, null)
    expect(trade).toMatchObject({ qty: '100', spec: { kind: 'stock', quote: 'CNY', contractSize: '1' } })
    const [priced] = costReport([{ ...trade, bench: { price: '100', time: 10, dataTime: 9, basis: 'mid' } }]).sections
    expect(priced).toMatchObject({ currency: 'CNY', stats: { fee: '0.1', slippage: '100', cost: '100.1' } })
    snapshot.instruments = []
    expect(costFillsOf(engineInstances(source, null)[0], null)[0].spec).toBeNull()
  },
)
it('旧镜像缺方向只认唯一的引擎委托，已有相反方向或重复映射时不借价', () => {
  const book = ledger()
  const [alpha] = engineInstances(view(), book)
  const order = table(book, 'orders')[0]
  expect(costFillsOf(alpha, book)[0].bench?.price).toBe('100')
  expect(order.side).toBeUndefined()
  const duplicate = { ...alpha, orders: [...alpha.orders, ...alpha.orders] }
  expect(costFillsOf(duplicate, book)[0].bench).toBeNull()
  order.side = 'sell'
  expect(costFillsOf(alpha, book)[0].bench).toBeNull()
  expect(strategyScope(alpha, alpha.orders[0], book).costs.get(alpha.fills[0])?.bps).toBeNull()
})

it('成本输入不借用其他账户的意图或其他品种的成交', () => {
  for (const kind of ['intents', 'trades'] as const) {
    const data = ledger()
    const [alpha] = engineInstances(view(), data)
    table(data, kind)[0][kind === 'intents' ? 'accountId' : 'instrument'] = kind === 'intents' ? 'OTHER' : '600000.XSHG'
    expect(costFillsOf(alpha, data)[0]).toMatchObject({ bench: null, ledgerOrderId: undefined })
  }
})

it('按台账母单识别执行方式，缺母单、异账户、跨策略和循环不继承算法', () => {
  const data = ledger()
  const orders = table(data, 'orders')
  const child = orders[0]
  child.parentId = 'ALGO'
  child.side = 'buy'
  const parent = {
    ...child,
    id: 'ALGO',
    parentId: null as string | null,
    exchangeOrderId: 'P2',
    intentId: 'I2',
    side: 'buy',
    slice: { method: { kind: 'twap' } },
  }
  table(data, 'intents').push({ ...table(data, 'intents')[0], id: 'I2' })
  const method = () => {
    const [alpha] = engineInstances(view(), data)
    const [trade] = costFillsOf(alpha, data)
    expect(trade.method).toBe(alpha.orders[0].executionMethod)
    return trade.method
  }
  expect(method()).toBeUndefined()
  orders.push(parent)
  expect(method()).toBe('twap')
  table(data, 'intents')[1].strategyId = 'beta'
  expect(method()).toBeUndefined()
  table(data, 'intents')[1].strategyId = 'alpha'
  orders[1].accountId = 'B'
  expect(method()).toBeUndefined()
  orders[1].accountId = 'A'
  parent.parentId = 'O1'
  expect(method()).toBeUndefined()
})

it('规范编码、展示编码与交易所原生编码可以认领同一场所同一产品，换场所或重复规格不借用乘数', () => {
  const source = withMultiplier()
  const snapshot = source.snapshot!
  snapshot.instruments[0].instrumentId = 'BTCUSDT.P.OKX'
  const [strategy] = engineInstances(source, ledger('BTC-USDT-SWAP.OKX'))
  expect(strategy.positions[0].quantity).toBe('0.1')
  expect(strategy.fills[0]).toMatchObject({ instrumentId: 'BTCUSDT-PERP.OKX', ledgerId: 'T1' })
  expect(costFillsOf(strategy, ledger('BTC-USDT-SWAP.OKX'))[0].spec).toMatchObject({ contractSize: '1', quote: 'USDT' })
  expect(engineInstances(source, ledger('BTCUSDT-PERP.BINANCE'))[0].fills[0].ledgerId).toBeUndefined()
  snapshot.instruments.push({ ...snapshot.instruments[0], instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '0.01' })
  const raw = engineInstances(source, null)[0]
  expect(raw.rawQuantitySymbols).toContain('BTCUSDT-PERP.OKX')
  expect(costFillsOf(raw, null)[0].spec).toBeNull()
})

it('交割品种可用台账补种类与计价币，镜像用引擎面值一次，原始单位未知时不从台账猜乘数', () => {
  const ref = 'ESZ6.CME'
  const source = withMultiplier()
  const snapshot = source.snapshot!
  snapshot.instruments[0] = { ...snapshot.instruments[0], instrumentId: ref, multiplier: '50' }
  snapshot.instances[0].symbols = [ref]
  for (const row of [snapshot.positions[0], snapshot.fills[0], snapshot.orders[0]]) row.instrumentId = ref
  const data = ledger(ref)
  Object.assign(table(data, 'instruments')[0], { kind: 'future', quote: 'USD', base: 'ES', contractSize: '50' })
  const [strategy] = engineInstances(source, data)
  expect(strategy.positions[0].quantity).toBe('50')
  expect(strategy.daily?.currency).toBe('USD')
  expect(costFillsOf(strategy, data)[0].spec).toMatchObject({ kind: 'future', contractSize: '50', quote: 'USD' })
  snapshot.instruments = []
  expect(engineInstances(source, data)[0].rawQuantitySymbols).toContain(ref)
})
