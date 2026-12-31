// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { createLedger, createMemoryPort, traceOrder, type Ledger, type Order, type Trade } from '@katanaview/ledger'
import type { EngineSnapshot, EngineView } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../panels/kit/host'
import type { PanelContext } from '../panels/kit/types'
import { CostView } from '../panels/run-center/strategy/CostPane'
import { useInstanceView } from '../panels/run-center/strategy/use-instance-view'
import * as controls from '../ui/Button'
import { agentKey, PRESETS } from '../connections/agent/agent-permissions'
import { buildOrderProgress } from '../panels/ledger-tables/order-progress'
import { readTraceData } from '../panels/ledger-tables/order-trace-view'
import { costFillsOf, engineInstances } from '../panels/run-center/strategy/analysis'
import { costReport, costTraceId, groupCosts, groupOrders, hourIn } from '../panels/run-center/strategy/execution-cost'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { orderProgressRecords } from './test-order-progress'

const now = Date.UTC(2026, 9, 8, 3)
const markets = [
  {
    key: 'cn',
    instrument: '600000.XSHG',
    other: '600036.XSHG',
    otherBase: '600036',
    currency: 'CNY',
    filledQty: '500',
    stats: { notional: '5000', slippage: '5', bps: '10', fee: '25', cost: '30', costBps: '60' },
  },
  {
    key: 'perp',
    instrument: 'BTCUSDT-PERP.OKX',
    other: 'ETHUSDT-PERP.OKX',
    otherBase: 'ETH',
    currency: 'USDT',
    filledQty: '0.05',
    stats: { notional: '3000', slippage: '0.3', bps: '1', fee: '1.5', cost: '1.8', costBps: '6' },
  },
]

// 把独立单放到同场所的另一品种，与首张子单共用引擎委托号，台账编号仍各自独立。
function costRecords() {
  const records = orderProgressRecords(new Set<string>(), now)
  for (const account of records.accounts)
    account.external = { provider: 'engine', ref: 'engine:' + account.id + ':demo' }
  for (const order of records.orders) if (order.parentId) order.comment = 'TWAP'
  for (const { key, instrument, other, otherBase } of markets) {
    const spec = records.instruments.find((row) => row.ref === instrument)!
    const intent = records.intents.find((row) => row.instrument === instrument)!
    const order = records.orders.find((row) => row.id === key + '-unlinked')!
    const trade = records.trades.find((row) => row.orderId === order.id)!
    records.instruments.push({ ...spec, ref: other, base: otherBase })
    order.instrument = other
    trade.instrument = other
    order.exchangeOrderId = 'SIM-' + key + '-slice-1'
    order.intentId = key + '-other-intent'
    const time = order.createdAt - 10
    records.intents.push({
      ...intent,
      id: order.intentId,
      instrument: other,
      time,
      request: { ...intent.request, qty: order.qty },
      arrival: { ...intent.arrival!, time },
    })
  }
  return records
}

