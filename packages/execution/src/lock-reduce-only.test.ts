// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type InstrumentInput,
  type Order,
  type Trade,
  createLedger,
  createMemoryPort,
  type Ledger,
} from '@katanaview/ledger'
import { T0, why, messageContaining } from '@katanaview/ledger/testing'
import { createGateway, PENDING_ORDER_TTL_MS, TRADE_LOCK_KEY } from './gateway.ts'
import { createFakeReplayPort, createVenueSpy, rawPrint } from './test-port.ts'
import type { GatewayResult, OrderRequest } from './types.ts'
import { RISK_KEY } from './risk/store.ts'

// 交易锁按风险变化放行（决策记录 0029 第 4 节）在 Gateway 里的行为：锁着时第 4 节整张表各一行一条断言。
// 回放用测试自己放的逐笔成交，最小价位 1；手算的结果写在用例注释里。

const PERP = 'PERP@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
const START = T0 + 1000
const t = (ms: number) => START + ms

type Env = Awaited<ReturnType<typeof setup>>

async function setup(options: { throwOn?: () => boolean; wallNow?: () => number } = {}) {
  let counter = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => `l${Math.random().toString(16).slice(2, 10)}${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const storage = {
    getItem: (key: string) => {
      if (options.throwOn?.()) throw new Error('读不出来')
      return memory.get(key) ?? null
    },
    setItem: (key: string, value: string) => void memory.set(key, value),
  }
  const fake = createFakeReplayPort()
  const spy = createVenueSpy()
  const events: string[] = []
  let ids = 0
  const gateway = createGateway({
    ledger,
    storage,
    replay: fake.port,
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++ids}x${Math.random().toString(16).slice(2, 10)}`,
    riskPollMs: 0,
    decorateVenue: spy.decorate,
    wallNow: options.wallNow,
    inflight: {
      before: (orders) => void events.push(`before:${orders.length}:${spy.calls.submit.length}`),
      after: (orders) => void events.push(`after:${orders.length}:${spy.calls.submit.length}`),
    },
  })
  fake.start(1, START)
  const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP, initialCash: '100000' })
  if (!opened.ok) throw new Error(why(opened))
  return { ledger, gateway, fake, memory, storage, spy, events, account: opened.id! }
}

const orders = (ledger: Ledger) => ledger.query({ kind: 'orders' }) as Order[]
const trades = (ledger: Ledger) => ledger.query({ kind: 'trades' }) as Trade[]
const req = (account: string, side: 'buy' | 'sell', qty: string, extra: Partial<OrderRequest> = {}): OrderRequest => ({
  account,
  instrument: PERP,
  side,
  type: 'market',
  qty,
  ...extra,
})
const limit = (account: string, side: 'buy' | 'sell', qty: string, price: string, extra: Partial<OrderRequest> = {}) =>
  req(account, side, qty, { type: 'limit', price, ...extra })

/** 多头 2 手，均价 100，最新价 100。 */
async function withLong(): Promise<Env> {
  const env = await setup()
  env.fake.feed(PERP, [rawPrint(t(1), 100, 100)])
  expect(env.gateway.place(req(env.account, 'buy', '2'), 'ui')).toMatchObject({ ok: true })
  env.fake.feed(PERP, [rawPrint(t(2), 100, 100)])
  expect(env.gateway.positions(env.account)).toMatchObject([{ qty: '2', avgPrice: '100' }])
  return env
}

const locked = { ok: false, code: 'locked' }
/** 成功结果里的委托号。 */
const idOf = (result: GatewayResult): string => {
  if (!result.ok || !result.id) throw new Error(`没有委托号：${JSON.stringify(result)}`)
  return result.id
}

