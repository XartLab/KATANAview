// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { exitTrial, type TrialRule } from '@katanaview/market/backtest-exit-trial'
import { loadPine, type PineEngine } from '@katanaview/pine-wasm'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { toBacktest } from './strategy'

type Bar = [number, number, number, number]
const flat = (p: number): Bar => [p, p, p, p]
let pine: PineEngine
beforeAll(async () => {
  pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
})

function trial(
  bars: Bar[],
  orders: string[],
  stop: TrialRule = { unit: 'percent', value: 5 },
  target = 0,
  close = false,
) {
  const source = `//@version=6
strategy("试算", initial_capital=10000, process_orders_on_close=${close})
${orders.map((order, i) => `if bar_index == ${i}\n    strategy.${order}`).join('\n')}
`
  const out = pine.run({
    source,
    bars: new Float64Array(bars.flatMap((bar, i) => [1.7e12 + i * 60000, ...bar, 10])),
    intervalMs: 60000,
    ticker: 'T',
    tick: 0.01,
  })
  if (!out.ok || !out.strategy) throw new Error(JSON.stringify(out))
  const { trades, fills } = toBacktest(out.strategy).result
  return exitTrial(
    trades,
    {
      open: bars.map((b) => b[0]),
      high: bars.map((b) => b[1]),
      low: bars.map((b) => b[2]),
      close: bars.map((b) => b[3]),
    },
    stop,
    { unit: 'percent', value: target },
    { fills, tick: 0.01 },
  )
}

const buy = 'entry("L", strategy.long)'
const sell = 'close("L")'
describe('Pine 止损止盈试算', () => {
  it('收盘进场不借用成交前低点，收盘出场保留当根低点', () => {
    const run = (low: number) =>
      trial(
        [
          [100, 102, 90, 100],
          [100, 110, low, 110],
        ],
        [buy, sell],
        undefined,
        0,
        true,
      )
    expect(run(99).rows[0]).toMatchObject({ actual: 10, test: 10, outcome: 'kept' })
    expect(run(90).rows[0]).toMatchObject({ actual: 10, test: -5, exitBar: 1 })
  })
  it('盘中买入只看触发后的价格', () => {
    // 先从 96 下探 90，再涨到 110，突破 100 买入。
    const run = (end: number) =>
      trial([flat(96), [96, 110, 90, end], flat(105)], ['entry("L", strategy.long, stop=100)', sell])
    expect(run(103).rows[0]).toMatchObject({ actual: 5, test: 5 })
    expect(run(94).rows[0]).toMatchObject({ actual: 5, test: -5 })
  })
  it('离场根先触及 95，实际平仓后的低点不算', () => {
    const run = (price: number) =>
      trial([flat(100), flat(100), [100, 101, 89, 90]], [buy, `exit("X", "L", stop=${price})`])
    expect(run(90).rows[0]).toMatchObject({ actual: -10, test: -5, fill: 95 })
    expect(run(98).rows[0]).toMatchObject({ actual: -2, test: -2, outcome: 'kept' })
  })
  it('分批平仓不改变跳空前的止损金额', () => {
    for (const exits of [['close("L", qty=1)', sell], [sell]]) {
      const result = trial(
        [flat(100), flat(100), flat(94), flat(120), flat(120)],
        ['entry("L", strategy.long, qty=2)', 'cancel("X")', ...exits],
        { unit: 'money', value: 10 },
      )
      expect(result.rows).toMatchObject([{ actual: 40, test: -12, exitBar: 2 }])
    }
  })
  it('同根两线都触及按不利计一笔，开盘跳过止盈不计', () => {
    const gap = trial([flat(100), flat(100), [106, 110, 90, 100], flat(100)], [buy, 'cancel("X")', sell], undefined, 5)
    const both = trial([flat(100), [100, 110, 90, 100], flat(100)], [buy, sell], undefined, 5)
    expect(both.rows[0]?.test).toBe(-5)
    expect(both).toMatchObject({ worstCase: 1 })
    expect(gap).toMatchObject({ worstCase: 0, rows: [{ test: 6 }] })
  })
})
