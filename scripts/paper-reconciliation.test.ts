// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vite-plus/test'
import type { Order } from '@katanaview/ledger'
import type { PineBar } from '@katanaview/pine-wasm'
import { flat, rig, step, T0 } from './paper-rig.ts'

const clean: (() => void)[] = []
afterEach(() => {
  for (const close of clean.splice(0).reverse()) close()
})

async function open(...args: Parameters<typeof rig>) {
  const env = await rig(...args)
  clean.push(env.close)
  return env
}

async function closeBars(env: { closeBar(i: number): Promise<void> }, first: number, last: number) {
  for (let i = first; i <= last; i++) await env.closeBar(i)
}

function working(env: { orders: ReadonlyMap<string, Order> }) {
  return [...env.orders.values()].filter((order) => order.state === 'working' || order.state === 'partial')
}

const header = `//@version=6
strategy("对账")
`
const long = `${header}if bar_index == 1
    strategy.entry("L", strategy.long)
`

it.each([
  ['止损', 59000, 'stop'],
  ['止盈', 61000, 'limit'],
] as const)('只在入场同根发一次保护，成交后仍能%s', async (_, price, type) => {
  const env = await open(flat(6))
  await env.start(`${long}    strategy.exit("X", "L", stop=59900, limit=60100)
`)
  await closeBars(env, 0, 3)
  expect(env.net()).toBeCloseTo(0.1)
  expect(working(env)).toHaveLength(2)
  expect(working(env)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'stop', side: 'sell', reduceOnly: true, stopPrice: '59900', qty: '0.1' }),
      expect.objectContaining({ type: 'limit', side: 'sell', reduceOnly: true, price: '60100', qty: '0.1' }),
    ]),
  )
  await env.print(price)
  await env.print(type === 'stop' ? 58000 : 62000)
  expect(env.net()).toBeCloseTo(0)
  expect([...env.orders.values()]).toContainEqual(expect.objectContaining({ type, state: 'filled' }))
  await env.print(type === 'stop' ? 61000 : 59000)
  expect(env.trades.size).toBe(2)
})

it('原止损换到更低价，旧价不再触发，新价仍能平仓', async () => {
  const env = await open(flat(6))
  await env.start(`${long}if bar_index == 2
    strategy.exit("X", "L", stop=59900)
if bar_index == 3
    strategy.exit("X", "L", stop=59500)
`)
  await closeBars(env, 0, 2)
  expect(working(env)).toMatchObject([{ type: 'stop', stopPrice: '59900', reduceOnly: true }])
  await env.closeBar(3)
  expect(working(env)).toMatchObject([{ type: 'stop', stopPrice: '59500', reduceOnly: true }])
  await env.print(59800)
  expect(env.net()).toBeCloseTo(0.1)
  await env.print(59400)
  await env.print(59300)
  expect(env.net()).toBeCloseTo(0)
  expect(env.trades.size).toBe(2)
})

it('同根平多再开空，先只减仓成交，下一笔只开一份空仓', async () => {
  const env = await open(flat(8))
  await env.start(`${long}if bar_index == 3
    strategy.close("L")
    strategy.entry("S", strategy.short)
`)
  await closeBars(env, 0, 2)
  expect(env.net()).toBeCloseTo(0.1)
  await env.closeBar(3)
  expect(env.net()).toBeCloseTo(0)
  expect([...env.orders.values()].filter((o) => o.state === 'filled')).toMatchObject([
    { side: 'buy', qty: '0.1' },
    { side: 'sell', qty: '0.1', reduceOnly: true },
  ])
  await env.print(60000)
  expect(env.net()).toBeCloseTo(-0.1)
  await closeBars(env, 4, 5)
  expect(env.net()).toBeCloseTo(-0.1)
  expect(env.trades.size).toBe(3)
})

