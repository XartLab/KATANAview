// SPDX-License-Identifier: AGPL-3.0-only
import { setImmediate } from 'node:timers/promises'
import { expect, it } from 'vite-plus/test'
import { TV_STRATEGIES } from '../src/analysis/pine/tv-strategies.ts'
import { preparePine } from '../packages/service/src/trading/paper-strategies.ts'
import { flat, rig, T0, step } from './paper-rig.ts'

it('一次补完 3000 根历史和 2880 根离线行情，交易线程不长时间停顿', async () => {
  const history = 3000
  const offline = 2880
  const bars = flat(history + offline, (i) => 60000 + Math.round(200 * Math.sin(i / 6)))
  const source = TV_STRATEGIES.find((s) => s.id === 'tv-macd')!.source
  const pine = await preparePine()
  const result = pine.targets({ source, bars, ticker: '', tick: 0.1, intervalMs: step }, history)
  if (!result.ok) throw new Error(JSON.stringify(result))
  const expected = result.targets.flatMap((t) => t.lots.filter((l) => l.fresh)).length
  expect(expected).toBeGreaterThan(100)
  const env = await rig(bars, ':memory:', T0 + history * step)
  try {
    await env.start(source)
    env.status(false)
    env.clock.set(T0 + bars.length * step + 1000)
    const start = performance.now()
    let last = start
    let worst = 0
    env.status(true)
    do {
      await setImmediate()
      const now = performance.now()
      worst = Math.max(worst, now - last)
      last = now
    } while (env.row()?.missed !== expected && last - start < 5000)
    console.log(
      `history ${history} offline ${offline} elapsed=${(last - start).toFixed(1)}ms worst=${worst.toFixed(1)}ms missed=${env.row()?.missed}/${expected}`,
    )
    expect(env.row()).toMatchObject({ state: 'running', missed: expected })
    expect(env.orders.size).toBe(0)
    expect(last - start).toBeLessThan(5000)
    expect(worst).toBeLessThanOrEqual(50)
  } finally {
    env.close()
  }
}, 12000)

it('长历史反复反手，空闲时不重发也不重算整本成交', async () => {
  const env = await rig(flat(902, (i) => 60000 + (i % 2) * 10))
  try {
    await env.start(
      `//@version=6
strategy("长历史")
if close > open
    strategy.entry("L",strategy.long)
else
    strategy.entry("S",strategy.short)
`,
      1e9,
    )
    for (let i = 0; i < 900; i++) {
      await env.closeBar(i)
      await env.print(60000)
      if (i !== 50 && i !== 200 && i !== 400 && i !== 600 && i !== 899) continue
      expect(env.net()).toBeCloseTo(i % 2 === 0 ? 0.1 : -0.1)
      const start = performance.now()
      env.clock.set(env.clock.now() + 1000)
      const elapsed = performance.now() - start
      console.log(`bar ${i} orders ${env.orders.size} idle tick ${elapsed.toFixed(1)} ms`)
      expect(env.orders.size).toBe(2 * i + 1)
      expect(elapsed).toBeLessThan(40)
    }
  } finally {
    env.close()
  }
}, 300000)