describe('锁着时：开仓、加仓、反手拒，平仓、减仓放行', () => {
  it('空仓开仓、已有多仓上加仓：拒，场所收到 0 次 submit，台账不多一张委托', async () => {
    const env = await setup()
    env.fake.feed(PERP, [rawPrint(t(1), 100, 100)])
    env.gateway.setLocked(true)
    expect(env.gateway.place(req(env.account, 'buy', '1'), 'ui')).toMatchObject(locked)
    expect(env.gateway.place(limit(env.account, 'sell', '1', '120'), 'ui')).toMatchObject(locked)
    expect(env.spy.calls.submit).toHaveLength(0)
    expect(orders(env.ledger)).toHaveLength(0)
  })

  it('挂着只减仓的止损时，只减仓的市价平仓照样放行；没勾只减仓的仍按额度算', async () => {
    const env = await withLong()
    const stop = { type: 'stop', stopPrice: '95', reduceOnly: true } as const
    expect(env.gateway.place(req(env.account, 'sell', '2', stop), 'ui')).toMatchObject({ ok: true })
    env.gateway.setLocked(true)
    expect(env.gateway.place(req(env.account, 'sell', '2'), 'ui')).toMatchObject(locked)
    expect(env.gateway.place(req(env.account, 'sell', '3', { reduceOnly: true }), 'ui')).toMatchObject({ ok: false })
    expect(env.gateway.place(req(env.account, 'sell', '2', { reduceOnly: true }), 'ui')).toMatchObject({ ok: true })
  })

  it('减仓单（方向相反且不超过仓位）放行；超过仓位（既减又反向）整张拒；已挂的减仓单占掉额度', async () => {
    const env = await withLong()
    env.gateway.setLocked(true)
    expect(env.gateway.place(limit(env.account, 'sell', '1', '120'), 'ui')).toMatchObject({ ok: true })
    // 持仓 2，已挂 1 手减仓：再卖 2 超过「2 − 1」
    expect(env.gateway.place(limit(env.account, 'sell', '2', '125'), 'ui')).toMatchObject(locked)
    expect(env.gateway.place(limit(env.account, 'sell', '1', '125'), 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.place(req(env.account, 'sell', '3'), 'ui')).toMatchObject(locked)
    expect(env.gateway.place(limit(env.account, 'buy', '1', '90'), 'ui')).toMatchObject(locked)
  })

  it('减仓单带括号单（止盈止损）也拒：出场腿成交后会反向开仓', async () => {
    const env = await withLong()
    env.gateway.setLocked(true)
    expect(
      env.gateway.place(limit(env.account, 'sell', '1', '120', { takeProfit: '90', stopLoss: '130' }), 'ui'),
    ).toMatchObject(locked)
  })

  it('平仓、全平放行；反手拒', async () => {
    const env = await withLong()
    env.gateway.setLocked(true)
    expect(env.gateway.reverse(env.account, PERP, 'ui')).toMatchObject(locked)
    expect(env.gateway.flatten([{ accountId: env.account, instrument: PERP }], 'ui')).toMatchObject({ ok: true })
    env.fake.feed(PERP, [rawPrint(t(3), 100, 100)])
    expect(env.gateway.positions(env.account)).toMatchObject([{ qty: '0' }])
    expect(trades(env.ledger)).toHaveLength(2)
  })

  it('平仓放行：止损留到仓位真的平掉才撤', async () => {
    const env = await withLong()
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '90' }, 'ui')).toMatchObject({ ok: true })
    env.gateway.setLocked(true)
    expect(env.gateway.close(env.account, PERP, 'ui')).toMatchObject({ ok: true })
    const live = () => orders(env.ledger).filter((o) => o.state === 'working' || o.state === 'partial')
    expect(live().map((o) => o.type)).toEqual(['stop', 'market'])
    env.fake.feed(PERP, [rawPrint(t(3), 100, 100)])
    expect(env.gateway.positions(env.account)).toMatchObject([{ qty: '0' }])
    expect(live()).toEqual([])
  })
})

