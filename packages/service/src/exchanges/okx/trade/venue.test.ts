// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Order } from '@katanaview/ledger'
import type { Venue, VenueOrderIn, VenueUpdate } from '@katanaview/execution/venues'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { ConnectionEnv } from '../account/credentials.ts'
import type { OkxTradeRest } from './rest.ts'
import { createOkxVenue, type OkxTradeSession } from './venue.ts'

const instId = 'BTC-USDT-SWAP'
const ref = 'okx:BTC-USDT-SWAP'
const account = { id: 'a', external: { provider: 'okx', ref: 'okx:42:demo' } } as Account
const exit = {
  leg: 'stopLoss',
  protection: true,
  auto: { breakeven: { unit: 'ticks', after: '10', offset: '1' } },
} as const
const moved = { ...exit, breakevenDone: true }
const ack = { kind: 'ok', data: { algoId: '42', algoClOrdId: 'Ctp' } } as const
const timeout = { kind: 'unknown', message: 'ETIMEDOUT' } as const
const dispose: (() => void)[] = []
afterEach(() => {
  for (const close of dispose.splice(0)) close()
  vi.useRealTimers()
})

function setup({ specs = ['demo'], extra = [] }: { specs?: readonly ConnectionEnv[]; extra?: Order[] } = {}) {
  const common = {
    accountId: account.id,
    instrument: ref,
    exchangeOrderId: 'bracket:tp:oco',
    parentId: null,
    side: 'sell',
    qty: '0.1',
    state: 'working',
    filledQty: '0',
    avgPrice: null,
    reduceOnly: true,
  } as const
  const tp = {
    ...common,
    type: 'limit',
    id: 'tp',
    price: '65000',
    stopPrice: null,
    exit: { leg: 'takeProfit', protection: true },
  } as Order
  const sl = {
    ...common,
    type: 'stop',
    id: 'sl',
    price: null,
    stopPrice: '58000',
    triggerPxType: 'mark',
    exit,
  } as Order
  const submitAlgo = vi.fn<OkxTradeRest['submitAlgo']>().mockResolvedValue(ack)
  const amendAlgo = vi.fn<OkxTradeRest['amendAlgo']>().mockResolvedValue(ack)
  const algoOrder = vi.fn<OkxTradeRest['algoOrder']>()
  const amendOrder = vi.fn<OkxTradeRest['amend']>().mockResolvedValue({ kind: 'ok' } as never)
  const cancelAlgo = vi.fn<OkxTradeRest['cancelAlgo']>().mockResolvedValue(ack)
  const rest = { submitAlgo, amendAlgo, algoOrder, cancelAlgo, amend: amendOrder } as unknown as OkxTradeRest
  const venue = createOkxVenue({
    lookup: {
      clientId: (id) => `C${id}`,
      account: () => account,
      order: (id) => [tp, sl, ...extra].find((order) => order.id === id),
      liveOrders: () => [sl, tp, ...extra],
      ordersOf: () => [tp, sl],
      legsOf: () => [sl, tp],
      unverified: () => [],
      fills: () => [],
      net: () => '0.1',
    },
    session: () => ({ uid: '42', env: 'demo', permissions: ['trade'], rest }),
    metas: (env) =>
      specs.includes(env)
        ? new Map([[ref, { instId, ref, product: 'perp', base: 'BTC', quote: 'USDT', ctVal: 0.01, inverse: false }]])
        : null,
    watch: () => () => {},
  })
  dispose.push(venue.dispose)
  const updates: VenueUpdate[] = []
  venue.onUpdate((update) => updates.push(update))
  const amend = (
    id: string,
    patch: { automatic?: boolean; stopPrice?: string; price?: string; qty?: string; exit?: Order['exit'] },
  ) => venue.amend(id, patch as Parameters<Venue['amend']>[1])
  const auto = () => amend('sl', { automatic: true, stopPrice: '60001', exit: moved })
  return { venue, submitAlgo, amendAlgo, algoOrder, cancelAlgo, amendOrder, amend, auto, updates }
}

