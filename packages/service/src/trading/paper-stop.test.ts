// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
import type { Order, Trade } from '@katanaview/ledger'
import type {
  LedgerWatchItem,
  PaperInstance,
  PaperStrategy,
  TradingRequestOp,
  TradingResult,
  TradingWatchItem,
} from '@katanaview/market/wire/trading'
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { createManualClock } from '../dev/manual-clock.ts'
import { simAdapter } from '../dev/sim-source.ts'
import { createScope } from '../sources.ts'
import { createTrading } from './ops.ts'
import { SIM1, T0 } from './test-support.ts'
import * as stores from './store.ts'

const clean = new Set<() => void>()
afterEach(() => {
  for (const close of clean) close()
  clean.clear()
  vi.restoreAllMocks()
})

const minute = 60_000
async function boot(time = T0) {
  const clock = createManualClock(time)
  const scope = createScope([simAdapter()], clock, (s) =>
    createTrading({ scope: s, path: ':memory:', replayVenues: ['sim'] }),
  )
  const trading = scope.trading!
  clean.add(trading.close)
  const feed = scope.resolve('sim', clock)!.feed!
  const prints = new Set<(price: number, amount: number) => void>()
  // SIM1 默认用订单簿撮合，这里按送入的逐笔控制成交量。
  delete feed.paperBook
  feed.subscribeTrades = (_, listener, status) => {
    const push = (price: number, amount: number) =>
      listener([{ id: String(clock.now()), time: clock.now(), price, amount, side: 'buy' }])
    prints.add(push)
    status?.(true)
    return () => prints.delete(push)
  }
  let pushBar: (i: number) => void
  feed.getBars = async () => []
  feed.subscribeBars = ({ symbol }, listener) => {
    if (symbol === SIM1)
      pushBar = (i) =>
        listener({
          time: T0 + i * minute,
          open: 60500,
          high: 60500,
          low: 60500,
          close: 60500,
          volume: 100,
          confirmed: true,
        })
    return () => {}
  }
  await trading.ready
  const call = {
    role: 'ui' as const,
    signal: new AbortController().signal,
    fail(error: unknown) {
      throw error
    },
  }
  const send = (op: TradingRequestOp, params: object) =>
    trading.host.request(op, { cid: crypto.randomUUID(), ...params }, call) as Promise<TradingResult>
  let rows: PaperInstance[] = []
  const orders = new Map<string, Order>()
  const trades = new Map<string, Trade>()
  trading.host.stream(
    'trading.watch',
    {},
    {
      ...call,
      data(body) {
        for (const item of body as TradingWatchItem[]) if (item.kind === 'state') rows = item.state.paperInstances ?? []
      },
    },
  )
  trading.host.stream(
    'ledger.watch',
    {},
    {
      ...call,
      data(body) {
        for (const item of body as LedgerWatchItem[]) {
          if (item.type !== 'record') continue
          if (item.kind === 'orders') {
            const order = item.record as Order
            orders.set(order.id, order)
          } else if (item.kind === 'trades') {
            const trade = item.record as Trade
            trades.set(trade.id, trade)
          }
        }
      },
    },
  )
  await setImmediate()
  const print = (price: number, amount = 100) => {
    clock.set(clock.now() + 100)
    for (const push of prints) push(price, amount)
  }
  async function closeBar(i: number) {
    clock.set(T0 + (i + 1) * minute)
    pushBar(i)
    await setImmediate()
    print(60500)
  }
  const net = () => [...trades.values()].reduce((qty, t) => qty + (t.side === 'buy' ? 1 : -1) * Number(t.qty), 0)
  return {
    clock,
    send,
    rows: () => rows,
    row: () => rows[0],
    orders,
    trades,
    net,
    closeBar,
    print,
    close: trading.close,
  }
}