describe('留着的保护单（#1991）', () => {
  const stop = (env: Env, stopPrice: string, extra: Partial<OrderRequest> = {}) =>
    idOf(env.gateway.place(req(env.account, 'sell', '2', { type: 'stop', stopPrice, ...extra }), 'ui'))
  const net = (env: Env) => trades(env.ledger).reduce((sum, row) => sum + (row.side === 'buy' ? 1 : -1) * +row.qty, 0)

  it('回放：持仓止盈止损之外另挂一张止损，跳空同时穿过两张：仓位归零，不反向；清单说的只减仓是真的', async () => {
    const env = await withLong()
    expect(env.gateway.setProtection(env.account, PERP, { takeProfit: '110', stopLoss: '95' }, 'ui').ok).toBe(true)
    stop(env, '90')
    const live = orders(env.ledger).filter((order) => order.state === 'working')
    expect(live.map((order) => env.gateway.protection(order.id))).toEqual(live.map(() => ({ reduceOnly: true })))
    env.fake.feed(PERP, [rawPrint(t(3), 89, 100)])
    expect(net(env)).toBe(0)
  })

  it('平仓单没有意图，只减仓记在单上：还没成交时急停、锁着全撤都不撤它；反手会反向开，撤掉', async () => {
    const env = await withLong()
    const closing = idOf(env.gateway.close(env.account, PERP, 'ui'))
    expect(env.gateway.protection(closing)).toEqual({ reduceOnly: true })
    env.gateway.setLocked(true)
    env.gateway.cancelAll(env.account, undefined, 'ui')
    env.fake.feed(PERP, [rawPrint(t(3), 100, 100)])
    expect(net(env)).toBe(0)
    const other = await withLong()
    expect(other.gateway.protection(idOf(other.gateway.reverse(other.account, PERP, 'ui')))).toBeNull()
  })

  it('止损限价触发了却没成交：不挤掉更低的市价止损，跌下去照样平掉', async () => {
    const env = await withLong()
    stop(env, '95', { type: 'stop_limit', price: '94' })
    const backup = stop(env, '90')
    env.fake.feed(PERP, [rawPrint(t(3), 92, 100)])
    expect(orders(env.ledger).find((order) => order.id === backup)?.state).toBe('working')
    env.fake.feed(PERP, [rawPrint(t(4), 80, 100)])
    env.fake.feed(PERP, [rawPrint(t(5), 97, 100)])
    expect(net(env)).toBe(0)
  })

  it('回放：随单止损的仓位被手动平掉以后，留着的止损触发了也不会反向开仓', async () => {
    const env = await setup()
    env.fake.feed(PERP, [rawPrint(t(1), 100, 100)])
    env.gateway.place(req(env.account, 'buy', '2', { stopLoss: '95' }), 'ui')
    env.fake.feed(PERP, [rawPrint(t(2), 100, 100)])
    env.gateway.place(req(env.account, 'sell', '2'), 'ui')
    env.fake.feed(PERP, [rawPrint(t(3), 100, 100)])
    expect(net(env)).toBe(0)
    env.fake.feed(PERP, [rawPrint(t(4), 94, 100)])
    expect(net(env)).toBe(0)
  })

  it('本机撮合没有迟到的回报：空仓时的条件单、加仓的条件单都是开仓，锁着时全撤会撤掉', async () => {
    const flat = await setup()
    flat.fake.feed(PERP, [rawPrint(t(1), 100, 100)])
    const breakout = stop(flat, '90')
    expect(flat.gateway.protection(breakout)).toBeNull()
    flat.gateway.setLocked(true)
    expect(flat.gateway.cancelAll(flat.account, undefined, 'ui')).toMatchObject({ counts: { canceled: 1, kept: 0 } })
    const env = await withLong()
    expect(env.gateway.protection(stop(env, '110', { side: 'buy' }))).toBeNull()
  })
})