const found = (state: string, slTriggerPx?: string) => ({
  kind: 'ok' as const,
  data: { ...ack.data, instId, state, ...(slTriggerPx ? { slTriggerPx } : {}) },
})

it('只读到实盘的规格时，模拟盘账户拒绝下单，不拿实盘的顶（#3546）', () => {
  const order = { instrument: ref, side: 'buy', type: 'limit', qty: '0.1', price: '60000', tif: 'GTC' } as const
  expect(setup({ specs: ['live'] }).venue.validate!(order, account)).toMatchObject({ ok: false, code: 'venue' })
  expect(setup({ specs: ['demo'] }).venue.validate!(order, account)).toEqual({ ok: true })
})

describe('OKX 独立保护单', () => {
  it('永续净仓两腿只下一个算法单，止盈领头，数量换成张，撤止损也按止盈的号查撤', async () => {
    const t = setup()
    const order: VenueOrderIn = {
      id: 'tp',
      accountId: account.id,
      instrument: ref,
      side: 'sell',
      type: 'limit',
      qty: '0.1',
      price: '65000',
      stopPrice: null,
      parentId: null,
      link: 'oco',
      marginMode: 'isolated',
      reduceOnly: true,
      oco: {
        takeProfit: { id: 'tp', price: '65000' },
        stopLoss: { id: 'sl', stopPrice: '58000', triggerPxType: 'mark' },
      },
    }
    expect(t.venue.submit(order as Parameters<Venue['submit']>[0], account).ok).toBe(true)
    await Promise.resolve()
    expect(t.submitAlgo).toHaveBeenCalledTimes(1)
    expect(t.submitAlgo.mock.calls[0]![0]).toEqual({
      instId,
      algoClOrdId: 'Ctp',
      tag: expect.any(String),
      side: 'sell',
      tdMode: 'isolated',
      reduceOnly: true,
      ordType: 'oco',
      sz: '10',
      tpTriggerPx: '65000',
      tpOrdPx: '-1',
      tpTriggerPxType: 'last',
      slTriggerPx: '58000',
      slOrdPx: '-1',
      slTriggerPxType: 'mark',
    })
    await vi.waitFor(() => expect(t.updates[0]?.settled).toEqual(['tp', 'sl']))
    t.algoOrder.mockResolvedValue(found('canceled'))
    t.venue.cancel('sl')
    await vi.waitFor(() => expect(t.updates[1]?.cancelConfirmed).toEqual(['sl', 'tp']))
    expect(t.cancelAlgo).toHaveBeenCalledWith({ instId, algoClOrdId: 'Ctp' })
    expect(t.algoOrder).toHaveBeenCalledWith({ algoClOrdId: 'Ctp' })
  })

  it('改止盈并缩量：确认后同一回报改两腿数量，只改指定腿的价格', async () => {
    const t = setup()
    expect(t.amend('tp', { price: '66000', qty: '0.04' }).ok).toBe(true)
    expect(t.updates).toEqual([])
    await Promise.resolve()
    expect(t.amendAlgo).toHaveBeenCalledWith({
      instId,
      algoClOrdId: 'Ctp',
      newSz: '4',
      newTpTriggerPx: '66000',
      newTpOrdPx: '-1',
      newTpTriggerPxType: 'last',
    })
    expect(t.updates[0]?.orders).toMatchObject([
      { orderId: 'tp', qty: '0.04', price: '66000' },
      { orderId: 'sl', qty: '0.04' },
    ])
    expect(t.updates[0]?.orders[1]).not.toHaveProperty('price')
  })

  it('超时后只查询，缺实际价继续核实，期间同组手动改单不能插入', async () => {
    vi.useFakeTimers()
    const t = setup()
    t.amendAlgo.mockResolvedValue(timeout)
    t.algoOrder
      .mockResolvedValueOnce(timeout)
      .mockResolvedValueOnce(found('live'))
      .mockResolvedValue(found('live', '60001.00'))
    expect(t.auto().ok).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(t.updates).toEqual([])
    expect(t.amend('tp', { price: '66000' }).ok).toBe(false)
    await vi.advanceTimersByTimeAsync(3000)
    expect(t.amendAlgo).toHaveBeenCalledTimes(1)
    expect(t.amendAlgo).toHaveBeenCalledWith({
      instId,
      algoClOrdId: 'Ctp',
      newSlTriggerPx: '60001',
      newSlOrdPx: '-1',
      newSlTriggerPxType: 'mark',
    })
    expect(t.algoOrder.mock.calls).toEqual(Array(3).fill([{ algoClOrdId: 'Ctp' }]))
    expect(t.updates).toMatchObject([{ orders: [{ orderId: 'sl', stopPrice: '60001', exit: moved }], amended: ['sl'] }])
  })

  it.each([
    ['57900', false],
    ['57800', true],
    [undefined, null],
  ])('止损限价单只改限价，超时后查到限价 %s', async (slOrdPx, applied) => {
    vi.useFakeTimers()
    const order = {
      id: 'stop',
      accountId: account.id,
      instrument: ref,
      parentId: null,
      exchangeOrderId: null,
      side: 'sell',
      type: 'stop_limit',
      qty: '0.1',
      price: '57900',
      stopPrice: '58000',
      state: 'working',
      filledQty: '0',
      avgPrice: null,
      reduceOnly: true,
    } as Order
    const t = setup({ extra: [order] })
    t.amendAlgo.mockResolvedValue(timeout)
    const live = found('live', '58000')
    t.algoOrder.mockResolvedValue({ ...live, data: { ...live.data, ...(slOrdPx ? { slOrdPx } : {}) } })
    expect(t.amend('stop', { price: '57800' }).ok).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(t.amendAlgo.mock.calls[0]![0]).toMatchObject({ newSlOrdPx: '57800' })
    // 缺字段：还不知道结果，继续核实
    if (applied === null) return expect(t.updates).toEqual([])
    const change = t.updates[0]!.orders[0]!
    if (applied) expect(change).toMatchObject({ orderId: 'stop', price: '57800' })
    else expect(change).not.toHaveProperty('price')
  })

  it('随单止损改看标记价：成功回报带上触发类型', async () => {
    const entry = {
      id: 'entry',
      accountId: account.id,
      instrument: ref,
      parentId: null,
      side: 'buy',
      type: 'limit',
      qty: '0.1',
      price: '60000',
      stopPrice: null,
      state: 'working',
      filledQty: '0',
      avgPrice: null,
    } as Order
    const child = {
      ...entry,
      id: 'child',
      parentId: 'entry',
      exchangeOrderId: 'bracket:entry',
      side: 'sell',
      type: 'stop',
      price: null,
      stopPrice: '58000',
      triggerPxType: 'last',
      exit: { leg: 'stopLoss' },
    } as Order
    const t = setup({ extra: [entry, child] })
    const stopLoss = { id: 'child', stopPrice: '58000', triggerPxType: 'mark' } as const
    expect(
      t.venue.amendBracket!('entry', { stopLoss } as unknown as Parameters<NonNullable<Venue['amendBracket']>>[1]).ok,
    ).toBe(true)
    await vi.waitFor(() => expect(t.updates).toHaveLength(1))
    expect(t.updates[0]!.orders).toMatchObject([{ orderId: 'child', stopPrice: '58000', triggerPxType: 'mark' }])
  })

  it.each([true, false])('明确拒绝或核实到旧价不推进保本状态（明确拒绝 %s）', async (rejected) => {
    const t = setup()
    t.amendAlgo.mockResolvedValue(rejected ? { kind: 'rejected', code: '51000', message: 'invalid' } : timeout)
    t.algoOrder.mockResolvedValue(found('live', '58900'))
    t.auto()
    await vi.waitFor(() => expect(t.updates).toHaveLength(1))
    expect(t.updates[0]?.amended).toEqual(['sl'])
    if (rejected) {
      expect(t.updates[0]?.orders[0]?.exit).toEqual({ ...exit, fault: expect.stringContaining('51000') })
      expect(t.updates[0]?.orders[0]).not.toHaveProperty('stopPrice')
    } else expect(t.updates[0]?.orders[0]).toMatchObject({ stopPrice: '58900', exit })
    expect(t.algoOrder).toHaveBeenCalledTimes(rejected ? 0 : 1)
  })

  it('超时查到算法单已撤，两腿一起结束', async () => {
    const t = setup()
    t.amendAlgo.mockResolvedValue(timeout)
    t.algoOrder.mockResolvedValue(found('canceled'))
    t.auto()
    await vi.waitFor(() =>
      expect(t.updates).toMatchObject([
        {
          amended: ['sl'],
          orders: [
            { orderId: 'sl', state: 'canceled' },
            { orderId: 'tp', state: 'canceled' },
          ],
        },
      ]),
    )
  })
})