async function market(long = true, dailyLoss = 1000000) {
  const env = await boot()
  const opened = await env.send('account.paper.open', {
    input: { name: 'test', market: 'crypto', initialCash: '1000000' },
  })
  if (!opened.ok || !opened.id) throw new Error(JSON.stringify(opened))
  const input: PaperStrategy = {
    account: opened.id,
    name: 'guard',
    instrument: SIM1,
    interval: 'M1',
    intervalMs: minute,
    tick: 0.1,
    adjust: 'none',
    feed: 'sim',
    from: T0,
    quantity: 0.1,
    dailyLoss,
    inputs: {},
    source: `//@version=6
strategy("guard")
if bar_index == 0
    strategy.entry("E", strategy.${long ? 'long' : 'short'})
    strategy.exit("X", "E", stop=${long ? 59500 : 61500})
if bar_index == 1
    strategy.exit("X", "E", stop=${long ? 60000 : 61000})
`,
  }
  expect(await env.send('strategy.paper.start', { input })).toMatchObject({ ok: true })
  env.clock.set(T0 + 1)
  await setImmediate()
  const side = long ? 'sell' : 'buy'
  const manual = (reduceOnly: boolean, qty = '0.1') =>
    env.send('order.place', {
      request: {
        account: input.account,
        instrument: input.instrument,
        type: 'limit',
        price: long ? '62000' : '59000',
        side,
        qty,
        reduceOnly,
      },
    })
  const stops = () => [...env.orders.values()].filter((o) => o.exit?.leg === 'stopLoss' && o.state === 'working')
  const last = () => textOf(env.row()!.lastAction)
  return { ...env, manual, stops, last, input }
}

for (const long of [true, false]) {
  const direction = long ? '多' : '空'
  it.each(['A', 'B'])(`#3953 %s ${direction}仓：手动限价单不挡止损，触发只平实仓`, async (scenario) => {
    const env = await market(long)
    const before = scenario === 'A'
    if (!before) {
      await env.closeBar(0)
      expect(env.stops()).toMatchObject([{ stopPrice: long ? '59500' : '61500' }])
      expect(env.last()).not.toContain('手动')
    }
    const order = await env.manual(!before)
    expect(order).toMatchObject({ ok: true })
    if (before) await env.closeBar(0)
    else await env.closeBar(1)
    expect(env.row()?.state).toBe('running')
    const price = before ? (long ? '59500' : '61500') : long ? '60000' : '61000'
    expect(env.stops()).toMatchObject([{ stopPrice: price, qty: '0.1', reduceOnly: true }])
    expect(env.last()).toMatch(/手动.*0\.1/)
    expect(await env.manual(true, '0.01')).toMatchObject({ ok: false, code: 'position' })
    if (order.ok) expect(env.orders.get(order.id!)).toMatchObject({ state: 'working' })
    const stop = env.stops()[0]!
    env.print(Number(price) + (long ? -100 : 100))
    expect(env.orders.get(stop.id)).toMatchObject({ state: 'filled', filledQty: '0.1' })
    expect(env.net()).toBeCloseTo(0)
    expect(env.trades.size).toBe(2)
    expect(env.last()).not.toContain('手动')
    if (before && order.ok) expect(env.orders.get(order.id!)).toMatchObject({ state: 'working' })
  })

  it.each([0.04, 0.1])(`#3953 ${direction}仓：手动先成交 %s，止损随余仓缩量或撤销`, async (amount) => {
    const env = await market(long)
    await env.closeBar(0)
    expect(await env.manual(true)).toMatchObject({ ok: true })
    env.print(long ? 62100 : 58900, amount)
    expect(env.net()).toBeCloseTo((long ? 1 : -1) * (0.1 - amount))
    if (amount < 0.1) {
      expect(env.stops()).toMatchObject([{ qty: '0.06' }])
      expect(env.last()).toMatch(/手动.*0\.06/)
    } else expect(env.stops()).toEqual([])
    env.print(long ? 59400 : 61600)
    expect([...env.trades.values()].map((t) => Number(t.qty))).toEqual(amount < 0.1 ? [0.1, 0.04, 0.06] : [0.1, 0.1])
    expect(env.net()).toBeCloseTo(0)
  })
}

