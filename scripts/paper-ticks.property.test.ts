// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { PineBar } from '@katanaview/pine-wasm'
import { preparePine } from '../packages/service/src/trading/paper-strategies.ts'
import { rig, step, T0 } from './paper-rig.ts'

const actions = [
  'close',
  'replace',
  'reverse',
  'tiers',
  'trail',
  'add',
  'stops',
  'breakout',
  'stopThenBreakout',
  'sameBarBreakout',
] as const
type Action = (typeof actions)[number]
type Sample = { commands: string[][]; ticks: number[][] }

function sample(action: Action, draw: (n: number) => number): Sample {
  const side = draw(2) ? 1 : -1
  const price = 59500 + draw(1001)
  const gap = 10 + draw(60)
  const first = 1 + draw(9)
  const at = (n: number) => price + n * side
  const enter = (id: string, sign: number, condition = '') =>
    `strategy.entry("${id}",strategy.${sign > 0 ? 'long' : 'short'},qty=10${condition})`
  const guard = (id: string, offset: number, name = 'X' + id) => `strategy.exit("${name}","${id}",stop=${at(offset)})`
  const commands: string[][] = [[], [enter('A', side), guard('A', -3 * gap)], [], [], []]
  const ticks = Array.from({ length: 5 }, () => [price, at(draw(gap) - Math.floor(gap / 2)), price])
  const hit = (n: number) => [price, at(Math.trunc(n / 2)), at(n), at(n + Math.sign(n) * draw(10))]
  switch (action) {
    case 'close':
      commands[2] = ['strategy.close_all()']
      break
    case 'replace': {
      const id = draw(2) ? 'A' : 'B'
      commands[2] = ['strategy.close_all()', enter(id, side), guard(id, -gap, 'Y')]
      ticks[3] = hit(-gap)
      break
    }
    case 'reverse':
      commands[2] = [enter('B', -side), guard('B', gap)]
      ticks[3] = hit(gap)
      break
    case 'tiers':
      commands[1] = [
        enter('A', side),
        `strategy.exit("a","A",qty=${first},stop=${at(-gap)},limit=${at(gap)})`,
        `strategy.exit("b","A",qty=${10 - first},stop=${at(-gap)},limit=${at(2 * gap)})`,
      ]
      // 限价单按挂单价成交，逐笔需要穿价。第二档随机在同根或下一根退出。
      ticks[2] = [price, at(gap + 1), at(draw(2) ? 2 * gap + 1 : gap + 2)]
      ticks[3] = hit(draw(2) ? 2 * gap + 1 : -gap)
      break
    case 'trail':
      commands[2] = [guard('A', -2 * gap)]
      commands[3] = [guard('A', -gap)]
      ticks[4] = hit(-gap)
      break
    case 'add':
      commands[2] = [enter('B', side), guard('B', -gap)]
      ticks[3] = hit(-gap)
      ticks[4] = hit(-3 * gap)
      break
    case 'stops': {
      const pair = [guard('A', -gap), guard('A', -2 * gap, 'hard')]
      commands[1] = [enter('A', side), ...(draw(2) ? pair : pair.reverse())]
      ticks[2] = hit(-gap)
      break
    }
    case 'breakout':
      commands[1] = [enter('A', side, `,stop=${at(gap)}`), guard('A', -gap)]
      ticks[2] = hit(gap)
      ticks[3] = hit(-gap)
      break
    case 'sameBarBreakout':
      commands[1] = [enter('A', side), enter('B', -side, `,stop=${at(-2 * gap)}`), guard('A', -gap), guard('B', gap)]
      ticks[3] = [price, at(-gap), at(-2 * gap)]
      ticks[4] = hit(gap)
      break
    case 'stopThenBreakout':
      commands[1] = [enter('A', side), enter('B', -side, `,stop=${at(-2 * gap)}`), guard('A', -gap), guard('B', gap)]
      ticks[2] = [price, at(-gap)]
      ticks[3] = hit(-2 * gap)
      ticks[4] = hit(gap)
      break
  }
  return { commands, ticks }
}

function bar(i: number, ticks: number[]): PineBar {
  return [T0 + i * step, ticks[0]!, Math.max(...ticks), Math.min(...ticks), ticks.at(-1)!, 100]
}

