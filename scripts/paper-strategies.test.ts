// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import * as stores from '../packages/service/src/trading/store.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { Order, Trade } from '@katanaview/ledger'
import type {
  PaperInstance,
  PaperStrategy,
  TradingResult,
  TradingWatchItem,
  TradingRequestOp,
} from '@katanaview/market/wire/trading'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { TV_STRATEGIES } from '../src/analysis/pine/tv-strategies.ts'
import { createManualClock } from '../packages/service/src/dev/manual-clock.ts'
import { simAdapter } from '../packages/service/src/dev/sim-source.ts'
import { createScope } from '../packages/service/src/sources.ts'
import { createTrading, type Trading } from '../packages/service/src/trading/ops.ts'
import { SIM1, T0 } from '../packages/service/src/trading/test-support.ts'

const step = 60_000
const bars: PineBar[] = Array.from({ length: 14 }, (_, i) => {
  const price = 60000 + (i < 5 ? i : i < 10 ? 10 - i : i - 10)
  const rising = i < 5 || i > 9
  const range = i % 2 === 0 ? 30 : 10
  return [T0 + i * step, price + (rising ? -1 : 1), 60000 + range, 60000 - range, price, 100]
})
const script = `//@version=6
strategy("Buy")
strategy.order("L",strategy.long,comment="breakout")
`
const clean: (() => void)[] = []
afterEach(() => {
  for (const close of clean.splice(0).reverse()) close()
  vi.restoreAllMocks()
})
async function rig(path = ':memory:', time = T0) {
  const clock = createManualClock(time)
  const sim = simAdapter()
  const scope = createScope([sim], clock, (s) =>
    createTrading({ scope: s, path, replayVenues: ['sim'], testing: true }),
  )
  const feed = scope.resolve('sim', clock)!.feed!
  // SIM1 的逐笔订单簿优先于 subscribeTrades，此处按回测 K 线逐根喂同一笔开盘价。
  delete feed.paperBook
  let push: ((bar: PineBar, backfill?: boolean) => void) | undefined
  let status: ((live: boolean) => void) | undefined
  const prints = new Set<(price: number) => void>()
  feed.subscribeTrades = (_, listener, onStatus) => {
    const send = (price: number) =>
      listener([{ id: String(clock.now()), time: clock.now(), price, amount: 100, side: 'buy' }])
    prints.add(send)
    onStatus?.(true)
    return () => prints.delete(send)
  }
  feed.getBars = async ({ start, end }) =>
    bars
      .filter(([at]) => at >= (start ?? 0) && at <= (end ?? clock.now()))
      .map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }))
  feed.subscribeBars = (_, onBar, onStatus) => {
    push = ([time, open, high, low, close, volume], backfill = false) =>
      onBar({ time, open, high, low, close, volume, confirmed: true }, backfill)
    status = (live) => onStatus?.(live)
    return () => {}
  }
  const trading: Trading = scope.trading!
  clean.push(() => trading.close())
  await trading.ready
  const call = { role: 'ui' as const, signal: new AbortController().signal }
  const send = async (op: TradingRequestOp, params: Record<string, unknown> = {}) =>
    (await trading.host.request(op, { cid: crypto.randomUUID(), ...params }, call)) as TradingResult
  const orders = new Map<string, Order>()
  const trades = new Map<string, Trade>()
  let rows: PaperInstance[] = []
  const fail = (error: unknown) => {
    throw error
  }
  trading.host.stream(
    'trading.watch',
    {},
    {
      ...call,
      fail,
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
      fail,
      data(body) {
        for (const item of body as { type: string; kind: string; record: Order | Trade }[]) {
          if (item.type !== 'record') continue
          if (item.kind === 'orders') orders.set(item.record.id, item.record as Order)
          if (item.kind === 'trades') trades.set(item.record.id, item.record as Trade)
        }
      },
    },
  )
  await setImmediate()
  const start = async (source = script, loss = 100000) => {
    const paper = await send('account.paper.open', {
      input: { name: 'test', market: 'crypto', initialCash: '1000000' },
    })
    if (!paper.ok) throw new Error(JSON.stringify(paper))
    const input: PaperStrategy = {
      account: paper.id!,
      instrument: SIM1,
      interval: 'M1',
      intervalMs: step,
      tick: 0.1,
      adjust: 'none',
      feed: 'sim',
      from: T0,
      quantity: 0.1,
      dailyLoss: loss,
      name: 'Test',
      source,
      inputs: {},
    }
    const reply = await send('strategy.paper.start', { input })
    if (!reply.ok) throw new Error(JSON.stringify(reply))
    clock.set(clock.now())
    await setImmediate()
    return { id: reply.id!, input }
  }
  async function closeBar(index: number, price = bars[index + 1]![1]) {
    const at = T0 + (index + 1) * step
    push?.(bars[index]!)
    clock.set(at)
    await setImmediate()
    clock.set(at + 100)
    for (const print of prints) print(price)
    clock.set(at + 200)
    for (const print of prints) print(price)
    await setImmediate()
  }
  return {
    start,
    send,
    clock,
    closeBar,
    push: (i: number, backfill = false) => push?.(bars[i]!, backfill),
    status: (up: boolean) => status?.(up),
    orders,
    trades,
    row: () => rows[0],
    close: () => trading.close(),
  }
}