// 只把脚本读回的场所委托、成交转成策略快照。费用、基准和母子关系全由正式台账提供。
function engineView(account: string, orders: Order[], trades: Trade[]): EngineView {
  const symbol = (ref: string) => ref.replace('USDT-PERP.OKX', '-USDT-SWAP.OKX')
  const common = (order: Order) => ({
    strategyId: 'TWAP',
    instrumentId: symbol(order.instrument),
    clientOrderId: order.exchangeOrderId!,
    venueOrderId: null,
    orderSide: order.side.toUpperCase(),
  })
  const venue = orders[0].instrument.split('.').at(-1)!
  const snapshot: EngineSnapshot = {
    account: { accountId: account, balances: [] },
    engine: { node: 'sim', exec: 'sandbox', venue, state: 'running', halted: null, ts: now },
    instances: [
      {
        id: 'TWAP',
        catalogId: 'TWAP',
        catalogVersion: '1',
        state: 'running',
        account,
        params: {},
        symbols: [...new Set(orders.map((o) => symbol(o.instrument)))],
        fillsToday: null,
        pnlToday: null,
      },
    ],
    positions: [],
    strategies: [],
    catalog: [],
    instruments: [],
    interventions: null,
    fillsTotal: trades.length,
    fillsTruncated: false,
    orders: orders
      .filter((o) => o.exchangeOrderId)
      .map((o) => ({
        ...common(o),
        orderType: o.type.toUpperCase(),
        orderStatus: o.state.toUpperCase(),
        quantity: o.qty,
        filledQty: o.filledQty,
        price: o.price,
        avgPx: o.avgPrice,
        triggerPrice: o.stopPrice,
        reduceOnly: false,
        planId: null,
        role: null,
        tsLast: o.endedAt,
      })),
    fills: trades.map((trade) => ({
      ...common(orders.find((o) => o.id === trade.orderId)!),
      tradeId: trade.execId!,
      lastQty: trade.qty,
      lastPx: trade.price,
      commission: null,
      commissionCurrency: null,
      tsEvent: trade.time,
    })),
  }
  return { snapshot, link: 'connected', receivedAt: now, records: {}, url: '' }
}

// 从真实成本视图取得按钮回调，沿实例视图走到宿主窗口请求为止。无需浏览器或引擎进程。
function checkTraceButton(ledger: Ledger, snapshot: EngineView, instrument: string, expectedId: string) {
  const openPanelDialog = vi.fn()
  const ctx = { openPanelDialog } as unknown as PanelContext
  const buttons = vi.spyOn(controls, 'Button')
  function Detail() {
    const { view } = useInstanceView(ctx, snapshot, now)
    const [section] = costReport(view.costFills).sections
    const group = groupCosts(section.rows, ['instrument'], hourIn('UTC')).find(
      (item) => item.labels.instrument === instrument,
    )!
    const order = groupOrders(group).find((item) => costTraceId(item) === expectedId)!
    return h(CostView, {
      view,
      path: {
        section: `${section.basis}:${section.currency}`,
        dimensions: ['instrument'],
        drill: { group: group.key, order: order.key },
      },
      gross: new Map(),
      navigate: () => {},
      openFills: () => {},
    })
  }
  try {
    const content = h(PanelHostContext.Provider, { value: { ledger } as PanelHost }, h(Detail))
    const page = renderToStaticMarkup(h(I18nProvider, { i18n, children: content }))
    expect(page).toContain('查看订单追踪')
    expect(openPanelDialog).not.toHaveBeenCalled()
    const action = buttons.mock.calls.find(([props]) => props.children === '查看订单追踪')?.[0].onClick
    expect(action).toBeTypeOf('function')
    action!({} as Parameters<NonNullable<typeof action>>[0])
    expect(openPanelDialog).toHaveBeenCalledExactlyOnceWith('trace', { orderId: expectedId })
  } finally {
    buttons.mockRestore()
  }
}

