// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it } from 'vite-plus/test'
import type { PineBar } from '@katanaview/pine-wasm'
import { flat, rig, step, T0 } from './paper-rig.ts'

const clean: (() => void)[] = []
afterEach(() => {
  for (const close of clean.splice(0)) close()
})

async function market(...args: Parameters<typeof rig>) {
  const env = await rig(...args)
  clean.push(env.close)
  const working = () => [...env.orders.values()].filter((o) => o.state === 'working' || o.state === 'partial')
  const stops = () =>
    working()
      .filter((o) => o.exit?.leg === 'stopLoss')
      .map((o) => [Number(o.stopPrice), Number(o.qty) - Number(o.filledQty)])
  async function through(last: number) {
    for (let i = 0; i <= last; i++) await env.closeBar(i)
  }
  return { ...env, working, stops, through }
}

const long = `//@version=6
strategy("保护", pyramiding=2)
if bar_index == 1
    strategy.entry("L", strategy.long)
    strategy.exit("X", "L", stop=59500)
`
const breakout = `${long}if bar_index >= 1
    strategy.entry("S", strategy.short, stop=59000)
`

it.each([59400, 58900])('反手与保护共存，跳到 %i 时先止损且不反开', async (price) => {
  const env = await market(flat(8))
  await env.start(breakout)
  await env.through(1)
  expect(env.stops()).toEqual([[59500, 0.1]])
  expect(env.working()).toContainEqual(expect.objectContaining({ stopPrice: '59000', reduceOnly: true }))
  await env.closeBar(2)
  await env.print(price)
  await env.print(58900)
  expect(env.net()).toBeCloseTo(0)
  expect(env.working()).toEqual([])
  expect([...env.orders.values()]).toContainEqual(expect.objectContaining({ stopPrice: '59500', state: 'filled' }))
})

it('手平不触发反手第二腿', async () => {
  const env = await market(flat(6))
  const { input } = await env.start(breakout)
  await env.through(2)
  const request = { account: input.account, instrument: input.instrument, type: 'market', side: 'sell', qty: '0.1' }
  expect(await env.send('order.place', { request })).toMatchObject({ ok: true })
  await env.print(60000)
  await env.print(58900)
  await env.print(58900)
  expect(env.net()).toBeCloseTo(0)
  expect(env.trades.size).toBe(2)
})

it('反手突破比止损近，单独触发时确实可以反手', async () => {
  const env = await market(flat(6))
  await env.start(`${long}    strategy.entry("S", strategy.short, stop=59800)\n`)
  await env.through(2)
  await env.print(59700)
  await env.print(59700)
  expect(env.net()).toBeCloseTo(-0.1)
  expect(env.stops()).toEqual([])
})

it.each([
  [3, 0.1, 59500],
  [6, 0, 0],
  [8, -0.1, 61000],
] as const)('手续费每笔 3，日亏限额 %i 触线时只保留实仓保护', async (limit, expected, price) => {
  const env = await market(flat(9))
  await env.start(
    `${long}if bar_index == 4
    strategy.entry("S", strategy.short)
    strategy.exit("Y", "S", stop=61000)
`,
    limit,
  )
  await env.through(limit === 3 ? 1 : 4)
  if (limit === 8) await env.print(60000)
  expect(env.row()?.state).toBe('stopped')
  expect(env.net()).toBeCloseTo(expected)
  expect(env.stops()).toEqual(expected ? [[price, 0.1]] : [])
  await env.print(expected < 0 ? 62000 : 58000)
  expect(env.net()).toBeCloseTo(0)
  expect(env.working()).toEqual([])
})

it.each(['L', 'B'])('先平指定的 %s 批次，绝不让旧止损吃另一批仓位', async (id) => {
  const env = await market(flat(9))
  await env.start(`${long}if bar_index == 2
    strategy.entry("B", strategy.long)
    strategy.exit("XB", "B", stop=58000)
if bar_index == 5
    strategy.close("${id}")
`)
  await env.through(5)
  expect(env.net()).toBeCloseTo(0.1)
  expect(env.stops()).toEqual([[id === 'L' ? 58000 : 59500, 0.1]])
  await env.print(59400)
  expect(env.net()).toBeCloseTo(id === 'L' ? 0.1 : 0)
})