describe('锁着时：撤单、改单', () => {
  it('撤入场单、撤止盈放行；撤止损拒', async () => {
    const env = await withLong()
    const entry = env.gateway.place(limit(env.account, 'buy', '1', '90'), 'ui')
    expect(entry).toMatchObject({ ok: true })
    expect(env.gateway.setProtection(env.account, PERP, { takeProfit: '120', stopLoss: '90' }, 'ui')).toMatchObject({
      ok: true,
    })
    const live = orders(env.ledger).filter((o) => o.state === 'working')
    const tp = live.find((o) => o.type === 'limit' && o.comment.includes('止盈'))!
    const sl = live.find((o) => o.type === 'stop')!
    env.gateway.setLocked(true)
    expect(env.gateway.cancel(sl.id, 'ui')).toMatchObject(locked)
    expect(env.gateway.cancel(tp.id, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.cancel(idOf(entry), 'ui')).toMatchObject({ ok: true })
    // 撤一批：止损留下，别的撤掉，说明哪几张没撤
    expect(env.gateway.cancelAll(env.account, undefined, 'ui')).toMatchObject({
      ok: true,
      message: messageContaining('1 张保护单因交易锁定没撤'),
    })
  })

  it('改单：加量的入场单拒，缩量、只改价放行；减仓单加量到超过仓位拒', async () => {
    const env = await withLong()
    const entry = idOf(env.gateway.place(limit(env.account, 'buy', '2', '90'), 'ui'))
    const reducer = idOf(env.gateway.place(limit(env.account, 'sell', '1', '120'), 'ui'))
    env.gateway.setLocked(true)
    expect(env.gateway.amend(entry, { qty: '3' }, 'ui')).toMatchObject(locked)
    expect(env.gateway.amend(entry, { qty: '1' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.amend(entry, { price: '85' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.amend(reducer, { qty: '2' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.amend(reducer, { qty: '3' }, 'ui')).toMatchObject(locked)
  })

  it('改单：把止损挪远拒（卖出止损往下），挪近放行', async () => {
    const env = await withLong()
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '90' }, 'ui')).toMatchObject({ ok: true })
    const sl = orders(env.ledger).find((o) => o.type === 'stop')!
    env.gateway.setLocked(true)
    expect(env.gateway.amend(sl.id, { stopPrice: '80' }, 'ui')).toMatchObject(locked)
    expect(env.gateway.amend(sl.id, { stopPrice: '95' }, 'ui')).toMatchObject({ ok: true })
  })
})

describe('锁着时：保护单、杠杆', () => {
  it('新设止损、收紧放行；移除、放松止损拒；止盈随便改', async () => {
    const env = await withLong()
    env.gateway.setLocked(true)
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '90' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '95' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '85' }, 'ui')).toMatchObject(locked)
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: null }, 'ui')).toMatchObject(locked)
    expect(env.gateway.setProtection(env.account, PERP, { takeProfit: '130' }, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.setProtection(env.account, PERP, { takeProfit: null }, 'ui')).toMatchObject({ ok: true })
  })

  it('提高杠杆、改保证金模式拒；降低杠杆放行', async () => {
    const env = await setup()
    expect(env.gateway.margin.setting(env.account, PERP)).toMatchObject({ mode: 'cross', leverage: 20 })
    expect(env.gateway.setLeverage(env.account, PERP, 10, 'ui')).toMatchObject({ ok: true })
    env.gateway.setLocked(true)
    expect(env.gateway.setLeverage(env.account, PERP, 15, 'ui')).toMatchObject(locked)
    expect(env.gateway.setMarginMode(env.account, PERP, 'isolated', 'ui')).toMatchObject(locked)
    expect(env.gateway.setLeverage(env.account, PERP, 5, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.margin.setting(env.account, PERP)).toMatchObject({ mode: 'cross', leverage: 5 })
  })
})

