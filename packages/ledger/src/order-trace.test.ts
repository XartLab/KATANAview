// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { arrivalBook, orderNode, traceOrder, type TraceSource } from './order-trace.ts'
import type { Intent, InstrumentSpec, Order, Trade } from './types.ts'

const spec = { ref: 'X', kind: 'linear', contractSize: '1' } as InstrumentSpec
const meta = { rev: 1, deletedAt: null, batchId: 'b', origin: 'adapter:t' as const }
const order = (id: string, extra: Partial<Order> = {}): Order => ({
  ...meta,
  id,
  accountId: 'a',
  instrument: 'X',
  side: 'buy',
  type: 'market',
  tif: null,
  qty: '3',
  price: null,
  stopPrice: null,
  state: 'filled',
  filledQty: '3',
  avgPrice: '100',
  createdAt: 1000,
  endedAt: 1500,
  exchangeOrderId: null,
  comment: '',
  ...extra,
})
const trade = (id: string, orderId: string, qty: string, price: string, time: number): Trade =>
  ({
    ...meta,
    id,
    accountId: 'a',
    instrument: 'X',
    kind: 'fill',
    side: 'buy',
    qty,
    price,
    time,
    seq: time,
    execId: id,
    orderId,
    fees: [{ kind: 'commission', amount: '0.1', currency: 'USDT' }],
    liquidity: 'taker',
    positionSide: null,
    effectHint: null,
    note: '',
    playbookId: null,
    dedupeKey: id,
  }) as Trade
const intent = (extra: Partial<Intent> = {}): Intent =>
  ({
    ...meta,
    id: 'i1',
    accountId: 'a',
    instrument: 'X',
    time: 900,
    by: 'human',
    agent: null,
    approvedBy: null,
    approvedAt: null,
    strategyId: null,
    strategyVersionId: null,
    verdict: 'allowed',
    rulesHit: [],
    request: { side: 'buy', type: 'market', qty: '3', price: null, stopPrice: null, reduceOnly: false },
    arrival: { time: 900, bid: '99', ask: '101', last: null, source: 'book' },
    plan: null,
    ...extra,
  }) as Intent

describe('traceOrder', () => {
  it('意图、判定、场所回报、成交、入账、图上标记按顺序串成一条', () => {
    const source: TraceSource = {
      orders: [
        order('o1', {
          intentId: 'i1',
          by: 'human',
          events: [
            { time: 1000, kind: 'sent', note: '' },
            { time: 1100, kind: 'ack', note: 'x1' },
            { time: 1500, kind: 'filled', note: '' },
          ],
        }),
      ],
      trades: [trade('t1', 'o1', '1', '101', 1200), trade('t2', 'o1', '2', '102', 1500)],
      intents: new Map([['i1', intent()]]),
      specs: new Map([['X', spec]]),
    }
    const trace = traceOrder('o1', source)!
    expect(trace.steps.map((step) => step.stage + (step.stage === 'venue' ? `:${step.event}` : ''))).toEqual([
      'intent',
      'gate',
      'venue:sent',
      'venue:ack',
      'fill',
      'fill',
      'venue:filled',
      'ledger',
      'chart',
    ])
    const ledger = trace.steps.find((step) => step.stage === 'ledger')!
    expect(ledger).toMatchObject({ count: 2, qty: '3', fees: [{ amount: '0.2' }] })
    // 买 1 @101，中间价 100：(101-100)/100 = 100 bps，对我们不利为正
    expect(trace.fills[0].slippage.slippage).toMatchObject({ computable: true, bps: '100' })
  })

  it('没有意图的旧单读成不可知，不默认算人；滑点算不出', () => {
    const source: TraceSource = {
      orders: [order('o1')],
      trades: [trade('t1', 'o1', '3', '100', 1200)],
      intents: new Map(),
      specs: new Map(),
    }
    const trace = traceOrder('o1', source)!
    expect(trace.steps[0]).toMatchObject({ stage: 'intent', by: 'unknown' })
    expect(trace.fills[0].slippage.slippage).toEqual({ computable: false, reason: 'no_arrival' })
    expect(trace.hasEvents).toBe(false)
  })

  it('子单看得到自己的回报和母单决定，不能把母单的放行记录复制到子单', () => {
    const decision = intent({ by: 'strategy', strategyId: 'alpha', strategyVersionId: 'v10' })
    const parent = order('p', {
      intentId: decision.id,
      slice: { method: { kind: 'twap', szLimit: '1', timeInterval: '5', pxLimit: '101' } },
    })
    const child = order('c', { parentId: 'p' })
    const first = trade('first', 'c', '1', '101', 1100)
    const other = trade('second', 'c', '2', '100', 1101)
    const source: TraceSource = {
      orders: [parent, child],
      intents: new Map([[decision.id, decision]]),
      specs: new Map([['X', spec]]),
      trades: [other, { ...first, id: 'foreign', accountId: 'b' }, first],
    }
    const trace = traceOrder(child.id, source)!
    expect(trace.method).toBe('twap')
    expect(trace.steps[0]).toMatchObject({
      stage: 'intent',
      inherited: true,
      parentPrice: true,
      strategyId: 'alpha',
      strategyVersionId: 'v10',
      arrival: decision.arrival,
    })
    expect(trace.steps[1]).toMatchObject({ stage: 'gate', verdict: 'unknown', time: null })
    expect(trace.fills.map((x) => [x.execId, x.slippage.basis])).toEqual([
      ['first', 'mid'],
      ['second', 'mid'],
    ])
    for (const broken of [
      { accountId: 'b' },
      { side: 'sell' as const },
      { instrument: 'Y' },
      { deletedAt: 2 },
      { parentId: 'c' },
    ]) {
      const bad = traceOrder(child.id, { ...source, orders: [{ ...parent, ...broken }, child] })!
      expect(bad.method).toBeUndefined()
      expect(bad.steps[0]).toMatchObject({ strategyId: null, arrival: null })
      expect(bad.fills[0].slippage.basis).toBeNull()
    }
    expect(orderNode(parent, { ...source, orders: [parent, { ...child, accountId: 'b' }] }).children).toHaveLength(0)
    expect(traceOrder(child.id, { ...source, orders: [parent, child, { ...child, accountId: 'b' }] })).toBeNull()
    const changed = traceOrder(child.id, {
      ...source,
      intents: new Map([[decision.id, { ...decision, accountId: 'b' }]]),
    })!
    expect(changed.steps[0]).toMatchObject({ strategyVersionId: null, arrival: null })
    const noVersion = traceOrder(child.id, {
      ...source,
      intents: new Map([[decision.id, { ...decision, strategyVersionId: null }]]),
    })!
    expect(noVersion.steps[0]).toMatchObject({ strategyId: 'alpha', strategyVersionId: null })
  })

  it('只有最新价的到达价按最新价算，并标明基准', () => {
    const source: TraceSource = {
      orders: [order('o1', { intentId: 'i1' })],
      trades: [trade('t1', 'o1', '3', '101', 1200)],
      intents: new Map([['i1', intent({ arrival: { time: 900, bid: null, ask: null, last: '100', source: 'last' } })]]),
      specs: new Map(),
    }
    expect(traceOrder('o1', source)!.fills[0].slippage).toMatchObject({ basis: 'last' })
  })
})