it.each(['strategy.paper.stop', 'lock.set', 'risk.estop'] as const)(
  '%s 后撤掉入场挂单，解锁后到价也不开仓',
  async (op) => {
    const env = await open(flat(7))
    const { id } = await env.start(`${header}if bar_index == 1
    strategy.entry("L", strategy.long, limit=59900)
if bar_index == 4
    strategy.order("B", strategy.long)
`)
    await closeBars(env, 0, 2)
    expect(working(env)).toMatchObject([{ type: 'limit', price: '59900', side: 'buy' }])
    const [entry] = working(env)
    const args = op === 'strategy.paper.stop' ? { instance: id } : op === 'lock.set' ? { locked: true } : {}
    expect(await env.send(op, args)).toMatchObject({ ok: true })
    await env.settle()
    expect(env.row()?.state).toBe('stopped')
    expect(env.orders.get(entry!.id)?.state).toBe('canceled')
    if (op !== 'strategy.paper.stop') expect(await env.send('lock.set', { locked: false })).toMatchObject({ ok: true })
    await env.print(59800)
    await env.print(59700)
    await closeBars(env, 3, 5)
    expect(env.row()?.state).toBe('stopped')
    expect(env.trades.size).toBe(0)
    expect(working(env)).toEqual([])
  },
)

it('断线错过平仓，重连后在旧止损触发前补平，跌穿旧价也不会反开', async () => {
  const env = await open(flat(14))
  await env.start(`${long}if strategy.position_size > 0 and bar_index < 5
    strategy.exit("X", "L", stop=59000)
if bar_index == 5
    strategy.close("L")
`)
  await closeBars(env, 0, 3)
  expect(working(env)).toMatchObject([{ type: 'stop', stopPrice: '59000' }])
  env.status(false)
  env.clock.set(T0 + 9 * step + 1000)
  await env.settle()
  env.status(true)
  await env.settle()
  await env.print(60000)
  expect(env.net()).toBeCloseTo(0)
  expect([...env.orders.values()]).toContainEqual(
    expect.objectContaining({ side: 'sell', type: 'market', state: 'filled', reduceOnly: true, qty: '0.1' }),
  )
  await closeBars(env, 9, 11)
  await env.print(58000)
  await env.print(57000)
  expect(env.trades.size).toBe(2)
  expect(working(env)).toEqual([])
})

it('断线期间的开仓记为错过，重连后只执行新信号', async () => {
  const env = await open(flat(11))
  await env.start(`${header}if bar_index == 3
    strategy.order("旧", strategy.long)
if bar_index == 8
    strategy.entry("新", strategy.short)
`)
  await closeBars(env, 0, 1)
  env.status(false)
  env.clock.set(T0 + 7 * step + 1000)
  await env.settle()
  env.status(true)
  await env.settle()
  await env.print(60000)
  expect(env.row()).toMatchObject({ state: 'running', missed: 1 })
  expect(env.orders.size).toBe(0)
  await closeBars(env, 7, 9)
  expect(env.net()).toBeCloseTo(-0.1)
  expect(env.trades.size).toBe(1)
})

it('首次读取历史失败可见重试，不等第二次连接通知也会恢复下单', async () => {
  let fail = true
  const env = await open(flat(14), ':memory:', T0, {
    onGetBars() {
      if (!fail) return
      fail = false
      throw new Error('首次读取超时')
    },
  })
  await env.start(`${header}strategy.order("L", strategy.long)
`)
  expect(env.row()?.state).toBe('retrying')
  expect(env.orders.size).toBe(0)
  await closeBars(env, 0, 9)
  expect(env.row()?.state).toBe('running')
  expect(env.net()).toBeGreaterThan(0)
  const before = env.net()
  await env.closeBar(10)
  expect(env.net()).toBeCloseTo(before + 0.1)
})

it('重连后回补超时一次，重试成功后仍能按第 8 根的信号平仓', async () => {
  let fail = false
  const env = await open(flat(20), ':memory:', T0, {
    onGetBars() {
      if (!fail) return
      fail = false
      throw new Error('重连回补超时')
    },
  })
  await env.start(`${long}if bar_index == 8
    strategy.close("L")
`)
  await closeBars(env, 0, 3)
  expect(env.net()).toBeCloseTo(0.1)
  env.status(false)
  env.clock.set(T0 + 5 * step + 1000)
  await env.settle()
  fail = true
  env.status(true)
  await env.settle()
  expect(env.row()?.state).toBe('retrying')
  await closeBars(env, 5, 7)
  expect(env.row()?.state).toBe('running')
  expect(env.net()).toBeCloseTo(0.1)
  await env.closeBar(8)
  expect(env.net()).toBeCloseTo(0)
  await closeBars(env, 9, 15)
  expect(env.trades.size).toBe(2)
})