describe('预检与待确认订单', () => {
  it('check：锁着时增加敞口的单回 locked，减仓的单通过；不写任何东西', async () => {
    const env = await withLong()
    env.gateway.setLocked(true)
    const before = orders(env.ledger).length
    expect(env.gateway.check(req(env.account, 'buy', '1'))).toMatchObject(locked)
    expect(env.gateway.check(req(env.account, 'sell', '1'))).toMatchObject({ ok: true })
    expect(orders(env.ledger)).toHaveLength(before)
  })

  it('submitPending：锁着时增加敞口的单拒绝入队，减仓单入队；接受时重新分类，锁着的开仓单留在队列里', async () => {
    const env = await withLong()
    const open = env.gateway.submitPending(limit(env.account, 'buy', '1', '90'), '理由', 'agent:t')
    expect(open).toMatchObject({ ok: true })
    env.gateway.setLocked(true)
    expect(env.gateway.submitPending(limit(env.account, 'buy', '1', '80'), '', 'agent:t')).toMatchObject(locked)
    const reduce = env.gateway.submitPending(limit(env.account, 'sell', '1', '120'), '', 'agent:t')
    expect(reduce).toMatchObject({ ok: true })
    expect(env.gateway.acceptPending(idOf(open))).toMatchObject(locked)
    expect(env.gateway.store.state.pending.find((p) => p.id === idOf(open))).toMatchObject({ state: 'pending' })
    expect(env.gateway.acceptPending(idOf(reduce))).toMatchObject({ ok: true })
    expect(env.spy.calls.submit.map((o) => o.side)).toEqual(['buy', 'sell'])
  })

  it('待确认订单入队 1 小时没处理就作废：不能再接受，标 expired', async () => {
    let now = 1_000_000
    const env = await setup({ wallNow: () => now })
    const queued = env.gateway.submitPending(limit(env.account, 'buy', '1', '90'), '', 'agent:t')
    now += PENDING_ORDER_TTL_MS - 1
    env.gateway.tick()
    expect(env.gateway.store.state.pending[0]).toMatchObject({ state: 'pending' })
    now += 1
    expect(env.gateway.acceptPending(idOf(queued))).toMatchObject({ ok: false, code: 'unknown' })
    expect(env.gateway.store.state.pending[0]).toMatchObject({ state: 'expired' })
    expect(env.spy.calls.submit).toHaveLength(0)
  })
})

