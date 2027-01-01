// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { preparePine } from '../packages/service/src/trading/paper-strategies.ts'
import { flat, rig, step, T0 } from './paper-rig.ts'

it.each([3867, 71119])(
  '逐根对账性质 seed=%i',
  async (seed) => {
    console.log(`paper seed=${seed}`)
    let state = seed
    const draw = (n: number) => {
      state = (state * 16807) % 2147483647
      return Math.floor((n * state) / 2147483647)
    }
    const count = 64
    const prices = Array.from({ length: count + 2 }, () => 60000 + draw(41) - 20)
    const bars = flat(count + 1, (i) => prices[i]!)
    const events = Array.from({ length: count }, () => draw(10))
    const stopAt = count - 3 - draw(7)
    const source =
      [
        '//@version=6',
        'strategy("随机",initial_capital=1000000)',
        ...events.map((_, i) => {
          const action = draw(5)
          const direction = action % 2 ? 'long' : 'short'
          const id = action % 2 ? 'L' : 'S'
          const instructions =
            action === 4
              ? 'strategy.close_all()'
              : action === 3
                ? 'strategy.close("L",qty_percent=50)'
                : `strategy.entry("${id}",strategy.${direction},qty=2)\n    strategy.exit("guard${id}","${id}",stop=${id === 'L' ? 59900 : 60100})`
          return `if bar_index == ${i}\n    ${instructions}`
        }),
      ].join('\n') + '\n'
    const pine = await preparePine()
    const result = pine.targets({ source, bars, ticker: '', tick: 0.1, intervalMs: step }, 0)
    if (!result.ok) throw new Error(JSON.stringify(result))
    const dir = mkdtempSync(join(tmpdir(), 'paper-property-'))
    const path = join(dir, 'paper.sqlite')
    let reject = false
    let rejected = 0
    const opts = {
      reject: (type: string, reduce: boolean) => {
        if (!reject || reduce || type !== 'market') return false
        rejected++
        return true
      },
    }
    let env = await rig(bars, path, T0, opts)
    let stopped = 0
    const clients = new Map<string, string>()
    const coverage = new Set<string>()
    let hitStop = false
    try {
      const { id, input } = await env.start(source)
      for (let i = 0; i < count; i++) {
        const event = events[i]
        reject = false
        const frame = result.targets[i]!
        const note = `seed=${seed}, bar=${i}, events=${events.slice(0, i + 1).join(',')}`
        if (i === stopAt) {
          expect((await env.send('strategy.paper.stop', { instance: id })).ok, note).toBe(true)
          stopped = env.net()
        }
        if (event === 0 || i === stopAt + 1) {
          coverage.add('restart')
          const time = env.clock.now()
          env.close()
          env = await rig(bars, path, time, opts)
          env.clock.set(time + 1)
          await env.settle()
        }
        if (event === 1 && Math.abs(env.net()) > 1e-8) {
          coverage.add('manual')
          const reply = await env.send('order.place', {
            request: {
              account: input.account,
              instrument: input.instrument,
              side: env.net() > 0 ? 'sell' : 'buy',
              type: 'market',
              qty: Math.abs(env.net()).toFixed(6),
              reduceOnly: true,
            },
          })
          expect(reply.ok, note).toBe(true)
          await env.print(prices[i]!)
        }
        if (event === 2) hitStop = true
        if (hitStop && Math.abs(env.net()) > 1e-8) {
          hitStop = false
          coverage.add('stop')
          await env.print(env.net() > 0 ? 59800 : 60200)
          expect(env.net(), note).toBeCloseTo(0)
        }
        reject = event === 3 || event === 4
        if (event === 5) {
          coverage.add('offline')
          env.status(false)
          env.clock.set(T0 + (i + 1) * step)
          env.status(true)
          await env.settle()
        } else await env.closeBar(i)
        await env.print(prices[i + 1]!)
        await env.print(prices[i + 1]!)
        const actual = env.net()
        if (i < stopAt) {
          expect(actual * frame.target, note).toBeGreaterThanOrEqual(-1e-8)
          expect(Math.abs(actual), note).toBeLessThanOrEqual(Math.abs(frame.target) * input.quantity + 1e-8)
          expect(env.row()?.state, note).toBe('running')
        } else {
          expect(env.row()?.state, note).toBe('stopped')
          expect(Math.abs(actual), note).toBeLessThanOrEqual(Math.abs(stopped) + 1e-8)
          expect(actual * stopped, note).toBeGreaterThanOrEqual(-1e-8)
          stopped = actual
        }
        if (Math.abs(actual) > 1e-8) {
          const guards = [...env.orders.values()].filter(
            (o) =>
              o.type === 'stop' && o.reduceOnly && o.state === 'working' && o.side === (actual > 0 ? 'sell' : 'buy'),
          )
          expect(
            guards.some(
              (o) => Number(o.qty) >= Math.abs(actual) - 1e-8 && Number(o.stopPrice) === (actual > 0 ? 59900 : 60100),
            ),
            note,
          ).toBe(true)
        }
        for (const order of env.orders.values()) {
          if (order.by !== 'strategy') continue
          expect(order.clientId, note).toBeTruthy()
          const client = order.clientId!
          const previous = clients.get(client)
          if (previous) expect(previous, note).toBe(order.id)
          else {
            if (i >= stopAt) expect(order.reduceOnly, note).toBe(true)
            clients.set(client, order.id)
          }
        }
      }
      console.log(`seed=${seed} events=${[...coverage].join(',')} rejected=${rejected} stopAt=${stopAt}`)
      expect(rejected).toBeGreaterThan(0)
      expect(coverage).toEqual(new Set(['offline', 'manual', 'restart', 'stop']))
    } finally {
      env.close()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  60000,
)

it('减仓被拒时保留止损，下一根即使没有新指令也补平', async () => {
  let refuse = true
  const env = await rig(flat(8), ':memory:', T0, {
    reject: (type, reduce) => {
      if (!refuse || !reduce || type !== 'market') return false
      refuse = false
      return true
    },
  })
  try {
    await env.start(`//@version=6
strategy("拒单")
if bar_index==0
    strategy.entry("L",strategy.long)
    strategy.exit("X","L",stop=59000)
if bar_index==2
    strategy.close("L")
`)
    for (let i = 0; i < 3; i++) await env.closeBar(i)
    expect(refuse).toBe(false)
    expect(env.net()).toBeCloseTo(0.1)
    expect([...env.orders.values()]).toContainEqual(expect.objectContaining({ type: 'stop', state: 'working' }))
    await env.closeBar(3)
    expect(env.net()).toBeCloseTo(0)
    expect([...env.orders.values()].some((o) => o.state === 'working')).toBe(false)
  } finally {
    env.close()
  }
})
