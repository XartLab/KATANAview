// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type {
  EngineOrderFeedItem,
  EngineOrderInstance,
  EngineOrderReply,
  EngineOrderSubmit,
} from '@katanaview/market/wire/engine-orders'
import { simAdapter } from '../dev/sim-source.ts'
import { createManualClock } from '../dev/manual-clock.ts'
import { createScope } from '../sources.ts'
import { createTrading, type Trading } from './ops.ts'
import { SIM1, T0 } from './test-support.ts'

// 引擎的下单意图进网关（#1490）：不经 WebSocket，直接对着交易模块的 engineOrders 口；回放账户在内存库里，真的网关、真的台账。

let trading: Trading | undefined
afterEach(() => {
  trading?.close()
  trading = undefined
})

const CALL = { role: 'ui' as const, signal: new AbortController().signal }

async function setup(from = T0 - 55_000) {
  const clock = createManualClock(T0)
  const scope = createScope([simAdapter()], clock, (s) =>
    createTrading({ scope: s, path: ':memory:', replayVenues: ['sim'], testing: true }),
  )
  trading = scope.trading!
  await trading.ready
  scope.replays.set({
    session: 1,
    rev: 1,
    step: 1000,
    speed: 1,
    playing: false,
    wall: T0 + 86_400_000,
    time: from,
  })
  const opened = (await trading.host.request(
    'account.replay.open',
    { cid: 'open', input: { name: 'SIM-A', currency: 'USDT', instrument: SIM1, initialCash: '100000' } },
    CALL,
  )) as { ok: boolean; id: string }
  expect(opened.ok).toBe(true)
  const accountId = opened.id
  const instance = (patch: Partial<EngineOrderInstance> = {}): EngineOrderInstance => ({
    id: 'trend-btc',
    account: 'SIM-A',
    state: 'running',
    limits: { maxPosition: '1', maxOrderNotional: '1000000' },
    ...patch,
  })
  const submit = (patch: Partial<EngineOrderSubmit> = {}): EngineOrderSubmit => ({
    v: 2,
    type: 'order.submit',
    instance_id: 'trend-btc',
    client_order_id: `c-${Math.random().toString(36).slice(2)}`,
    instrument: SIM1,
    side: 'buy',
    order_type: 'limit',
    price: '100',
    qty: '0.5',
    reduce_only: false,
    ...patch,
  })
  const reject = (reply: EngineOrderReply) => {
    expect(reply.type).toBe('order.reject')
    return reply as Extract<EngineOrderReply, { type: 'order.reject' }>
  }
  return { accountId, scope, orders: trading.engineOrders, instance, submit, reject }
}