describe('orderNode', () => {
  it('TWAP 父单：进度是同向子单的合计，子单的滑点对父单的到达价', () => {
    const parent = order('p', { qty: '6', filledQty: '0', avgPrice: null, state: 'working', intentId: 'i1' })
    const kids = ['c1', 'c2', 'c3'].map((id, index) =>
      order(id, { parentId: 'p', qty: '2', filledQty: '2', avgPrice: String(100 + index), createdAt: 1000 + index }),
    )
    const source: TraceSource = {
      orders: [parent, ...kids],
      trades: kids.map((kid, index) => trade(`t${index}`, kid.id, '2', String(100 + index), 1100 + index)),
      intents: new Map([['i1', intent()]]),
      specs: new Map(),
    }
    const node = orderNode(parent, source)
    expect(node.children.map((child) => child.order.id)).toEqual(['c1', 'c2', 'c3'])
    expect(node.filledQty).toBe('6')
    expect(node.progress).toBe(1)
    expect(node.avgPrice).toBe('101')
    // 均价 101，中间价 100：100 bps
    expect(node.slippage.slippage).toMatchObject({ computable: true, bps: '100' })
    expect(node.children[0].slippage.slippage).toMatchObject({ computable: true, bps: '0' })
  })

  it('括号单：反向的出场单不算入场单的进度', () => {
    const entry = order('e', { filledQty: '3' })
    const exit = order('x', { parentId: 'e', side: 'sell', type: 'limit', filledQty: '3', avgPrice: '110' })
    const source: TraceSource = {
      orders: [entry, exit],
      trades: [trade('t1', 'e', '3', '100', 1200)],
      intents: new Map(),
      specs: new Map(),
    }
    expect(orderNode(entry, source).filledQty).toBe('3')
    expect(orderNode(entry, source).avgPrice).toBe('100')
  })

  it('到达价的基准：有买一卖一是中间价，其次最新成交价，再次标记价；旧的只有 last 也照读', () => {
    expect(arrivalBook({ time: 1, bid: '99', ask: '101', last: '100.5', source: 'mid' })?.basis).toBe('mid')
    expect(arrivalBook({ time: 1, bid: null, ask: null, last: '100.5', source: 'last' })?.basis).toBe('last')
    expect(arrivalBook({ time: 1, bid: null, ask: null, last: null, mark: '100.2', source: 'mark' })).toEqual({
      bid: '100.2',
      ask: '100.2',
      basis: 'mark',
    })
    expect(arrivalBook({ time: 1, bid: null, ask: null, last: null, source: 'mark' })).toBeNull()
  })
})