it('重试期间手动停止，历史恢复也不再开仓', async () => {
  let offline = true
  const env = await open(flat(8), ':memory:', T0, {
    onGetBars() {
      if (offline) throw new Error('历史行情不可用')
    },
  })
  const { id } = await env.start(`${header}strategy.order("L", strategy.long)
`)
  expect(env.row()?.state).toBe('retrying')
  expect(await env.send('strategy.paper.stop', { instance: id })).toMatchObject({ ok: true })
  offline = false
  env.status(true)
  await closeBars(env, 0, 6)
  expect(env.row()?.state).toBe('stopped')
  expect(env.orders.size).toBe(0)
})

it('用户手动平多后，策略反手只开一份空仓，随后平空归零', async () => {
  const env = await open(flat(11))
  const { input } = await env.start(`${long}if bar_index == 4
    strategy.entry("S", strategy.short)
if bar_index == 7
    strategy.close("S")
`)
  await closeBars(env, 0, 2)
  expect(env.net()).toBeCloseTo(0.1)
  const request = { account: env.acct(), instrument: input.instrument, side: 'sell', type: 'market', qty: '0.1' }
  expect(await env.send('order.place', { request })).toMatchObject({ ok: true })
  await env.print(60000)
  expect(env.net()).toBeCloseTo(0)
  await closeBars(env, 3, 5)
  expect(env.net()).toBeCloseTo(-0.1)
  await closeBars(env, 6, 8)
  expect(env.net()).toBeCloseTo(0)
  expect(env.trades.size).toBe(4)
})

it.each([
  ['止盈价', 'stop=strategy.position_avg_price*0.9871, limit=strategy.position_avg_price*1.0123457', 59226, 60740.742],
  ['止损价', 'stop=strategy.position_avg_price*0.98765432', 59259.2592, null],
] as const)('按均价计算的%s不在最小价位上，保护单仍可成交', async (_, args, stop, limit) => {
  const env = await open(flat(6))
  await env.start(`${long}if strategy.position_size > 0
    strategy.exit("X", "L", ${args})
`)
  await closeBars(env, 0, 3)
  const orders = working(env)
  expect(orders).toHaveLength(limit === null ? 1 : 2)
  const trigger = Number(orders.find((o) => o.type === 'stop')?.stopPrice)
  expect(Math.abs(trigger - stop)).toBeLessThan(0.1)
  expect(Number.isInteger(trigger * 10)).toBe(true)
  if (limit !== null) {
    const price = Number(orders.find((o) => o.type === 'limit')?.price)
    expect(Math.abs(price - limit)).toBeLessThan(0.1)
    expect(Number.isInteger(price * 10)).toBe(true)
  }
  await env.print(58000)
  await env.print(57900)
  expect(env.net()).toBeCloseTo(0)
  expect(env.trades.size).toBe(2)
})

it('未标记的阳线到点先不下单，收盘后 300 毫秒推来的阴线决定方向', async () => {
  const bars = flat(5)
  const t = T0 + step
  bars[1] = [t, 60000, 60010, 59980, 59985, 60]
  const env = await open(bars)
  await env.start(`${header}if close > open
    strategy.order("UP", strategy.long)
if close < open
    strategy.order("DN", strategy.short)
`)
  await env.closeBar(0)
  env.push([t, 60000, 60010, 59990, 60005, 50])
  env.clock.set(t + step)
  await env.settle()
  expect(env.orders.size).toBe(0)
  env.clock.set(t + step + 300)
  env.push(bars[1])
  await env.settle()
  await env.print(60000)
  expect(env.net()).toBeCloseTo(-0.1)
  expect(env.orders.size).toBe(1)
})

it('未标记的 K 线没有收盘推送，下一根开始后才按上一根下单', async () => {
  const env = await open(flat(5))
  await env.start(long)
  await env.closeBar(0)
  env.push([T0 + step, 60000, 60005, 59995, 60000, 100])
  env.clock.set(T0 + 2 * step)
  await env.settle()
  expect(env.orders.size).toBe(0)
  env.push([T0 + 2 * step, 60000, 60000, 60000, 60000, 1])
  await env.settle()
  await env.print(60000)
  expect(env.net()).toBeCloseTo(0.1)
})