describe('读不出来不静默放行', () => {
  it('锁的存储读不出来：按锁着处理，增加敞口的拒，减仓放行', async () => {
    let broken = false
    const env = await setup({ throwOn: () => broken })
    env.fake.feed(PERP, [rawPrint(t(1), 100, 100)])
    expect(env.gateway.place(req(env.account, 'buy', '2'), 'ui')).toMatchObject({ ok: true })
    env.fake.feed(PERP, [rawPrint(t(2), 100, 100)])
    broken = true
    expect(env.gateway.place(req(env.account, 'buy', '1'), 'ui')).toMatchObject(locked)
    expect(env.gateway.place(req(env.account, 'sell', '1'), 'ui')).toMatchObject({ ok: true })
    expect(why({ message: env.gateway.unreadable() ?? undefined })).toContain('读不出来')
  })

  it('锁的存储里是乱码：同样按锁着处理', async () => {
    const env = await setup()
    env.memory.set(TRADE_LOCK_KEY, 'maybe')
    expect(env.gateway.place(req(env.account, 'buy', '1'), 'ui')).toMatchObject(locked)
    expect(env.gateway.isLocked()).toBe(true)
  })

  it('风控存储是乱码：增加敞口的拒，减仓放行；写限额也被拒', async () => {
    const env = await withLong()
    env.memory.set(RISK_KEY, '{坏了')
    expect(env.gateway.place(limit(env.account, 'buy', '1', '90'), 'ui')).toMatchObject(locked)
    expect(env.gateway.place(limit(env.account, 'sell', '1', '120'), 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.risk.status()).toBe('unreadable')
    expect(why({ message: env.gateway.unreadable() ?? undefined })).toContain('风险限额')
  })
})

describe('订单先落盘再发出', () => {
  it('每次发给场所之前调 before，回话之后调 after；场所拒绝也调 after', async () => {
    const env = await setup()
    env.fake.feed(PERP, [rawPrint(t(1), 100, 100)])
    env.gateway.place(limit(env.account, 'buy', '1', '90', { takeProfit: '110', stopLoss: '80' }), 'ui')
    // 三张（入场 + 止盈 + 止损）：before 时场所还没收到，after 时收到了三次
    expect(env.events).toEqual(['before:3:0', 'after:3:3'])
    expect(env.spy.calls.submit).toHaveLength(3)
  })
})

// 按方向、按类型撤（#1732 F7，ATAS 的 Cancel Bids / Cancel Asks 与热键 Cancel limit / Cancel stop）：不锁的时候
describe('批量撤单的过滤', () => {
  it('只撤买单 / 卖单；只撤限价单 / 止损单（含止损限价）；不给过滤是全撤', async () => {
    const env = await withLong()
    const live = () =>
      orders(env.ledger)
        .filter((o) => o.state === 'working')
        .map((o) => `${o.side}:${o.type}`)
        .sort()
    idOf(env.gateway.place(limit(env.account, 'buy', '1', '90'), 'ui'))
    idOf(env.gateway.place(limit(env.account, 'buy', '1', '91'), 'ui'))
    idOf(env.gateway.place(limit(env.account, 'sell', '1', '120'), 'ui'))
    idOf(env.gateway.place(req(env.account, 'sell', '1', { type: 'stop', stopPrice: '80' }), 'ui'))
    idOf(env.gateway.place(req(env.account, 'buy', '1', { type: 'stop_limit', stopPrice: '130', price: '131' }), 'ui'))
    expect(env.gateway.cancelAll(env.account, PERP, 'ui', { side: 'buy', kind: 'limit' })).toMatchObject({ ok: true })
    expect(live()).toEqual(['buy:stop_limit', 'sell:limit', 'sell:stop'])
    expect(env.gateway.cancelAll(env.account, PERP, 'ui', { kind: 'stop' })).toMatchObject({ ok: true })
    expect(live()).toEqual(['sell:limit'])
    expect(env.gateway.cancelAll(env.account, PERP, 'ui', { side: 'buy' })).toMatchObject({ ok: true })
    expect(live()).toEqual(['sell:limit'])
    expect(env.gateway.cancelAll(env.account, PERP, 'ui')).toMatchObject({ ok: true })
    expect(live()).toEqual([])
  })
})

describe('请求里的只减仓（下单面板「平仓」页签）', () => {
  it('多 2：只减仓卖 1 放行、场所收到 reduceOnly；再卖 2（超过 2 − 1）拒；空仓上只减仓买拒', async () => {
    const env = await withLong()
    expect(env.gateway.check(limit(env.account, 'sell', '1', '120', { reduceOnly: true }))).toMatchObject({ ok: true })
    expect(env.gateway.place(limit(env.account, 'sell', '1', '120', { reduceOnly: true }), 'ui')).toMatchObject({
      ok: true,
    })
    expect(env.spy.calls.submit.at(-1)).toMatchObject({ side: 'sell', reduceOnly: true })
    const before = env.spy.calls.submit.length
    expect(env.gateway.check(req(env.account, 'sell', '2', { reduceOnly: true }))).toMatchObject({
      ok: false,
      code: 'position',
    })
    expect(env.gateway.place(req(env.account, 'sell', '2', { reduceOnly: true }), 'ui')).toMatchObject({
      ok: false,
      code: 'position',
    })
    expect(env.gateway.place(req(env.account, 'buy', '1', { reduceOnly: true }), 'ui')).toMatchObject({
      ok: false,
      code: 'position',
    })
    expect(env.spy.calls.submit).toHaveLength(before)
  })

  it('只减仓不能带止盈止损；不带只减仓的同一张反向单照常下（会开空）', async () => {
    const env = await withLong()
    expect(
      env.gateway.place(limit(env.account, 'sell', '1', '120', { reduceOnly: true, stopLoss: '130' }), 'ui'),
    ).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.gateway.place(req(env.account, 'sell', '3'), 'ui')).toMatchObject({ ok: true })
  })
})
