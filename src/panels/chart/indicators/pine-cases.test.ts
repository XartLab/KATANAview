// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { loadPine } from '@katanaview/pine-wasm'
import { expect, it } from 'vite-plus/test'
import { withEquitySizing } from '../../../analysis/pine/costs'
import { toBacktest } from '../../../analysis/pine/strategy'
import { fillIssue } from '../../kit/order/fill-issue'
import { strategyMarkers } from './strategy-overlay'

const strategies = [
  `//@version=6
strategy("均线交叉止损", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=40)
quick = ta.ema(close, 6)
base = ta.ema(close, 17)
plot(quick, color=color.aqua)
plot(base, color=color.orange)
if ta.crossover(quick, base)
    strategy.entry("Trend", strategy.long)
if strategy.position_size > 0
    strategy.exit("Risk", "Trend", stop=strategy.position_avg_price * 0.98)
if ta.crossunder(quick, base)
    strategy.close("Trend")`,
  `//@version=6
strategy("RSI 回归", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=35)
strength = ta.rsi(close, 7)
if ta.crossover(strength, 32)
    strategy.entry("Bounce", strategy.long)
if strength >= 55 or strength < 20
    strategy.close("Bounce")`,
  `//@version=6
strategy("通道突破", overlay=true, initial_capital=10000)
ceiling = ta.highest(high, 12)[1]
floorLine = ta.lowest(low, 6)[1]
plot(ceiling, color=color.orange)
plot(floorLine, color=color.aqua)
if close > ceiling and strategy.position_size == 0
    strategy.entry("Break", strategy.long)
if close < floorLine
    strategy.close("Break")`,
]

it.each(strategies)('Pine 成交表和图上箭头指向同一根 K 线 %#', async (source) => {
  const pine = await loadPine(readFileSync(new URL('../../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
  const series = simBars(SIM_INSTRUMENTS[0], 'H1', { now: Date.UTC(2026, 11, 27), limit: 720 })
  const bars = new Float64Array(series.flatMap((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]))
  const run = (code: string) => {
    const reply = pine.run({ source: code, bars, intervalMs: 3600000, ticker: 'SIM1USDT', tick: 0.01 })
    if (!reply.ok || !reply.strategy) throw new Error(JSON.stringify(reply))
    return toBacktest(reply.strategy).result
  }
  let result = run(source)
  if (source === strategies[2]) {
    expect(result.fills).toEqual([])
    expect(fillIssue(result)).toMatchObject({ kind: 'cash' })
    result = run(withEquitySizing(source)!)
  }
  expect(fillIssue(result)).toBeNull()
  const arrows = strategyMarkers('s', result.fills, result.trades, { up: 'green', down: 'red' })
  const closed = result.trades.filter((trade) => !trade.open)
  expect(closed.length).toBeGreaterThan(0)
  for (const trade of closed) {
    expect(arrows).toContainEqual(expect.objectContaining({ time: series[trade.entryBar].time, shape: 'arrowUp' }))
    expect(arrows).toContainEqual(expect.objectContaining({ time: series[trade.exitBar!].time, shape: 'arrowDown' }))
  }
})