it('J07 · 只读脚本按品种核对 A 股与 Crypto 成本，从同号委托追到各自成交和母子单', async () => {
  const port = createMemoryPort()
  await port.commit(costRecords())
  const ledger = createLedger({ open: () => Promise.resolve(port) })
  await ledger.ready
  const data = new Map<string, string>()
  const controller = createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
  try {
    const identity = { kind: 'script', name: 'execution-cost' } as const
    const agent = createAgentApi(controller).connect(identity)
    controller.setAgentGrant(agentKey(identity), {
      levels: PRESETS.find((p) => p.id === 'readonly')!.levels,
      scope: 'all',
    })
    expect(agent.permissions()?.levels).toMatchObject({ tradeRead: 'allow', ledgerWrite: 'deny', orders: 'deny' })
    const before = await port.load()
    const source = readTraceData(ledger)
    const nodes = buildOrderProgress(source.orders, source.trades, source.intents, source.specs)
    for (const { key, instrument, other, currency, filledQty, stats } of markets) {
      const account = key + '-sim'
      const orders = agent.ledger.read({ kind: 'orders', account }) as Order[]
      const trades = agent.ledger.read({ kind: 'trades', account }) as Trade[]
      const snapshot = engineView(account, orders, trades)
      const [instance] = engineInstances(snapshot, ledger)
      expect(instance.ledgerAccountId).toBe(account)
      const report = costReport(costFillsOf(instance, ledger))
      expect(report).toMatchObject({ total: 6, usable: 6, sections: [{ basis: 'mid', currency }] })
      const groups = groupCosts(report.sections[0].rows, ['instrument'], hourIn('UTC'))
      expect(groups).toMatchObject([
        { labels: { instrument }, stats: { ...stats, count: 5, orders: 5 } },
        { labels: { instrument: other }, stats: { count: 1, orders: 1 } },
      ])
      const children = groupOrders(groups[0])
        .map(costTraceId)
        .sort((a, b) => (a ?? '').localeCompare(b ?? ''))
      expect(children).toEqual(Array.from({ length: 5 }, (_, i) => key + '-slice-' + (i + 1)))
      expect(costTraceId(groupOrders(groups[1])[0])).toBe(key + '-unlinked')
      checkTraceButton(ledger, snapshot, instrument, key + '-slice-1')
      const trace = traceOrder(children[0]!, source)!
      expect(trace.order).toMatchObject({ accountId: account, instrument, parentId: key + '-parent' })
      expect(trace.fills).toMatchObject([{ tradeId: 'fill-' + key + '-slice-1' }])
      const parent = nodes.get(trace.order.parentId!)!
      expect(parent).toMatchObject({ scope: 'parent', filledQty, progress: 0.5 })
      expect(parent.children.map((child) => child.order.id)).toEqual(children)

      const wrongAccount = key === 'cn' ? 'perp-sim' : 'cn-sim'
      const fill = instance.fills.find((row) => row.ledgerId === trace.fills[0].tradeId)!
      for (const mismatch of [
        { ledgerAccountId: wrongAccount, fills: [fill] },
        { fills: [{ ...fill, instrumentId: other }] },
        { fills: [{ ...fill, clientOrderId: 'SIM-' + key + '-slice-2' }] },
      ]) {
        const rejected = costReport(costFillsOf({ ...instance, ...mismatch }, ledger))
        expect(rejected).toMatchObject({ usable: 0, skipped: { no_benchmark: 1 } })
        expect(costTraceId(groupOrders(rejected.feeSections[0])[0])).toBeNull()
      }
    }
    expect(await port.load()).toEqual(before)
  } finally {
    controller.dispose()
    ledger.close()
  }
})

it('错误母单号不能把 BTC 报价带入 A 股成本或打开跨账户追踪', async () => {
  const records = costRecords()
  const child = records.orders.find((order) => order.id === 'cn-slice-1')!
  child.parentId = 'perp-parent'
  const port = createMemoryPort()
  await port.commit(records)
  const ledger = createLedger({ open: () => Promise.resolve(port) })
  await ledger.ready
  try {
    const source = engineView(
      'cn-sim',
      records.orders.filter((o) => o.accountId === 'cn-sim'),
      records.trades.filter((t) => t.accountId === 'cn-sim'),
    )
    const [instance] = engineInstances(source, ledger)
    const costs = costFillsOf(instance, ledger)
    expect(costs.filter((fill) => fill.bench)).toHaveLength(5)
    expect(costs.find((fill) => !fill.bench)).toMatchObject({
      instrument: '600000.XSHG',
      ledgerOrderId: undefined,
      bench: null,
    })
    expect(costs.some((fill) => fill.bench?.price === '60000')).toBe(false)
  } finally {
    ledger.close()
  }
})