it.each(['tv-consecutive', 'tv-outside-bar', 'tv-inside-bar'])('%s 模拟成交和一次回测的方向与 K 线一致', async (id) => {
  const source = TV_STRATEGIES.find((item) => item.id === id)!.source
  const pine = await loadPine(readFileSync(new URL('../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
  const result = pine.run({ source, bars, intervalMs: step, tick: 0.1, ticker: '' })
  if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
  const expected = result.strategy.trades.map((t) => [t.long ? 'buy' : 'sell', t.entry_bar])
  expect(expected.map((row) => row[0])).toContain('sell')
  const env = await rig()
  await env.start(source)
  for (let i = 0; i < bars.length - 1; i++) await env.closeBar(i)
  // 一次反手可分多笔成交。每笔都要落在同一根上，合计数量应为平旧仓加开新仓。
  const actual = expected.map(([side, index], i) => {
    const fills = [...env.trades.values()].filter((t) => Math.floor((t.time - T0) / step) === index)
    expect(fills.reduce((sum, t) => sum + Number(t.qty), 0)).toBeCloseTo(i === 0 ? 0.1 : 0.2)
    expect(fills.every((t) => t.side === side)).toBe(true)
    return [fills[0]!.side, Math.floor((fills[0]!.time - T0) / step)]
  })
  expect(env.trades.size).toBe(2 * expected.length - 1)
  expect(actual, JSON.stringify(env.row())).toEqual(expected)
})

it('启动前不补，乱序和重复不重发，断线时旧信号记错过', async () => {
  const env = await rig(':memory:', T0 + 2 * step)
  const { input } = await env.start()
  await env.closeBar(2)
  env.push(1)
  env.push(2)
  await vi.waitFor(() => expect(env.orders.size, JSON.stringify(env.row())).toBe(1))
  expect([...env.orders.values()][0]).toMatchObject({ by: 'strategy', comment: expect.stringContaining('breakout') })
  expect(await env.send('strategy.paper.start', { input })).toMatchObject({ ok: false })
  env.status(false)
  env.clock.set(T0 + 7 * step + 1000)
  env.push(5, true)
  env.push(4, true)
  env.status(true)
  await vi.waitFor(() => expect(env.row()?.missed).toBe(4))
  expect(env.orders.size).toBe(1)
})

it('日亏触线后撤掉入场挂单，保留持仓，重启后不再下单', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-loss-'))
  clean.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.sqlite')
  const env = await rig(path)
  await env.start(
    `//@version=6
strategy("loss")
if bar_index == 0
    strategy.entry("L",strategy.long)
if bar_index == 1
    strategy.order("wait",strategy.long,limit=59000)
    strategy.exit("protect",from_entry="L",stop=58000)
`,
    10,
  )
  await env.closeBar(0)
  await env.closeBar(1, 59800)
  expect(env.row()?.state, JSON.stringify([env.row(), [...env.orders.values()].map((o) => [o.type, o.state])])).toBe(
    'stopped',
  )
  expect(env.trades.size).toBe(1)
  expect([...env.orders.values()].map((order) => [order.type, order.state])).toContainEqual(['limit', 'canceled'])
  expect([...env.orders.values()].map((order) => [order.type, order.state])).toContainEqual(['stop', 'working'])
  expect(Number(env.row()?.today)).toBeLessThanOrEqual(-10)
  env.close()
  const restored = await rig(path, T0 + 2 * step)
  await restored.closeBar(2)
  expect(restored.row()?.state).toBe('stopped')
  expect(restored.trades.size).toBe(1)
})

it.each(['strategy.paper.stop', 'risk.estop'] as const)('%s 落盘，解锁重启也不恢复', async (op) => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-run-'))
  clean.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.sqlite')
  const env = await rig(path)
  const { id } = await env.start()
  await env.send(op, op === 'risk.estop' ? {} : { instance: id })
  expect(env.row()?.state).toBe('stopped')
  env.close()
  const again = await rig(path)
  await again.send('lock.set', { locked: false })
  await again.closeBar(1)
  expect(again.row()?.state).toBe('stopped')
  expect(again.orders.size).toBe(0)
})

it('服务拒绝实盘账户，恢复时也检查账户来源', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-live-'))
  clean.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.sqlite')
  const env = await rig(path)
  const { input } = await env.start()
  env.close()
  const db = new DatabaseSync(path)
  db.prepare("UPDATE ledger_accounts SET json=json_set(json,'$.source','live') WHERE key=?").run(input.account)
  db.close()
  const again = await rig(path)
  expect(await again.send('strategy.paper.start', { input })).toMatchObject({ ok: false, code: 'account' })
  await again.closeBar(0)
  expect(again.row()?.state).toBe('stopped')
  expect(again.orders.size).toBe(0)
})

it.each(['before', 'after'])('在网关调用 %s 中断，重启后只成交一次并继续', async (point) => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-restart-'))
  clean.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.sqlite')
  const opened = vi.spyOn(stores, 'openTradingStore')
  const env = await rig(path)
  const { id } = await env.start()
  const store = opened.mock.results[0]!.value as stores.TradingStore
  const set = store.kv.setItem
  let cut = false
  let waiting = false
  store.kv.setItem = (key, value) => {
    if (key === 'katana.paper.strategies' && !cut) {
      const queued = JSON.parse(value)[0].queue.length > 0
      // 下单后的那次存盘：队列先有过单，再空。光记走势的存盘不算。
      waiting ||= queued
      if (waiting && queued === (point === 'before')) {
        if (queued) set(key, value)
        cut = true
        throw new Error('power failure')
      }
    }
    set(key, value)
  }
  env.push(0)
  env.clock.set(T0 + step)
  await vi.waitFor(() => expect(cut).toBe(true))
  expect(env.orders.size).toBe(point === 'before' ? 0 : 1)
  env.close()
  const again = await rig(path, T0 + step)
  await vi.waitFor(() => expect(again.orders.size).toBe(1))
  await again.closeBar(0)
  expect(again.row()?.id).toBe(id)
  expect(again.trades.size).toBe(1)
  await again.closeBar(1)
  expect(again.trades.size).toBe(2)
})