describe('模拟盘和实盘账户同时连着', () => {
  const source = (last: string) => {
    const listeners = new Set<(instId: string) => void>()
    const watched = new Set<string>()
    const on = (listener: (instId: string) => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    }
    return {
      watched,
      push: () => listeners.forEach((listener) => listener(instId)),
      mark: { watch: (id: string) => void watched.add(id), price: () => last, at: () => 1, onPrice: on },
      quotes: {
        watch: (id: string) => void watched.add(id),
        get: () => ({ last, bid: null, ask: null, time: 1 }),
        onPrice: on,
      },
    }
  }
  const demoAccount = account
  const liveAccount = { id: 'b', external: { provider: 'okx', ref: 'okx:42:live' } } as Account

  it('每个账户只用自己那个环境的价；没连着就没有价，连上以后补订', () => {
    const demo = source('94.28')
    const real = source('95.05')
    const connected = new Set(['demo'])
    let changed = () => {}
    const venue = createOkxVenue({
      lookup: { unverified: () => [], liveOrders: () => [] } as never,
      session: (identity) =>
        identity && connected.has(identity.env)
          ? ({ ...identity, permissions: ['trade'], rest: {} } as unknown as OkxTradeSession)
          : null,
      metas: () =>
        new Map([[ref, { instId, ref, product: 'perp', base: 'BTC', quote: 'USDT', ctVal: 0.01, inverse: false }]]),
      watch: (listener) => {
        changed = listener
        return () => {}
      },
      prices: { demo, live: real },
    })
    dispose.push(venue.dispose)
    const applied: [string | null, boolean, boolean][] = []
    venue.onPrice!((_, prices, applies) => applied.push([prices.last, applies!(demoAccount), applies!(liveAccount)]))
    venue.watch(demoAccount, ref)
    venue.watch(liveAccount, ref)
    expect([venue.lastPrice(demoAccount, ref), venue.lastPrice(liveAccount, ref)]).toEqual(['94.28', null])
    expect([demo.watched.size, real.watched.size]).toEqual([1, 0])

    connected.add('live')
    changed()
    expect(real.watched.size).toBe(1)
    expect([venue.lastPrice(demoAccount, ref), venue.lastPrice(liveAccount, ref)]).toEqual(['94.28', '95.05'])
    demo.push()
    expect(applied).toContainEqual(['94.28', true, false])
    applied.length = 0
    real.push()
    expect(applied).toContainEqual(['95.05', false, true])
    expect(applied.every(([last, onDemo]) => last === '95.05' && !onDemo)).toBe(true)
  })
})
