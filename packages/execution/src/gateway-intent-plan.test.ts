// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, onTestFinished } from 'vite-plus/test'
import type { Intent, Order, Trade } from '@katanaview/ledger'
import { T0, why } from '@katanaview/ledger/testing'
import { createTestTrading } from './test-host.ts'
import { createFakeReplayPort, rawPrint } from './test-port.ts'
import type { OrderRequest } from './types.ts'

async function setup(kind: 'linear' | 'inverse' = 'linear') {
  const instrument = 'PERP@t'
  const fake = createFakeReplayPort()
  const { gateway, ledger, host, close } = await createTestTrading({
    replay: fake.port,
    now: () => T0 + 1000,
    specFor: (ref) => ({ ref, kind, base: 'P', quote: 'USDT', tickSize: '1', contractSize: '2', qtyStep: '1' }),
  })
  onTestFinished(close)
  fake.start(1, T0)
  const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument })
  if (!opened.ok) throw new Error(why(opened))
  const account = opened.id!
  const order: OrderRequest = { account, instrument, side: 'buy', type: 'limit', qty: '3', price: '100' }
  return {
    gateway,
    host,
    ledger,
    stopReplay: fake.stop,
    order,
    feed: (ms: number, price: number) => fake.feed(instrument, [rawPrint(T0 + ms, price, 3)]),
    intents: () => ledger.query({ kind: 'intents', account }) as Intent[],
    orders: () => ledger.query({ kind: 'orders', account }) as Order[],
    trades: () => ledger.query({ kind: 'trades', account }) as Trade[],
  }
}

