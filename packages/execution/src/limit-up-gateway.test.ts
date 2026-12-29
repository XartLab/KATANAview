// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type Account, type InstrumentInput, type Order } from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { describe, expect, it } from 'vite-plus/test'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort, createVenueSpy } from './test-port.ts'
import type { AshareContext, PaperFeed, PaperRules, RawPrint, Venue } from './types.ts'

// 打板草稿进网关（#2453）的不变式：没有人确认过的永不下单；不是本机 A 股模拟账户的永不下单。
// 真实通道用桩顶替（QMT、OKX 实盘、OKX 模拟），每一次发往场所的 submit 都记下来；撮合走真的模拟盘场所。

const STOCK = '600001.XSHG'
const COIN = 'C1USDT.X'
const SPECS: Record<string, InstrumentInput> = {
  [STOCK]: { ref: STOCK, kind: 'stock', base: 'A1', quote: 'CNY', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
  [COIN]: { ref: COIN, kind: 'spot', base: 'C1', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0' },
}
const NOW = Date.parse('2026-12-25T10:00:00+08:00')
const APPROVED = { draft: 'd1', version: 1, confirmedAt: NOW }

async function setup() {
  let counter = 0
  const clock = { now: NOW }
  const phase: { value: AshareContext['phase'] } = { value: 'continuous' }
  const listeners = new Set<(prints: RawPrint[]) => void>()
  const feed: PaperFeed = {
    now: () => clock.now,
    tape: (_, onPrints) => {
      listeners.add(onPrints)
      return () => void listeners.delete(onPrints)
    },
  }
  const rules: PaperRules = {
    market: (instrument) => (instrument === STOCK ? 'ashare' : 'crypto'),
    ashare: () => ({
      ok: true,
      context: {
        lot: { min: 100, step: 100 },
        tickSize: '0.01',
        phase: phase.value,
        settlement: 'T+1',
        limits: { up: '11', down: '9' },
        held: '0',
        reserved: '0',
        sellable: '0',
      },
    }),
    settled: () => null,
    sealed: (instrument, price) => (instrument !== STOCK ? null : price >= 11 ? 'up' : price <= 9 ? 'down' : null),
    limits: () => ({ up: 11, down: 9 }),
    auction: () => null,
  }
  const spy = createVenueSpy()
  const real: string[] = []
  const channel = (id: string, source: string, provider?: string) => (): Venue =>
    ({
      id,
      source,
      ...(provider ? { provider } : {}),
      check: () => ({ ok: true }),
      now: () => clock.now,
      configure: () => {},
      submit: () => {
        real.push(id)
        return { ok: true, pending: true }
      },
      amend: () => ({ ok: true }),
      cancel: () => ({ ok: true }),
      restore: () => ({ ok: true }),
      knows: () => false,
      lastTime: () => clock.now,
      watch: () => {},
      lastPrice: () => '10',
      dispose: () => {},
      onUpdate: () => () => {},
    }) as unknown as Venue
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => clock.now,
    newId: () => `l${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    paper: { feed, rules },
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++counter}`,
    wallNow: () => clock.now,
    riskPollMs: 0,
    decorateVenue: spy.decorate,
    venues: [
      channel('okx-live', 'live'),
      channel('okx-demo', 'sim'),
      channel('qmt-live', 'live', 'qmt'),
      channel('qmt-demo', 'sim', 'qmt'),
    ],
  })
  const open = (market: 'ashare' | 'crypto') => {
    const opened = gateway.openPaperAccount({ name: market, market, initialCash: '100000' })
    if (!opened.ok) throw new Error(why(opened))
    return opened.id!
  }
  const link = (provider: string, env: 'demo' | 'live') => {
    const ref = `${provider}:${env}`
    gateway.reports.snapshot({ provider, ref, env, name: ref, currency: 'CNY' } as never, {
      orders: [],
      fills: [],
      positions: [],
      balances: null,
      hedge: false,
      at: NOW,
    })
    return (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.external?.ref === ref)!.id
  }
  const print = (price: number) => {
    clock.now += 1000
    const raw: RawPrint = {
      id: `p${clock.now}`,
      time: clock.now,
      price,
      amount: 1e12,
      side: 'unknown',
      bid: price,
      ask: price,
    }
    for (const listener of listeners) listener([raw])
  }
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  return { gateway, ledger, spy, real, open, link, print, orders, phase }
}

const order = (account: string, patch: Record<string, unknown> = {}) =>
  ({ account, instrument: STOCK, side: 'buy', type: 'limit', qty: '100', price: '11', ...patch }) as never

