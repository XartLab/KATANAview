// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { Order } from '@katanaview/ledger'
import type { PineBar } from '@katanaview/pine-wasm'
import { flat, rig, step, T0 } from './paper-rig.ts'

function twoSided(grid: boolean, repeat: boolean, gap = 500, risk = 500) {
  const offset = grid ? -gap : gap
  const kind = grid ? 'limit' : 'stop'
  const indent = repeat ? '' : '    '
  return `//@version=6
strategy("双向挂单")
if ${repeat ? 'strategy.position_size == 0' : 'bar_index == 1'}
    strategy.entry("L", strategy.long, ${kind}=${60000 + offset})
    strategy.entry("S", strategy.short, ${kind}=${60000 - offset})
${indent}strategy.exit("LX", "L", stop=${60000 + offset - risk}${grid ? ', limit=60000' : ''})
${indent}strategy.exit("SX", "S", stop=${60000 - offset + risk}${grid ? ', limit=60000' : ''})
`
}

function live(env: { orders: ReadonlyMap<string, Order> }) {
  return [...env.orders.values()].filter((o) => o.state === 'working' || o.state === 'partial')
}

it.each([
  { name: 'twoSided', grid: false, repeat: false, hit: 60510, stop: 60000, through: 59600 },
  { name: 'twoSidedEveryBar', grid: false, repeat: true, hit: 59490, stop: 60000, through: 60400 },
  { name: 'limitGrid', grid: true, repeat: false, hit: 59490, stop: 59000, through: 58900 },
])('$name 成交当笔先撤对侧普通单，挂保护后再挂反手', async ({ grid, repeat, hit, stop, through }) => {
  const events: string[] = []
  const env = await rig(flat(8), ':memory:', T0, {
    onOrder(o) {
      if (o.state === 'canceled' && !o.reduceOnly) events.push('撤入场')
      if (o.state === 'working' && o.reduceOnly) events.push(o.exit?.leg ?? '反手')
    },
  })
  try {
    await env.start(twoSided(grid, repeat))
    for (let i = 0; i < (repeat ? 3 : 2); i++) await env.closeBar(i)
    await env.print(hit)
    const side = repeat ? 'buy' : 'sell'
    expect(env.net()).toBe(repeat ? -0.1 : 0.1)
    expect(live(env).filter((o) => o.exit?.leg === 'stopLoss')).toMatchObject([
      { side, reduceOnly: true, stopPrice: String(stop), qty: '0.1' },
    ])
    expect(live(env).filter((o) => !o.exit)).toMatchObject([
      {
        side,
        reduceOnly: true,
        qty: '0.1',
        ...(grid ? { price: '60500' } : { stopPrice: repeat ? '60500' : '59500' }),
      },
    ])
    expect(events[0]).toBe('撤入场')
    expect(events.at(-1)).toBe('反手')
    expect(events.slice(1, -1).sort()).toEqual(grid ? ['stopLoss', 'takeProfit'] : ['stopLoss'])
    await env.print(through)
    expect(env.net()).toBeCloseTo(0)
  } finally {
    env.close()
  }
})

it.each([false, true])('止损当笔只补一次，持续拒单时停机并上报，连续拒单=%s', async (persistent) => {
  let attempts = 0
  const env = await rig(flat(6), ':memory:', T0, {
    reject(type, reduce) {
      if (type !== 'stop' || !reduce) return false
      attempts++
      return persistent || attempts === 1
    },
  })
  try {
    await env.start(twoSided(true, false))
    await env.closeBar(0)
    await env.closeBar(1)
    await env.print(59490)
    expect(attempts).toBe(2)
    if (persistent) {
      expect(env.row()).toMatchObject({ state: 'stopped', lastAction: { id: 'service.paper.missingStop' } })
      expect([...env.orders.values()].some((o) => !o.exit && o.reduceOnly)).toBe(false)
      await env.closeBar(2)
      expect(attempts).toBe(2)
    } else {
      expect(env.row()?.state).toBe('running')
      expect(
        live(env)
          .map((o) => o.exit?.leg ?? '反手')
          .sort(),
      ).toEqual(['stopLoss', 'takeProfit', '反手'])
    }
  } finally {
    env.close()
  }
})

it.each([false, true])('双向挂单成交触及日亏时，先保护再停机，止损被拒=%s', async (reject) => {
  const env = await rig(flat(6), ':memory:', T0, { reject: (type, reduce) => reject && reduce && type === 'stop' })
  try {
    await env.start(twoSided(false, false), 1)
    await env.closeBar(0)
    await env.closeBar(1)
    await env.print(60510)
    expect(env.row()).toMatchObject({
      state: 'stopped',
      lastAction: { id: reject ? 'service.paper.missingStop' : 'service.paper.loss' },
    })
    expect(live(env)).toMatchObject(reject ? [] : [{ exit: { leg: 'stopLoss' }, qty: '0.1', stopPrice: '60000' }])
  } finally {
    env.close()
  }
})

it.each(Array.from({ length: 200 }, (_, i) => i + 1))(
  '双向策略每笔及每根定稿后止损活量等于持仓 seed=%i',
  async (seed) => {
    let state = seed
    const draw = (n: number) => Math.floor(((state = (state * 16807) % 2147483647) / 2147483647) * n)
    const gap = 100 + draw(500) + draw(500)
    const risk = 40 + draw(gap - 40)
    const grid = draw(2) === 1
    const source = twoSided(grid, draw(2) === 1, gap, risk)
    const direction = draw(2) ? 1 : -1
    const entry = 60000 + direction * gap
    const sign = grid ? -direction : direction
    const hit = entry + direction * (1 + draw(10))
    const stop = entry - sign * risk
    const rows = [
      [60000, 60000 + draw(30), 60000],
      [60000, 60000 - draw(30), 60000],
      [60000, hit, hit + sign * draw(20)],
      [hit, entry - sign * draw(risk), stop - sign * draw(15)],
    ]
    const firstFill = draw(2) ? 0.05 : 0.1
    const bars = rows.map((row, i): PineBar => [
      T0 + i * step,
      row[0]!,
      Math.max(...row),
      Math.min(...row),
      row.at(-1)!,
      100,
    ])
    const env = await rig(bars)
    // 两侧各有一个全仓止损。只从逐笔成交和台账活单取数，反手突破不算止损。
    function check(at: string) {
      const net = env.net()
      const covered = live(env)
        .filter((o) => o.exit?.leg === 'stopLoss' && o.reduceOnly && o.side === (net > 0 ? 'sell' : 'buy'))
        .reduce((n, o) => n + Number(o.qty) - Number(o.filledQty), 0)
      expect(covered, at).toBeCloseTo(Math.abs(net), 9)
      expect(env.row()?.state, at).toBe('running')
    }
    try {
      await env.start(source)
      for (const [i, row] of rows.entries()) {
        for (const [j, price] of row.entries()) {
          const triggered = i === 2 && j === 1
          await env.print(price, 100, triggered ? firstFill : 100)
          if (triggered) expect(env.net()).toBeCloseTo(sign * firstFill, 9)
          check(`bar=${i} tick=${j}`)
        }
        env.clock.set(bars[i]![0] + step)
        env.push(bars[i]!, false, true)
        await env.settle()
        check(`bar=${i} close`)
        if (i === 1)
          expect(
            live(env)
              .map((o) => o.side)
              .sort(),
          ).toEqual(['buy', 'sell'])
      }
    } finally {
      env.close()
    }
  },
)