it.each(['qty=1', 'qty_percent=50'])('每次开仓 0.1，脚本开两份后按 %s 分批平仓', async (portion) => {
  const env = await open(flat(9))
  await env.start(`${header}if bar_index == 1
    strategy.entry("L", strategy.long, qty=2)
if bar_index == 3
    strategy.close("L", ${portion})
if bar_index == 6
    strategy.close("L")
`)
  await closeBars(env, 0, 2)
  expect(env.net()).toBeCloseTo(0.1)
  await closeBars(env, 3, 5)
  expect(env.net()).toBeCloseTo(0.05)
  await closeBars(env, 6, 7)
  expect(env.net()).toBeCloseTo(0)
  expect([...env.orders.values()].filter((o) => o.side === 'sell')).toMatchObject([
    { qty: '0.05', state: 'filled', reduceOnly: true },
    { qty: '0.05', state: 'filled', reduceOnly: true },
  ])
})

it('两批独立入场，按入场号分两次平仓', async () => {
  const env = await open(flat(10))
  await env.start(`//@version=6
strategy("分批", pyramiding=2)
if bar_index == 1
    strategy.entry("A", strategy.long)
if bar_index == 2
    strategy.entry("B", strategy.long)
if bar_index == 4
    strategy.close("A")
if bar_index == 6
    strategy.close("B")
`)
  await closeBars(env, 0, 3)
  expect(env.net()).toBeCloseTo(0.2)
  await closeBars(env, 4, 5)
  expect(env.net()).toBeCloseTo(0.1)
  await closeBars(env, 6, 7)
  expect(env.net()).toBeCloseTo(0)
  expect(env.trades.size).toBe(4)
})

it('跨上海零点重启，隔夜浮盈不变时不误停，真实日亏达到上限才停', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-overnight-'))
  clean.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'day.sqlite')
  const midnight = Date.UTC(2026, 9, 6, 16)
  const from = midnight - 6 * step
  const bars = flat(20, (i) => (i < 5 ? 60000 : 70000)).map(([, o, h, l, c, v], i): PineBar => [
    from + i * step,
    o,
    h,
    l,
    c,
    v,
  ])
  const env = await rig(bars, path)
  try {
    await env.start(long, 500)
    await closeBars(env, 0, 3)
    await env.print(70000)
    expect(env.net()).toBeCloseTo(0.1)
    expect(Number(env.row()?.today)).toBeGreaterThan(500)
    env.clock.set(midnight + 1000)
    await env.settle()
    await env.print(70000)
    expect(env.row()).toMatchObject({ state: 'running', today: '0' })
  } finally {
    env.close()
  }
  const restored = await open(bars, path, midnight + 2 * step)
  restored.clock.set(midnight + 2 * step + 1000)
  await restored.settle()
  expect(restored.row()?.state).toBe('running')
  await restored.print(70000)
  expect(restored.net()).toBeCloseTo(0.1)
  expect(restored.row()).toMatchObject({ state: 'running', today: '0' })
  await restored.print(64000)
  expect(Number(restored.row()?.today)).toBeCloseTo(-600)
  expect(restored.row()?.state).toBe('stopped')
  expect(restored.net()).toBeCloseTo(0.1)
})

it.each(['qty=1', 'qty_percent=50'])('分档止盈 %s 成交后保留剩余仓位的止损', async (portion) => {
  const env = await open(flat(6))
  await env.start(`${header}if bar_index == 0
    strategy.entry("L",strategy.long,qty=2)
    strategy.exit("first","L",limit=60100.04,${portion})
    strategy.exit("final","L",stop=59899.93,limit=60200)
`)
  await env.closeBar(0)
  expect(working(env)).toContainEqual(expect.objectContaining({ price: '60100', qty: '0.05', reduceOnly: true }))
  await env.print(60110)
  expect(env.net()).toBeCloseTo(0.05)
  expect(working(env)).toContainEqual(expect.objectContaining({ stopPrice: '59900', qty: '0.05', reduceOnly: true }))
  await env.print(59890)
  expect(env.net()).toBeCloseTo(0)
})

it('入场量不足一步不发单，实例记下原因', async () => {
  const env = await open(flat(6))
  await env.start(long, 1000, { quantity: 1e-10 })
  await closeBars(env, 0, 2)
  expect(env.orders.size).toBe(0)
  expect(env.row()?.lastAction).toMatchObject({ id: 'service.paper.dust' })
})
