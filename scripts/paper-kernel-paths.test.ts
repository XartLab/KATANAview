// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { PineBar } from '@katanaview/pine-wasm'
import { preparePine } from '../packages/service/src/trading/paper-strategies.ts'
import { rig, step, T0 } from './paper-rig.ts'

let seed = 11
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const S: Record<string, string> = {
  bracketFlip: `//@version=6\nstrategy("x")\nf=ta.sma(close,3)\ns=ta.sma(close,8)\nif ta.crossover(f,s)\n    strategy.entry("L",strategy.long)\n    strategy.exit("LX","L",stop=close-60,limit=close+90)\nif ta.crossunder(f,s)\n    strategy.entry("S",strategy.short)\n    strategy.exit("SX","S",stop=close+60,limit=close-90)\n`,
  tiers: `//@version=6\nstrategy("x")\nif strategy.position_size==0 and close>open\n    strategy.entry("L",strategy.long,qty=10)\n    strategy.exit("A","L",qty=4,stop=close-70,limit=close+40)\n    strategy.exit("B","L",qty=6,stop=close-70,limit=close+90)\n`,
  pyramid: `//@version=6\nstrategy("x",pyramiding=3)\nid="E"+str.tostring(bar_index%3)\nif close>open and bar_index%2==0\n    strategy.entry(id,strategy.long)\n    strategy.exit("X"+id,id,stop=close-80,limit=close+80)\nif bar_index%11==0\n    strategy.close_all()\n`,
  breakoutSL: `//@version=6\nstrategy("x")\nh=ta.highest(high,5)\nl=ta.lowest(low,5)\nstrategy.entry("L",strategy.long,stop=h+1)\nstrategy.entry("S",strategy.short,stop=l-1)\nif strategy.position_size>0\n    strategy.exit("LX","L",stop=strategy.position_avg_price-40)\nif strategy.position_size<0\n    strategy.exit("SX","S",stop=strategy.position_avg_price+40)\n`,
  trail: `//@version=6\nstrategy("x")\nif bar_index%9==2\n    strategy.entry("L",strategy.long)\nif bar_index%9==6\n    strategy.close("L")\nstrategy.exit("X","L",stop=ta.lowest(low,4)-5)\n`,
}
const n = 90
let p = 600000
const q = [p]
for (let i = 0; i < n; i++) q.push((p += Math.round((rnd() - 0.5) * 1000)))
const bars: PineBar[] = Array.from({ length: n }, (_, i) => {
  const o = q[i]! / 10,
    c = q[i + 1]! / 10
  return [
    T0 + i * step,
    o,
    +(Math.max(o, c) + Math.round(rnd() * 200) / 10).toFixed(1),
    +(Math.min(o, c) - Math.round(rnd() * 200) / 10).toFixed(1),
    c,
    100,
  ]
})

it.each(Object.entries(S))(
  'seed 11 %s 逐根核对持仓和保护',
  async (id, source) => {
    const pine = await preparePine()
    const result = pine.targets({ source, bars, ticker: '', tick: 0.1, intervalMs: step }, 0)
    if (!result.ok) throw new Error(JSON.stringify(result))
    const env = await rig(bars)
    try {
      await env.start(source)
      for (const [i, bar] of bars.slice(0, -2).entries()) {
        const [time, o, h, l, c] = bar
        const path = h - o < o - l ? [o, h, l, c] : [o, l, h, c]
        for (let k = 0; k < 3; k++)
          for (let j = 0; j < 3; j++)
            await env.print(+(path[k]! + ((path[k + 1]! - path[k]!) * j) / 3).toFixed(1), 1000)
        await env.print(c, 1000)
        const frame = result.targets[i]!
        expect(env.net(), id + ' bar ' + i).toBeCloseTo(frame.position * (id === 'tiers' ? 0.01 : 0.1), 7)
        env.clock.set(time + step)
        env.push(bar, false, true)
        await env.settle()
        if (frame.target * env.net() > 0 && frame.lots.every((lot) => lot.exits.some((x) => x.stop != null))) {
          const stops = [...env.orders.values()].filter(
            (o) =>
              o.state === 'working' &&
              o.exit?.leg === 'stopLoss' &&
              o.reduceOnly &&
              o.side === (env.net() > 0 ? 'sell' : 'buy'),
          )
          expect(
            stops.reduce((n, o) => n + Number(o.qty) - Number(o.filledQty), 0),
            id + ' bar ' + i,
          ).toBeGreaterThanOrEqual(Math.abs(env.net()) - 1e-9)
        }
      }
    } finally {
      env.close()
    }
  },
  30000,
)