describe('普通下单的事前计划（#2574）', () => {
  it('成交沿委托追到原计划，移止损只改保护腿，平仓后仍能重读', async () => {
    const { host, order, gateway, feed, intents, orders, trades } = await setup()
    const request = { ...order, comment: '回踩买入', stopLoss: '95', takeProfit: '110' }
    const plan = { reason: '回踩买入', entry: '100', stop: '95', target: '110', initialRisk: '30' }
    const result = await host.request('order.place', { request }, { role: 'ui', signal: new AbortController().signal })
    expect(result).toMatchObject({ ok: true })
    expect(intents()).toMatchObject([{ by: 'human', verdict: 'allowed', plan }])
    feed(10, 99)
    const entry = orders().find((o) => o.id === trades()[0]!.orderId)!
    expect(entry.intentId).toBe(intents()[0]!.id)
    const stop = orders().find((o) => o.parentId === entry.id && o.type === 'stop')!
    expect(gateway.amend(stop.id, { stopPrice: '97' }, 'ui')).toMatchObject({ ok: true })
    const moved = orders().find((o) => o.id === stop.id)!
    expect(moved.stopPrice).toBe('97')
    expect(moved.events).toContainEqual(expect.objectContaining({ kind: 'amended', note: 'stop 95 → 97' }))
    feed(20, 111)
    expect(trades().map((trade) => trade.side)).toEqual(['buy', 'sell'])
    expect(intents()).toMatchObject([{ id: entry.intentId, plan }])
  })

  it('市价用决定时的最新成交，缺行情的计划不拿后来的成交价补', async () => {
    const { gateway, order, feed, intents } = await setup()
    const market = { ...order, type: 'market' as const, price: null, stopLoss: '90' }
    expect(gateway.place(market, 'ui')).toMatchObject({ ok: true })
    feed(10, 100)
    expect(gateway.place(market, 'ui')).toMatchObject({ ok: true })
    feed(20, 101)
    expect(intents()).toMatchObject([
      { arrival: null, plan: { entry: null, stop: '90', initialRisk: null } },
      { arrival: { last: '100' }, plan: { entry: '100', stop: '90', initialRisk: '60' } },
    ])
  })

  it('无计划留空，单独写备注或目标就记录，条件单区分触发价和限价', async () => {
    const { gateway, order, intents } = await setup()
    expect(gateway.place(order, 'ui')).toMatchObject({ ok: true })
    expect(
      gateway.place({ ...order, type: 'stop', price: null, stopPrice: '105', comment: '突破' }, 'ui'),
    ).toMatchObject({ ok: true })
    expect(gateway.place({ ...order, type: 'stop_limit', stopPrice: '99', takeProfit: '110' }, 'ui')).toMatchObject({
      ok: true,
    })
    expect(intents().map((intent) => intent.plan)).toEqual(
      expect.arrayContaining([
        null,
        { reason: '突破', entry: '105', stop: null, target: null, initialRisk: null },
        { reason: '', entry: '100', stop: null, target: '110', initialRisk: null },
      ]),
    )
  })

  it('反向合约按基础币算风险，计入合约乘数', async () => {
    const { gateway, order, intents } = await setup('inverse')
    expect(gateway.place({ ...order, stopLoss: '80' }, 'ui')).toMatchObject({ ok: true })
    // (1/80 − 1/100) × 3 × 2
    expect(intents()[0]?.plan?.initialRisk).toBe('0.015')
  })

  it('止损等于入场价时拒单，零风险留空，不丢拒绝记录', async () => {
    const { gateway, order, intents } = await setup()
    expect(gateway.place({ ...order, stopLoss: '100' }, 'ui')).toMatchObject({ ok: false })
    expect(intents()).toMatchObject([{ verdict: 'rejected', plan: { entry: '100', stop: '100', initialRisk: null } }])
  })

  it('回放结束后首次下单被拒，按目录规格记录风险，不登记新品种或生成委托', async () => {
    const { host, ledger, order, stopReplay, intents, orders } = await setup()
    stopReplay()
    const request = { ...order, instrument: 'OTHER@t', stopLoss: '95' }
    const result = await host.request('order.place', { request }, { role: 'ui', signal: new AbortController().signal })
    expect(result).toMatchObject({ ok: false, code: 'ended' })
    expect(orders()).toHaveLength(0)
    const instruments = ledger.query({ kind: 'instruments' })
    expect(instruments).not.toContainEqual(expect.objectContaining({ ref: request.instrument }))
    expect(intents()).toMatchObject([{ verdict: 'rejected', plan: { entry: '100', stop: '95', initialRisk: '30' } }])
  })

  it('风控拒绝保留原计划和拒绝原因，不产生委托', async () => {
    const { gateway, order, orders, intents } = await setup()
    const limit = {
      accountId: order.account,
      kind: 'grossExposure' as const,
      value: '100',
      action: 'reduceOnly' as const,
      lossThreshold: null,
    }
    expect(gateway.risk.action({ type: 'limit.set', limit, confirmed: true })).toMatchObject({ ok: true })
    const result = gateway.place({ ...order, stopLoss: '95', takeProfit: '110', comment: '回踩' }, 'ui')
    expect(result).toMatchObject({ ok: false, code: 'risk' })
    expect(orders()).toHaveLength(0)
    expect(intents()).toMatchObject([
      {
        verdict: 'rejected',
        reason: expect.anything(),
        plan: { reason: '回踩', entry: '100', stop: '95', target: '110', initialRisk: '30' },
      },
    ])
  })

  it('人工批准保留助手身份和委托说明，计划理由只取请求原备注', async () => {
    const { gateway, order, intents, orders } = await setup()
    const accept = (request: OrderRequest, note: string) => {
      const pending = gateway.submitPending(request, note, 'script:t')
      if (!pending.ok) throw new Error(why(pending))
      const result = gateway.acceptPending(pending.id!)
      if (!result.ok) throw new Error(why(result))
      return orders().find((o) => o.id === result.id)!
    }
    const first = accept({ ...order, stopLoss: '95' }, '回踩')
    expect(first.comment).toBe('Agent 提交，人工确认：回踩')
    expect.soft(intents()).toMatchObject([
      {
        id: first.intentId,
        by: 'assistant_approved',
        verdict: 'approved',
        agent: 'script:t',
        approvedBy: 'ui',
        approvedAt: T0,
        plan: { reason: '', entry: '100', stop: '95', initialRisk: '30' },
      },
    ])
    const second = accept(order, '回踩')
    expect(intents().find((intent) => intent.id === second.intentId)?.plan).toBeNull()
    const third = accept({ ...order, comment: '原备注' }, '提案说明')
    expect(intents().find((intent) => intent.id === third.intentId)?.plan?.reason).toBe('原备注')
  })
})