async function replay({ commands, ticks }: Sample) {
  const source =
    [
      '//@version=6',
      'strategy("逐笔",pyramiding=2,initial_capital=10000000)',
      ...commands.flatMap((rows, i) => (rows.length ? [`if bar_index == ${i}`, ...rows.map((s) => '    ' + s)] : [])),
    ].join('\n') + '\n'
  const bars = ticks.map((row, i) => bar(i, row))
  const pine = await preparePine()
  const request = { source, bars, intervalMs: step, tick: 0.1, ticker: '' }
  const frames = pine.targets(request, 0)
  if (!frames.ok) throw new Error(JSON.stringify(frames))
  const env = await rig(bars)
  try {
    await env.start(source)
    const actual: number[][] = []
    for (const [i, row] of ticks.entries()) {
      for (const [j, price] of row.entries()) {
        // 每个前缀都独立回测。只给内核当前已到的价，不能借用尚未出现的高低点。
        const result = pine.run({ ...request, bars: [...bars.slice(0, i), bar(i, row.slice(0, j + 1))] })
        if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
        const trades = result.strategy.trades
        const want = trades.reduce((n, x) => n + (x.exit_bar === null ? (x.long ? 1 : -1) * x.quantity : 0), 0) / 100
        const expected: number[][] = []
        for (const t of trades) {
          if (t.exit_bar === null) continue
          // 同一开盘价的同向等量换仓只有逻辑退出，实仓不应产生两笔成交。
          if (
            trades.some(
              (u) =>
                u.entry_bar === t.exit_bar &&
                u.long === t.long &&
                u.entry_price === t.exit_price &&
                u.entry_point[0] === t.exit_point?.[0] &&
                u.entry_sequence !== t.entry_sequence,
            )
          )
            continue
          expected.push([t.exit_price!, t.quantity / 100])
        }
        const before = env.net()
        const fills = env.trades.size
        await env.print(price)
        if (before * want < -1e-9) {
          expect(env.net(), '反手第一腿').toBeCloseTo(0, 8)
          await env.print(price)
        }
        for (const fill of [...env.trades.values()].slice(fills)) {
          const order = env.orders.get(fill.orderId!)!
          if (order.reduceOnly) actual.push([Number(fill.price), Number(fill.qty)])
        }
        expect(env.net(), `持仓 ${i}/${j}`).toBeCloseTo(want, 8)
        expect(actual, `出场 ${i}/${j}`).toEqual(expected)
        const live = [...env.orders.values()].filter((o) => o.state === 'working' || o.state === 'partial')
        const protections = live.filter((o) => o.exit)
        for (const o of protections) {
          expect(o.reduceOnly, '保护只减仓').toBe(true)
          expect(o.side, '保护方向').toBe(want > 0 ? 'sell' : 'buy')
          expect(Number(o.qty) - Number(o.filledQty), '保护余量').toBeLessThanOrEqual(Math.abs(want) + 1e-9)
        }
        if (Math.abs(want) > 1e-9) {
          const frame = frames.targets[i - 1]!
          const stops = protections.filter((o) => o.exit?.leg === 'stopLoss')
          const open = trades.filter((t) => t.exit_bar === null)
          const prices = open.map((t) => {
            const plan = [...frame.lots, ...frame.pending].find((p) => p.id === t.entry_id)!
            const levels = plan.exits.flatMap((e) => (e.stop == null ? [] : [e.stop]))
            return want > 0 ? Math.max(...levels) : Math.min(...levels)
          })
          for (const level of new Set(prices)) {
            const better = (n: number) => (want > 0 ? n >= level : n <= level)
            const required = open.reduce((n, t, k) => n + (better(prices[k]!) ? t.quantity / 100 : 0), 0)
            const total = stops.reduce(
              (n, o) => n + (better(Number(o.stopPrice)) ? Number(o.qty) - Number(o.filledQty) : 0),
              0,
            )
            expect(Number.isFinite(level), '内核止损').toBe(true)
            expect(total, `止损 ${i}/${j}`).toBeGreaterThanOrEqual(required - 1e-9)
          }
        }
      }
      env.clock.set(bars[i]![0] + step)
      env.push(bars[i]!, false, true)
      await env.settle()
    }
  } finally {
    env.close()
  }
}

async function minimize(input: Sample, failure: Error) {
  const kind = (e: Error) => e.message.split(/[ :\n]/)[0]
  let reduced = structuredClone(input)
  let changed = true
  while (changed) {
    changed = false
    for (const key of ['ticks', 'commands'] as const) {
      for (let i = reduced[key].length - 1; i >= 0; i--) {
        for (let j = reduced[key][i]!.length - 1; j >= 0; j--) {
          const trial = structuredClone(reduced)
          trial[key][i]!.splice(j, 1)
          if (!trial.ticks[i]?.length) {
            trial.ticks.splice(i, 1)
            trial.commands.splice(i, 1)
          }
          if (!trial.commands.some((row) => row.length)) continue
          try {
            await replay(trial)
          } catch (error) {
            if (error instanceof Error && kind(error) === kind(failure)) {
              reduced = trial
              changed = true
            }
          }
        }
      }
    }
  }
  return reduced
}

it.each([3867, 17713, 71119, 93487])(
  '逐 tick 比较内核仓位、成交价和止损 seed=%i',
  async (seed) => {
    let state = seed
    const draw = (n: number) => Math.floor(((state = (state * 16807) % 2147483647) / 2147483647) * n)
    const bag = [...actions, ...actions]
    while (bag.length) {
      const action = bag.splice(draw(bag.length), 1)[0]!
      const input = sample(action, draw)
      try {
        await replay(input)
      } catch (error) {
        if (!(error instanceof Error)) throw error
        const minimal = await minimize(input, error)
        throw new Error(`seed=${seed} ${action} minimal=${JSON.stringify(minimal)}\n${error.message}`, { cause: error })
      }
    }
  },
  55000,
)
