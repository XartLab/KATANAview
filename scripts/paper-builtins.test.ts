// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { canon, dec, type Side } from '@katanaview/ledger'
import type { PineBar } from '@katanaview/pine-wasm'
import { preparePine } from '../packages/service/src/trading/paper-strategies.ts'
import { TV_STRATEGIES } from '../src/analysis/pine/tv-strategies.ts'
import { rig, step, T0 } from './paper-rig.ts'

// #3867 的 b builtin 样本。先生成 80 根的全部开收价，再抽上下影线，最后取前 78 根。
function randomBars(): PineBar[] {
  let seed = 7
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  let ticks = 600000
  const prices = Array.from({ length: 81 }, () => {
    const price = ticks / 10
    ticks += Math.round((random() - 0.5) * 1000)
    return price
  })
  const sample: PineBar[] = Array.from({ length: 80 }, (_, i) => {
    const open = prices[i]!
    const close = prices[i + 1]!
    const high = Math.max(open, close) + Math.round(random() * 200) / 10
    const low = Math.min(open, close) - Math.round(random() * 200) / 10
    return [T0 + i * step, open, Number(high.toFixed(1)), Number(low.toFixed(1)), close, 100]
  })
  return sample.slice(0, 78)
}

const bars = randomBars()

// Pine broker.rs 的 price_path：先走离开盘近的一端，等距先走低点。
function pricePath([, open, high, low, close]: PineBar) {
  const highFirst = Math.abs(open - high) < Math.abs(open - low)
  return highFirst ? [open, high, low, close] : [open, low, high, close]
}

type Volumes = Record<number, Record<Side, string>>

function add(volumes: Volumes, bar: number, side: Side, qty: number | string) {
  const row = (volumes[bar] ??= { buy: '0', sell: '0' })
  row[side] = canon(dec(row[side]).plus(qty))
}

it.each(TV_STRATEGIES)('$id 的模拟成交与一次 Pine 回测逐根、分买卖方向等量', async ({ id, source }) => {
  const pine = await preparePine()
  const result = pine.run({ source, bars, intervalMs: step, tick: 0.1, ticker: '' })
  if (!result.ok || !result.strategy) throw new Error(`${id} 回测失败 ${JSON.stringify(result)}`)
  expect(result.bars).toBe(bars.length)

  const env = await rig(bars)
  try {
    const { input } = await env.start(source)
    for (const bar of bars) {
      for (const price of pricePath(bar)) {
        await env.print(price)
        // 先让策略看到减仓成交。新单只能吃生效后的逐笔，反手第二腿仍在同一路径点。
        env.clock.set(env.clock.now())
        await env.settle()
        await env.print(price)
      }
      // 确认收盘后才给下一根开盘价。最后一根挂出的单不能用窗口外的行情成交。
      env.clock.set(bar[0] + step)
      env.push(bar, false, true)
      await env.settle()
    }

    // 内置策略每次入场按实例下单量折算，整笔平仓记反向。反手同方向的两腿相加，买卖不相抵。
    const expected: Volumes = {}
    for (const trade of result.strategy.trades) {
      add(expected, trade.entry_bar, trade.long ? 'buy' : 'sell', input.quantity)
      if (trade.exit_bar !== null) add(expected, trade.exit_bar, trade.long ? 'sell' : 'buy', input.quantity)
    }
    const actual: Volumes = {}
    for (const fill of env.trades.values()) {
      add(actual, Math.floor((fill.time - T0) / step), fill.side, fill.qty)
    }

    const row = env.row()
    const { trades, closed } = result.strategy
    console.log(
      `${id} 样本 ${bars.length} 根，Pine 开仓 ${trades.length} 笔、平仓 ${closed} 笔，模拟成交 ${env.trades.size} 笔`,
    )
    expect(actual, `${id} 按 K 线序号核对买卖量 ${JSON.stringify(row)}`).toStrictEqual(expected)
    expect(row, id).toMatchObject({ state: 'running', missed: 0 })
  } finally {
    env.close()
  }
})