it('同号委托分账户重放，策略版本、算法、两张子单的三次成交与损耗来自同一批原始记录', async () => {
  const records = costRecords()
  for (const { key } of markets) {
    const parent = records.orders.find((x) => x.id === key + '-parent')!
    const first = records.orders.find((x) => x.id === key + '-slice-1')!
    const second = records.orders.find((x) => x.id === key + '-slice-2')!
    const intent = records.intents.find((x) => x.id === parent.intentId)!
    const fill = records.trades.find((x) => x.orderId === first.id)!
    const batch = records.batches.find((x) => x.id === parent.batchId)!
    first.exchangeOrderId = 'same-1'
    second.exchangeOrderId = 'same-2'
    parent.qty = key === 'cn' ? '200' : '0.02'
    parent.state = 'filled'
    parent.filledQty = parent.qty
    parent.avgPrice = first.avgPrice
    parent.endedAt = second.endedAt
    parent.slice = { method: { kind: 'twap', szLimit: first.qty, pxLimit: first.avgPrice!, timeInterval: '30' } }
    const version = key + '-v2'
    records.strategyVersions.push({
      id: version,
      strategyId: intent.strategyId!,
      accountId: parent.accountId,
      engine: 'sim',
      fingerprint: key + '-config',
      params: {},
      parentId: null,
      firstSeenAt: intent.time - 1,
      batchId: batch.id,
      origin: 'import',
      rev: 0,
      deletedAt: null,
    })
    batch.ids.strategyVersions.push(version)
    intent.strategyVersionId = version
    intent.request.qty = parent.qty
    fill.qty = key === 'cn' ? '40' : '0.004'
    const extra = structuredClone(fill)
    extra.id = fill.id + '-part2'
    extra.dedupeKey = extra.execId = 'part2'
    extra.qty = key === 'cn' ? '60' : '0.006'
    fill.time -= 20
    fill.fees[0].amount = key === 'cn' ? '2' : '0.1'
    extra.fees[0].amount = key === 'cn' ? '3' : '0.2'
    records.trades.unshift(extra)
    batch.ids.trades.push(extra.id)
    for (const order of records.orders) {
      if (order.parentId === parent.id && order !== first && order !== second) order.parentId = null
    }
  }
  const port = createMemoryPort()
  await port.commit(records)
  await port.commit(records)
  for (let replay = 0; replay < 2; replay++) {
    const ledger = createLedger({ open: () => Promise.resolve(port) })
    await ledger.ready
    try {
      const data = readTraceData(ledger)
      const nodes = buildOrderProgress(data.orders, data.trades, data.intents, data.specs)
      for (const { key, currency } of markets) {
        const account = key + '-sim',
          parent = key + '-parent',
          id = key + '-slice-1'
        const orders = data.orders.filter((o) => o.accountId === account && o.parentId === parent)
        const trades = data.trades.filter((t) => orders.some((o) => o.id === t.orderId))
        const [instance] = engineInstances(engineView(account, orders, trades), ledger)
        const costs = costFillsOf(instance, ledger)
        expect(costs.map((f) => f.method)).toEqual(['twap', 'twap', 'twap'])
        expect(costReport(costs).sections).toMatchObject([
          { currency, basis: 'mid', stats: { count: 3, orders: 2, cost: key === 'cn' ? '12' : '0.72' } },
        ])
        expect(nodes.get(parent)).toMatchObject({
          progress: 1,
          remainingQty: '0',
          children: [{ order: { id } }, { order: { id: key + '-slice-2' } }],
        })
        expect(traceOrder(id, data)?.fills.map((f) => f.execId)).toEqual(['exec-' + id, 'part2'])
        for (const cost of costs) {
          const trace = traceOrder(cost.ledgerOrderId!, data)!
          expect(trace.order.accountId).toBe(account)
          expect(trace.steps[0]).toMatchObject({ strategyVersionId: key + '-v2', parentPrice: true })
          expect(trace.fills.find((x) => x.execId === cost.tradeId)?.slippage.slippage).toMatchObject({
            bps: key === 'cn' ? '10' : '1',
          })
        }
      }
    } finally {
      ledger.close()
    }
  }
})
