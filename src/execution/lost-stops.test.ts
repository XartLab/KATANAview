// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, RESTART_LOST } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { createStore } from '@tanstack/react-store'
import { lostStops, stuckStops, watchLostStops, watchStuckStops, watchUnsentStops } from './lost-stops'

const PERP = 'BTCUSDT-PERP.OKX'

async function setup(comment: string) {
  let id = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => 1000,
    newId: () => `l${++id}`,
  })
  await ledger.ready
  // 模拟账户和挂着的单只有网关的适配器能写
  const write = ledger.claimAdapter('replay')
  const run = (request: Parameters<typeof ledger.action>[0]) => {
    const result = write(request)
    if (!result.ok) throw new Error(JSON.stringify(result.message))
    return result
  }
  run({
    type: 'instrument.upsert',
    spec: { ref: PERP, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '1', qtyStep: '1' },
  })
  const account = run({ type: 'account.create', name: '练习', currency: 'USDT', source: 'paper' }).id!
  const trade = (side: 'buy' | 'sell', time: number) =>
    run({
      type: 'trade.add',
      account,
      trades: [{ instrument: PERP, side, qty: '1', price: '100', time }],
    } as Parameters<typeof ledger.action>[0])
  const stop = (state: 'canceled' | 'working', note: string, at: number) =>
    expect(
      write({
        type: 'order.add',
        account,
        orders: [
          {
            instrument: PERP,
            side: 'sell',
            type: 'stop',
            qty: '1',
            stopPrice: '90',
            state,
            createdAt: at,
            ...(state === 'canceled' ? { endedAt: at } : {}),
            comment: note,
          },
        ],
      }),
    ).toMatchObject({ ok: true })
  trade('buy', 100)
  stop('canceled', comment, 200)
  const told: string[] = []
  const add = (order: Record<string, unknown>) => {
    const result = write({
      type: 'order.add',
      account,
      orders: [{ instrument: PERP, side: 'sell', type: 'stop', qty: '1', stopPrice: '90', createdAt: 300, ...order }],
    } as Parameters<typeof ledger.action>[0])
    if (!result.ok) throw new Error(JSON.stringify(result.message))
    const id = result.ids![0]!
    const patch = (change: Record<string, unknown>) =>
      write({ type: 'order.update', updates: [{ id, patch: change }] } as Parameters<typeof ledger.action>[0])
    return { id, patch }
  }
  return {
    ledger,
    add,
    told,
    trade,
    stop,
    watch: () => watchLostStops(ledger, (lost) => told.push(lost.order.stopPrice!)),
  }
}

