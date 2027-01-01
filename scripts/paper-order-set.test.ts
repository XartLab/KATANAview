// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vite-plus/test'
import { preparePine } from '../packages/service/src/trading/paper-strategies.ts'
import { flat, rig, step } from './paper-rig.ts'

const clean: (() => void)[] = []
afterEach(() => {
  for (const close of clean.splice(0)) close()
})
const head = '//@version=6\nstrategy("对账", pyramiding=2)\n'
const long = `${head}if bar_index == 1
    strategy.entry("L", strategy.long)
`
async function play(source: string, count: number) {
  const bars = flat(12)
  const env = await rig(bars)
  clean.push(env.close)
  const { input, id } = await env.start(source)
  for (let i = 0; i < count; i++) await env.closeBar(i)
  const live = () => [...env.orders.values()].filter((o) => o.state === 'working' || o.state === 'partial')
  const stops = () =>
    live()
      .filter((o) => o.exit?.leg === 'stopLoss')
      .map((o) => [Number(o.stopPrice), +(Number(o.qty) - Number(o.filledQty)).toFixed(6)])
      .sort((a, b) => a[0]! - b[0]!)
  async function manual(qty: string) {
    const request = { account: input.account, instrument: input.instrument, side: 'sell', type: 'market', qty }
    expect(await env.send('order.place', { request })).toMatchObject({ ok: true })
    await env.print(60000)
  }
  return { ...env, id, live, stops, bars, manual }
}

it.each(['换名', '同名', '首仓无止损'])('同根等量换仓%s，不造交易，新保护与内核一致', async (mode) => {
  const name = mode === '同名' ? 'L' : 'L2'
  const source = `${long}${mode === '换名' ? '    strategy.exit("X", "L", stop=58000, limit=62000)' : ''}
if bar_index == 4
    ${mode === '同名' ? 'strategy.close_all()' : 'strategy.close("L")'}
    strategy.entry("${name}", strategy.long)
    strategy.exit("Y", "${name}", stop=59500, limit=61000)
`
  const env = await play(source, 7)
  env.bars[7] = [env.bars[7]![0], 60000, 60005, 59400, 59400, 100]
  const result = (await preparePine()).run({ source, bars: env.bars, ticker: '', tick: 0.1, intervalMs: step })
  if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
  const exit = result.strategy.trades.at(-1)!
  expect(exit).toMatchObject({ exit_bar: 7, exit_id: 'Y', exit_price: 59500 })
  expect(env.trades.size).toBe(1)
  expect(env.stops()).toEqual([[exit.exit_price, 0.1]])
  expect(
    env
      .live()
      .filter((o) => o.price)
      .map((o) => o.price),
  ).toEqual(['61000'])
  await env.print(59500)
  expect(env.net()).toBeCloseTo(0)
  expect([...env.trades.values()].at(-1)?.price).toBe('59500')
  expect(env.live()).toEqual([])
})

it.each([true, false])('两张全仓止损共用实余量，先写远端 %s', async (farFirst) => {
  const levels = farFirst ? [58000, 59500] : [59500, 58000]
  const env = await play(long + levels.map((p) => `    strategy.exit("X${p}", "L", stop=${p})\n`).join(''), 4)
  expect(env.stops()).toEqual([
    [58000, 0.1],
    [59500, 0.1],
  ])
  await env.print(59400, 100, 0.04)
  expect(env.net()).toBeCloseTo(0.06)
  expect(env.stops()).toEqual([
    [58000, 0.06],
    [59500, 0.06],
  ])
  await env.print(57000)
  expect(env.net()).toBeCloseTo(0)
  expect(env.live()).toEqual([])
})

const breakout = `${long}    strategy.entry("S", strategy.short, stop=59000)
    strategy.exit("X", "L", stop=59500)
`
it('只发一次的突破在多仓止损后仍能开空', async () => {
  const env = await play(breakout, 3)
  await env.print(59400)
  await env.closeBar(3, 59400)
  expect(env.live()).toMatchObject([{ stopPrice: '59000', side: 'sell', qty: '0.1' }])
  await env.print(58900)
  await env.print(58900)
  expect(env.net()).toBeCloseTo(-0.1)
  expect(env.trades.size).toBe(3)
})
it('用户手平后，下一定稿也不恢复原反手突破', async () => {
  const env = await play(breakout, 3)
  await env.manual('0.1')
  await env.closeBar(3)
  await env.print(58900)
  expect(env.live()).toEqual([])
  expect(env.net()).toBeCloseTo(0)
})
it('限价入场逐根换价，部分成交即受保护', async () => {
  const env = await play(
    `${head}if bar_index >= 1 and strategy.position_size == 0
    strategy.entry("L", strategy.long, limit=59900-bar_index)
    strategy.exit("X", "L", stop=59000, limit=61000)
`,
    4,
  )
  await env.print(59000.5, 100, 0.05)
  expect(env.stops()).toEqual([[59000, 0.05]])
  await env.closeBar(4, 59800)
  await env.closeBar(5, 59800)
  await env.print(58900)
  expect(env.net()).toBeCloseTo(0)
})
it.each([true, false])('手动减仓后按余量缩保护，已停机 %s', async (stopped) => {
  const env = await play(
    `${head}if bar_index == 1
    strategy.entry("L", strategy.long, qty=10)
    strategy.exit("A", "L", qty=5, limit=60100, stop=59000)
    strategy.exit("B", "L", qty=5, limit=60200, stop=59000)
`,
    3,
  )
  if (stopped) expect(await env.send('strategy.paper.stop', { instance: env.id })).toMatchObject({ ok: true })
  await env.manual(stopped ? '0.04' : '0.07')
  expect(env.stops().reduce((n, [, qty]) => n + qty!, 0)).toBeCloseTo(stopped ? 0.06 : 0.03)
  await env.print(58900)
  expect(env.net()).toBeCloseTo(0)
})