it('一笔穿过旧止损和同批市价平单，不能平两批', async () => {
  const env = await market(flat(7))
  await env.start(`${long}if bar_index == 2
    strategy.entry("B", strategy.long)
    strategy.exit("XB", "B", stop=58000)
if bar_index == 4
    strategy.close("L")
`)
  await env.through(3)
  await env.closeBar(4, 59400)
  await env.print(59400)
  expect(env.net()).toBeCloseTo(0.1)
  expect(env.stops()).toEqual([[58000, 0.1]])
  expect(env.working().filter((o) => o.type === 'market')).toEqual([])
})

it.each(['cancel', 'replace', 'reject'])('撤销或更换止损 %s，以在场保护为准', async (mode) => {
  let reject = false
  const env = await market(flat(8), ':memory:', T0, { reject: (type) => reject && type === 'stop' })
  await env.start(`${long}if bar_index == 4
    strategy.cancel("X")
${mode === 'cancel' ? '' : '    strategy.exit("Y", "L", stop=58000)'}
`)
  await env.through(3)
  reject = mode === 'reject'
  await env.closeBar(4)
  expect(env.stops()).toEqual(mode === 'cancel' ? [] : [[reject ? 59500 : 58000, 0.1]])
  await env.print(59400)
  expect(env.net()).toBeCloseTo(reject ? 0 : 0.1)
})

it('跳空同笔成交两档后，后续行情和收盘都不重挂已成交档位', async () => {
  const env = await market(flat(9))
  await env.start(`//@version=6
strategy("分批")
if bar_index == 1
    strategy.entry("L",strategy.long,qty=10)
    strategy.exit("A","L",qty=2,limit=60100,stop=59000)
    strategy.exit("B","L",qty=3,limit=60200,stop=59000)
    strategy.exit("C","L",qty=5,limit=61000,stop=59000)
`)
  await env.through(2)
  await env.print(60500)
  expect([...env.trades.values()].filter((t) => t.side === 'sell').map((t) => t.qty)).toEqual(['0.02', '0.03'])
  await env.print(60500)
  await env.closeBar(3, 60500)
  expect(env.net()).toBeCloseTo(0.05)
  expect(env.stops()).toEqual([[59000, 0.05]])
  expect(
    env
      .working()
      .filter((o) => o.price)
      .map((o) => o.price),
  ).toEqual(['61000'])
})

it('信号计算中断线，重连后不用等下一根就补平', async () => {
  const bars = flat(6)
  const env = await market(bars)
  await env.start(`${long}if bar_index == 3
    strategy.close("L")
`)
  await env.through(2)
  env.clock.set(T0 + 4 * step)
  env.push(bars[3]!, false, true)
  env.status(false)
  await env.settle()
  env.status(true)
  await env.settle()
  expect(env.working()).toContainEqual(expect.objectContaining({ type: 'market', reduceOnly: true }))
  await env.print(60000)
  expect(env.net()).toBeCloseTo(0)
  expect(env.trades.size).toBe(2)
})

const day = Date.UTC(2026, 9, 12, 2)
const stocks = Array.from({ length: 9 }, (_, i): PineBar => [day + i * step, 1000, 1001, 999, 1000, 100])
it('A 股快照在收盘前触发单日浮亏停机', async () => {
  const env = await market(stocks, ':memory:', day, { ashare: true })
  await env.print(1000)
  await env.start(
    `//@version=6
strategy("日亏")
if bar_index == 1
    strategy.entry("L",strategy.long)
`,
    500,
    { quantity: 100 },
  )
  await env.through(3)
  expect(env.net()).toBe(100)
  expect(env.row()?.state).toBe('running')
  await env.print(946)
  expect(Number(env.row()?.today)).toBeLessThan(-5000)
  expect(env.row()?.state).toBe('stopped')
})

it('A 股分批卖出向下取整手，最后一档吃余量，T+1 当天不成交', async () => {
  const env = await market(stocks, ':memory:', day, { ashare: true })
  await env.print(1000)
  await env.start(
    `//@version=6
strategy("整手")
if bar_index == 1
    strategy.entry("L",strategy.long,qty=2)
    strategy.exit("A","L",qty=1,stop=980,limit=1020)
    strategy.exit("B","L",qty=1,stop=970,limit=1040)
`,
    1e6,
    { quantity: 300 },
  )
  await env.through(2)
  expect(env.net()).toBe(300)
  expect(env.stops()).toEqual([
    [980, 100],
    [970, 200],
  ])
  await env.print(1030)
  expect(env.net()).toBe(300)
  env.clock.set(day + 86400000)
  await env.print(1030)
  expect(env.net()).toBe(200)
  await env.print(1050)
  expect(env.net()).toBe(0)
})