describe('重启丢掉的止损', () => {
  it('仓位还开着、没有别的止损时提醒一次', async () => {
    const { told, watch, trade } = await setup(`${RESTART_LOST}找不到这张单的下单意图`)
    watch()
    trade('buy', 300)
    expect(told).toEqual(['90'])
  })
  it('已经补上止损、仓位是后来重开的、用户自己撤的，都不提醒', async () => {
    const restored = await setup(`${RESTART_LOST}找不到`)
    restored.stop('working', '', 300)
    restored.watch()
    const reopened = await setup(`${RESTART_LOST}找不到`)
    reopened.trade('sell', 300)
    reopened.trade('buy', 400)
    reopened.watch()
    const byUser = await setup('已撤销')
    byUser.watch()
    expect([restored.told, reopened.told, byUser.told]).toEqual([[], [], []])
  })
  it('现货平仓没成、止损又挂不回：提醒；一般的止损单被拒不提醒', async () => {
    const lost = await setup('已撤销')
    lost.add({ state: 'rejected', endedAt: 310, comment: 'OKX 拒绝', freed: [{ id: 'o-old' }] })
    lost.watch()
    const plain = await setup('已撤销')
    plain.add({ state: 'rejected', endedAt: 310, comment: 'OKX 拒绝' })
    plain.watch()
    expect([lost.told, plain.told]).toEqual([['90'], []])
  })
  it('两张止损只挂回一张：剩下的仓位没人管，也提醒；挂回的够数就不提醒', async () => {
    const env = await setup('已撤销')
    env.add({ state: 'rejected', endedAt: 310, qty: '0.5', freed: [{ id: 'o-old' }] })
    env.add({ state: 'working', qty: '0.5', stopPrice: '85' })
    env.watch()
    expect(env.told).toEqual(['90'])
    const whole = await setup('已撤销')
    whole.add({ state: 'rejected', endedAt: 310, qty: '0.5', freed: [{ id: 'o-old' }] })
    whole.add({ state: 'working', qty: '1', stopPrice: '85' })
    whole.watch()
    expect(whole.told).toEqual([])
  })
  it('还没成交的买单带的止损不算数：它护不住已有的仓位', async () => {
    const env = await setup('已撤销')
    const bid = env.add({ side: 'buy', type: 'limit', price: '95', stopPrice: undefined, state: 'working' })
    env.add({ state: 'working', stopPrice: '85', parentId: bid.id })
    env.add({ state: 'rejected', endedAt: 310, freed: [{ id: 'o-old' }] })
    env.watch()
    expect(env.told).toEqual(['90'])
  })
  it('两笔里第一笔的一对挂回了、第二笔的止盈没挂回：提醒；一对二选一只算一份', async () => {
    const env = await setup('已撤销')
    env.trade('buy', 150)
    const pair = { state: 'working', exchangeOrderId: 'bracket:l9:oco' }
    env.add({ ...pair })
    env.add({ ...pair, type: 'limit', price: '110', stopPrice: undefined })
    const gone = { type: 'limit', price: '120', stopPrice: undefined, freed: [{ id: 'o-tp' }] }
    env.add({ state: 'rejected', endedAt: 310, ...gone })
    const causes: string[] = []
    watchLostStops(env.ledger, (lost) => causes.push(lost.cause))
    expect(causes).toEqual(['close'])
  })
  it('平仓没成、交易所没说清原来的止损还在不在：提醒，写着原因；之后自己补一张就不提醒', async () => {
    const env = await setup('已撤销')
    env.add({ state: 'working', createdAt: 250 })
    const closed = { type: 'market', stopPrice: undefined, state: 'rejected', createdAt: 300, endedAt: 310 }
    env.add(closed).patch({ lostStop: '不知道还在不在' })
    const told = () => lostStops(env.ledger).map((lost) => lost.why)
    expect(told()).toEqual(['不知道还在不在'])
    env.add({ state: 'working', createdAt: 400 })
    expect(told()).toEqual([])
  })
  it('仓位没了、止损撤不掉：提醒一次，换了原因也不重复', async () => {
    const env = await setup('已撤销')
    const { patch } = env.add({ state: 'working' })
    patch({ cancelFailed: '仓位还开着' })
    expect(stuckStops(env.ledger)).toEqual([])
    env.trade('sell', 400)
    const stuck: string[] = []
    watchStuckStops(env.ledger, (order) => stuck.push(order.cancelFailed!))
    expect(patch({ cancelFailed: '50001 Unavailable' })).toMatchObject({ ok: true })
    patch({ cancelFailed: '没有回话' })
    expect(stuck).toEqual(['仓位还开着'])
    env.trade('buy', 500)
    expect(stuckStops(env.ledger)).toEqual([])
  })
})

it('止损没发出去：报一次，重试期间不重复报，发出去就收掉那条提示', () => {
  const stop = { orderId: 'o1', instrument: 'BTCUSDT-PERP.OKX', leg: 'stopLoss' as const }
  const store = createStore({ unsentStops: [] as (typeof stop)[] })
  const seen: string[] = []
  const off = watchUnsentStops(
    { store } as never,
    ({ orderId }) => {
      seen.push(`show ${orderId}`)
      return `toast-${orderId}`
    },
    (toast) => seen.push(`close ${toast}`),
  )
  store.setState(() => ({ unsentStops: [stop] }))
  store.setState(() => ({ unsentStops: [{ ...stop }] }))
  expect(seen).toEqual(['show o1'])
  store.setState(() => ({ unsentStops: [] }))
  expect(seen).toEqual(['show o1', 'close toast-o1'])
  off()
})