const switched = `${long}    strategy.exit("X", "L", stop=58000)
if bar_index == 3
    strategy.close("L")
    strategy.entry("B", strategy.long)
    strategy.exit("Y", "B", stop=59500)
`
it.each([false, true])('换仓新止损确认后才撤旧单，持续拒单时旧单仍可成交，连续拒单=%s', async (persistent) => {
  let attempts = 0
  const updates: string[] = []
  const bars = flat(8)
  const env = await rig(bars, ':memory:', bars[0]![0], {
    reject: (type) => type === 'stop' && ++attempts >= 2 && (persistent || attempts === 2),
    onOrder: (o) => {
      if (o.exit?.leg === 'stopLoss') updates.push(`${o.stopPrice}:${o.state}`)
    },
  })
  clean.push(env.close)
  await env.start(switched)
  for (let i = 0; i < 3; i++) await env.closeBar(i)
  await env.closeBar(3)
  expect(updates).toContain('58000:working')
  expect(attempts).toBe(3)
  if (persistent) {
    expect(updates).not.toContain('58000:canceled')
    expect(env.row()).toMatchObject({ state: 'stopped', lastAction: { id: 'service.paper.missingStop' } })
    await env.print(57900)
    expect(env.net()).toBeCloseTo(0)
    return
  }
  expect(env.row()?.state).toBe('running')
  expect(updates.indexOf('59500:working')).toBeGreaterThan(-1)
  expect(updates.indexOf('58000:canceled')).toBeGreaterThan(updates.indexOf('59500:working'))
  await env.print(59400)
  expect(env.net()).toBeCloseTo(0)
})

it('相抵换仓再加仓，重启后同笔穿过新批的两张止损不误平另一批', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-allocation-'))
  const path = join(dir, 'paper.sqlite')
  const bars = flat(10)
  let env = await rig(bars, path)
  try {
    await env.start(`${switched}    strategy.exit("Z", "B", stop=59400)
if bar_index == 4
    strategy.entry("C", strategy.long)
    strategy.exit("C1", "C", stop=58000)
`)
    for (let i = 0; i < 6; i++) await env.closeBar(i)
    expect(env.net()).toBeCloseTo(0.2)
    const now = env.clock.now()
    env.close()
    env = await rig(bars, path, now)
    env.clock.set(now + 1)
    await env.settle()
    await env.print(59000)
    expect(env.net()).toBeCloseTo(0.1)
    expect([...env.orders.values()].filter((o) => o.state === 'working')).toMatchObject([
      { stopPrice: '58000', qty: '0.1' },
    ])
    await env.print(57000)
    expect(env.net()).toBeCloseTo(0)
  } finally {
    env.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('回测同根先触及较近的止损，再触及独立突破', async () => {
  const bars = flat(12)
  bars[7] = [bars[7]![0], 60000, 60005, 58900, 59400, 100]
  const result = (await preparePine()).run({ source: breakout, bars, intervalMs: step, tick: 0.1, ticker: '' })
  if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
  expect(result.strategy.trades).toMatchObject([
    { exit_id: 'X', exit_bar: 7, exit_price: 59500 },
    { entry_id: 'S', entry_bar: 7, entry_price: 59000, long: false },
  ])
  const env = await play(breakout, 7)
  await env.print(60005)
  await env.print(59500)
  expect(env.net()).toBeCloseTo(0)
  expect(env.live()).toMatchObject([{ stopPrice: '59000', side: 'sell', qty: '0.1' }])
  await env.print(59000)
  expect(env.net()).toBeCloseTo(-0.1)
  expect([...env.trades.values()].slice(1).map((t) => Number(t.price))).toEqual([59500, 59000])
})

it('离线同向换仓只补旧仓退出，不接手错过的入场', async () => {
  const env = await play(switched, 3)
  env.status(false)
  env.clock.set(env.bars[7]![0] + 1000)
  await env.settle()
  env.status(true)
  await env.settle()
  await env.print(60000)
  await env.closeBar(7)
  expect(env.net()).toBeCloseTo(0)
  expect(env.trades.size).toBe(2)
  expect(env.live()).toEqual([])
  expect(env.row()?.missed).toBeGreaterThan(0)
})

it('止损与突破同笔跳过后，下一定稿不追已错过的价格', async () => {
  const env = await play(breakout, 3)
  await env.print(58900)
  await env.closeBar(3, 58900)
  await env.print(58900)
  expect(env.net()).toBeCloseTo(0)
  expect(env.live()).toEqual([])
})