it('#3953 手动挂单只占用策略以外的仓位时不提示，撤单后恢复原动作', async () => {
  const env = await market()
  await env.closeBar(0)
  const { account, instrument } = env.input
  expect(
    await env.send('order.place', { request: { account, instrument, type: 'market', side: 'buy', qty: '0.1' } }),
  ).toMatchObject({ ok: true })
  env.print(60500)
  const action = env.last()
  expect(await env.manual(true)).toMatchObject({ ok: true })
  expect(env.last()).toBe(action)
  const extra = await env.manual(true, '0.03')
  if (!extra.ok) throw new Error(JSON.stringify(extra))
  expect(env.last()).toMatch(/手动.*0\.03/)
  expect(await env.send('order.cancel', { order: extra.id })).toMatchObject({ ok: true })
  expect(env.last()).toBe(action)
})

it('#3954 COMMIT 失败当场推送同户全部实例停机，重启从已提交的止损继续', async () => {
  const store = stores.openTradingStore({ path: ':memory:' })
  vi.spyOn(stores, 'openTradingStore').mockReturnValue(store)
  const env = await market()
  await env.closeBar(0)
  expect(env.stops()).toMatchObject([{ stopPrice: '59500' }])
  expect(
    await env.send('strategy.paper.start', { input: { ...env.input, instrument: 'SIM2USDT-PERP.SIM' } }),
  ).toMatchObject({ ok: true })
  expect(env.rows().map((r) => r.state)).toEqual(['running', 'running'])
  const exec = DatabaseSync.prototype.exec
  let failed = false
  vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
    if (!failed && sql === 'COMMIT' && this.prepare('SELECT count(*) AS n FROM ledger_trades').get()?.n === 2) {
      failed = true
      throw new Error('disk I/O error')
    }
    return exec.call(this, sql)
  })
  const set = store.kv.setItem
  const write = vi.spyOn(store.kv, 'setItem').mockImplementation((key, value) => {
    if (failed) throw new Error('disk full')
    set(key, value)
  })
  // rows 只来自 trading.watch，在下一次时钟推进前读推送。
  env.print(59400)
  const pushed = env.rows()
  expect(failed).toBe(true)
  expect(pushed.map((r) => [r.state, textOf(r.lastAction)])).toEqual(
    Array(2).fill(['stopped', '撮合已停，需重启本机服务']),
  )
  // 存不下来就别说停好了，重启以后它会接着跑。
  expect(await env.send('strategy.paper.stop', { instance: pushed[0]!.id })).toMatchObject({ ok: false })
  expect(env.net()).toBeCloseTo(0.1)
  write.mockRestore()
  vi.spyOn(store, 'close').mockImplementationOnce(() => {})
  env.close()
  clean.delete(env.close)
  const restored = await boot(env.clock.now())
  expect(restored.row()?.state).toBe('running')
  restored.print(59400)
  expect(restored.net()).toBeCloseTo(0)
  expect(restored.orders.get(env.stops()[0]!.id)).toMatchObject({ state: 'filled', filledQty: '0.1' })
})

it.each([
  ['碰到单日上限', 25],
  ['手动停止', 1000000],
] as const)('%s停机后仓位还在，累计盈亏接着跟实价走，平掉以后不再动', async (_, loss) => {
  const env = await market(true, loss)
  await env.closeBar(0)
  const row = () => env.rows()[0]!
  const total = () => row().track!.at(-1)!.total
  // 状态每秒推一次。
  const print = (price: number) => {
    env.print(price)
    env.clock.set(env.clock.now() + 1000)
  }
  print(60200)
  if (row().state === 'running')
    expect(await env.send('strategy.paper.stop', { instance: row().id })).toMatchObject({ ok: true })
  expect(row().state).toBe('stopped')
  const halted = total()
  print(59900)
  expect(total()).toBeCloseTo(halted - 30)
  expect(total()).toBeCloseTo(Number(row().today))
  // 留着的保护单在 59500 平掉它。
  print(59400)
  expect(env.net()).toBeCloseTo(0)
  const closed = total()
  expect(closed).toBeLessThan(halted - 30)
  print(58000)
  expect(total()).toBe(closed)
})