describe('打板草稿进网关', () => {
  it('没有确认凭据、凭据残缺的，一律不下：场所一次都没收到，台账里没有委托', async () => {
    const env = await setup()
    const account = env.open('ashare')
    const bad = [
      undefined,
      null,
      true,
      {},
      { draft: 'd1' },
      { draft: '', version: 1, confirmedAt: NOW },
      { draft: 'd1', version: 0, confirmedAt: NOW },
      { draft: 'd1', version: 1.5, confirmedAt: NOW },
      { draft: 'd1', version: 1, confirmedAt: Number.NaN },
      { draft: 'd1', version: 1 },
    ]
    for (const approval of bad)
      expect(env.gateway.placeLimitUp(order(account), approval as never)).toMatchObject({
        ok: false,
        code: 'actor',
        rule: 'limitup.unconfirmed',
      })
    expect(env.spy.calls.submit).toEqual([])
    expect(env.real).toEqual([])
    expect(env.orders()).toEqual([])
  })

  it('确认过也只进本机 A 股模拟账户：QMT、OKX 的实盘与模拟、加密模拟盘、手工账户都不下，真实通道一次都没收到', async () => {
    const env = await setup()
    const manual = env.ledger.action(
      { type: 'account.create', name: '手工', source: 'manual', currency: 'CNY' } as never,
      'ui',
    ) as { ok: true; id?: string; ids?: string[] }
    const accounts = [
      env.link('qmt', 'live'),
      env.link('qmt', 'demo'),
      env.link('okx', 'live'),
      env.link('okx', 'demo'),
      env.open('crypto'),
      manual.id ?? manual.ids![0]!,
      'nobody',
    ]
    for (const account of accounts)
      for (const patch of [{}, { venue: 'paper' }, { venue: 'qmt-live' }])
        expect(env.gateway.placeLimitUp(order(account, patch), APPROVED)).toMatchObject({
          ok: false,
          code: 'account',
          rule: 'limitup.account',
        })
    expect(env.real).toEqual([])
    expect(env.spy.calls.submit).toEqual([])
    expect(env.orders()).toEqual([])
    // 桩是通的：同一个 QMT 账户走手动下单会到桩，证明上面的 0 次不是桩坏了
    expect(env.gateway.place(order(accounts[0]!), 'ui')).toMatchObject({ ok: true })
    expect(env.real).toEqual(['qmt-live'])
  })

  it('指名真实场所的，模拟账户也不下', async () => {
    const env = await setup()
    expect(env.gateway.placeLimitUp(order(env.open('ashare'), { venue: 'qmt-live' }), APPROVED).ok).toBe(false)
    expect([env.real, env.spy.calls.submit]).toEqual([[], []])
  })

  it('只收买入限价单：卖出、市价、次日开盘、只减仓都不下', async () => {
    const env = await setup()
    const account = env.open('ashare')
    for (const patch of [
      { side: 'sell' },
      { type: 'market', price: null },
      { type: 'market', price: null, tif: 'at_open' },
      { reduceOnly: true },
    ])
      expect(env.gateway.placeLimitUp(order(account, patch), APPROVED)).toMatchObject({ rule: 'limitup.order' })
    expect(env.spy.calls.submit).toEqual([])
  })

  it('交易锁、资金、账户限额、收单时段照样管', async () => {
    const env = await setup()
    const account = env.open('ashare')
    env.gateway.setLocked(true)
    expect(env.gateway.placeLimitUp(order(account), APPROVED)).toMatchObject({ ok: false, code: 'locked' })
    env.gateway.setLocked(false)
    expect(env.gateway.placeLimitUp(order(account, { qty: '10000' }), APPROVED)).toMatchObject({ code: 'margin' })
    expect(env.gateway.placeLimitUp(order(account, { price: '11.01' }), APPROVED)).toMatchObject({
      rule: 'ashare.limitUp',
    })
    env.phase.value = 'closed'
    expect(env.gateway.placeLimitUp(order(account), APPROVED)).toMatchObject({ rule: 'ashare.session' })
    env.phase.value = 'continuous'
    expect(
      env.gateway.risk.action({
        type: 'limit.set',
        limit: { kind: 'grossExposure', accountId: account, value: '1000', action: 'reduceOnly', lossThreshold: null },
        confirmed: true,
      } as never),
    ).toMatchObject({ ok: true })
    expect(env.gateway.placeLimitUp(order(account), APPROVED)).toMatchObject({ code: 'risk' })
    expect(env.spy.calls.submit).toEqual([])
  })

  it('封着不成交，开板才成交，按开板那一刻的价', async () => {
    const env = await setup()
    const account = env.open('ashare')
    const placed = env.gateway.placeLimitUp(order(account), APPROVED)
    expect(placed).toMatchObject({ ok: true })
    for (let i = 0; i < 5; i += 1) env.print(11)
    expect(env.orders()[0]).toMatchObject({ state: 'working', filledQty: '0' })
    env.print(10.9)
    expect(env.orders()[0]).toMatchObject({ state: 'filled', filledQty: '100', avgPrice: '10.9' })
  })
})