describe('引擎下单进网关', () => {
  it('合规的单收下，回 ack 带委托号', async () => {
    const { orders, instance, submit } = await setup()
    const reply = orders.handle(submit(), instance())
    expect(reply, JSON.stringify(reply)).toMatchObject({ type: 'order.ack' })
  })

  it('市价单拿不到最新价时算不出名义价值：拒，不放行', async () => {
    const { orders, instance, submit, reject } = await setup()
    // 这个品种还没有人看，没有价
    const market = submit({ instrument: 'SIM2USDT-PERP.SIM', order_type: 'market', price: undefined })
    const reply = reject(orders.handle(market, instance()))
    expect(reply.check).toBe('max_order_notional')
  })

  it('页面已经播到后面、撮合还没跟上：引擎的单当场拒，跟上了才收', async () => {
    const { orders, scope, instance, submit, reject } = await setup(T0 - 3_600_000)
    scope.replays.seen(1, T0 - 30_000)
    expect(reject(orders.handle(submit(), instance())).check).toBe('venue')
    await expect.poll(() => scope.replays.matching.settled()).toBe(true)
    expect(orders.handle(submit(), instance())).toMatchObject({ type: 'order.ack' })
  })

  it('界面动回放账户的命令等撮合跟上才执行；锁交易不等', async () => {
    const { accountId, scope } = await setup()
    const { host } = trading!
    const { matching } = scope.replays
    let caughtUp = false
    matching.join(1, { caughtUp: () => caughtUp, failed: () => false })
    let done = false
    const placed = host.request(
      'order.place',
      {
        cid: 'buy',
        request: { account: accountId, instrument: SIM1, side: 'buy', type: 'limit', price: '1', qty: '1' },
      },
      CALL,
    )
    void placed.then(() => (done = true))
    expect(await host.request('lock.set', { cid: 'lock', locked: true }, CALL)).toMatchObject({ ok: true })
    expect(await host.request('lock.set', { cid: 'open', locked: false }, CALL)).toBeDefined()
    expect(done).toBe(false)
    caughtUp = true
    matching.poke()
    await placed
    expect(done).toBe(true)
  })

  it('服务不认得这个实例：拒，check 是 instance', async () => {
    const { orders, submit, reject } = await setup()
    expect(reject(orders.handle(submit(), null)).check).toBe('instance')
  })

  it('超过实例的最大仓位：拒，check 是 max_position，理由里有限额', async () => {
    const { orders, instance, submit, reject } = await setup()
    const reply = reject(orders.handle(submit({ qty: '2' }), instance()))
    expect(reply.check).toBe('max_position')
    expect(reply.reason).toContain('最大仓位')
  })

  it('超过单笔名义上限：拒，check 是 max_order_notional', async () => {
    const { orders, instance, submit, reject } = await setup()
    const reply = reject(orders.handle(submit(), instance({ limits: { maxPosition: '10', maxOrderNotional: '1' } })))
    expect(reply.check).toBe('max_order_notional')
  })

  it('风控暂停的实例只许减仓：开仓被拒，check 是 instance_state', async () => {
    const { orders, instance, submit, reject } = await setup()
    expect(reject(orders.handle(submit(), instance({ state: 'risk_paused' }))).check).toBe('instance_state')
  })

  it('引擎还没报账户：加仓被拒、写明为什么；撤单照放', async () => {
    const { orders, instance, submit, reject } = await setup()
    const blind = instance({ state: 'no_account' })
    const reply = reject(orders.handle(submit(), blind))
    expect(reply.check).toBe('instance_state')
    expect(reply.reason).toBe('引擎还没报账户，先不放行加仓')
    const resting = submit({ client_order_id: 'rest', price: '1' })
    expect(orders.handle(resting, instance()).type).toBe('order.ack')
    const cancel = { v: 2, type: 'order.cancel', instance_id: 'trend-btc', client_order_id: 'rest' } as const
    expect(orders.handle(cancel, blind).type).toBe('order.ack')
  })

  it('交易锁上时开仓被拒，check 是 lock', async () => {
    const { orders, instance, submit, reject } = await setup()
    await trading!.host.request('lock.set', { cid: 'lock', locked: true }, CALL)
    expect(reject(orders.handle(submit(), instance())).check).toBe('lock')
  })

  it('locked() 跟着交易锁（#1494，桥转发 instance.resume 之前问它）：锁上是 true，解锁是 false', async () => {
    const { orders } = await setup()
    expect(orders.locked()).toBe(false)
    await trading!.host.request('lock.set', { cid: 'lock', locked: true }, CALL)
    expect(orders.locked()).toBe(true)
    await trading!.host.request('lock.set', { cid: 'unlock', locked: false }, CALL)
    expect(orders.locked()).toBe(false)
  })

  it('同一个 client_order_id 重发回同一个委托号，不重复下单', async () => {
    const { orders, instance, submit } = await setup()
    const intent = submit()
    const first = orders.handle(intent, instance())
    const second = orders.handle(intent, instance())
    expect(second).toEqual(first)
  })

  it('账户没有场所（OKX 实盘）：拒，理由指向 #407；gated 也说不经网关', async () => {
    const { orders, instance, submit, reject } = await setup()
    const reply = reject(orders.handle(submit(), instance({ account: 'OKX-001' })))
    expect(reply.check).toBe('venue')
    expect(reply.reason).toContain('#407')
    expect(orders.gated('OKX-001')).toBe(false)
    expect(orders.gated('SIM-A')).toBe(true)
  })

  it('收下的引擎单有更新就推给订了的桥；人下的单不推（#1493）', async () => {
    const { orders, instance, submit, accountId } = await setup()
    const got: EngineOrderFeedItem[] = []
    orders.watch((items) => got.push(...items))
    const intent = submit()
    const reply = orders.handle(intent, instance())
    expect(reply).toMatchObject({ type: 'order.ack' })
    expect(got).toMatchObject([
      { type: 'order.update', client_order_id: intent.client_order_id, status: 'ACCEPTED', filled_qty: '0' },
    ])
    // 人下的单
    await trading!.host.request(
      'order.place',
      {
        cid: 'ui-1',
        request: { account: accountId, instrument: SIM1, side: 'buy', type: 'limit', qty: '0.5', price: '100' },
      },
      CALL,
    )
    expect(got).toHaveLength(1)
    // 补发
    expect(orders.backlog(0)).toEqual(got)
    expect(orders.backlog(got[0]!.ts)).toEqual([])
  })
})
