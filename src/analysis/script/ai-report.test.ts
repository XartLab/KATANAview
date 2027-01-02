// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import type { Bar } from '@katanaview/chart'
import { loadPine } from '@katanaview/pine-wasm'
import { expect, test } from 'vite-plus/test'
import { aiReport, scriptSample } from './ai-report'

const pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
const bars = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const price = 100 + (i % 8)
    return { time: 1.7e12 + 60_000 * i, open: price, high: price + 1, low: price - 1, close: price, volume: 1 }
  })
const source = `//@version=6
strategy("Test", process_orders_on_close=true)
if bar_index % 8 == 0
    strategy.entry("up", strategy.long)
if bar_index % 8 == 2
    strategy.close("up")
if bar_index % 8 == 3
    strategy.entry("down", strategy.short)
if bar_index % 8 == 6
    strategy.close_all()`
function report(all: Bar[], code = source) {
  const sample = scriptSample(all)
  const result = pine.run({
    source: code,
    ticker: '',
    tick: 1,
    intervalMs: 60_000,
    bars: sample.bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]),
  })
  const output = aiReport(result, sample)
  if (!('bySide' in output)) throw new Error(JSON.stringify(output))
  return output
}

test('按方向、信号、出场分组各自对得上已平合计，极端交易保留行情与浮盈亏', () => {
  const all = bars(60)
  const value = report(all)
  expect(value).toMatchObject({ netProfit: -6, trades: 12, winRate: 0.5, profitFactor: 2 / 3 })
  for (const groups of [value.bySide, value.bySignal, value.byExit]) {
    expect(groups).toHaveLength(2)
    expect(groups.reduce((sum, item) => sum + item.netProfit, 0)).toBe(-6)
    expect(groups.reduce((sum, item) => sum + item.trades, 0)).toBe(12)
  }
  expect(value.worst).toHaveLength(5)
  expect(value.best).toHaveLength(3)
  expect(value.worst[3]).toMatchObject({
    signal: 'down',
    pnl: -3,
    entryPrice: 103,
    exitPrice: 106,
    entryTime: all[27]!.time,
    exitTime: all[30]!.time,
    bars: all.slice(15, 37).map((b) => [b.time, b.open, b.high, b.low, b.close]),
    maxDrawdown: -4,
    maxRunup: 0,
  })
})

test('置换留出段的价格、时间和量不改变任何字段，包括买入持有、回撤和出场后的柱', () => {
  const all = bars(20)
  const before = report(all)
  expect(before).toMatchObject({
    bars: 16,
    heldOut: 4,
    trades: 4,
    buyAndHold: 70000,
    drawdown: { start: all[3]!.time, end: all[14]!.time },
  })
  for (const item of all.slice(16))
    Object.assign(item, { time: item.time + 1e9, close: 1, high: 1e7, low: 0, volume: 777777 })
  expect(report(all)).toEqual(before)
  const end = all[15]!
  expect(before.worst[1]!.bars.at(-1)).toEqual([end.time, end.open, end.high, end.low, end.close])
})

test('拿得久的一笔只给进场和出场两头的行情，不用再裁', () => {
  const value = report(
    bars(2000),
    `//@version=6
strategy("hold", process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1599
    strategy.close_all()`,
  )
  expect(value.best[0]!.pnl).toBe(7)
  const shown = value.best[0]!.bars.map(([time]) => time)
  expect(shown).toHaveLength(26)
  expect([shown[0], shown.at(-1)]).toEqual([bars(2000)[0]!.time, bars(2000)[1599]!.time])
  expect(value.omitted).toBeUndefined()
  expect(JSON.stringify(value).length).toBeLessThanOrEqual(40000)
})

test('未成交区分没下单、撤单、期末挂单和资金不足，根号取自报单时刻', () => {
  const run = (body: string) => report(bars(20), '//@version=6\nstrategy("none", initial_capital=1)\n' + body).noFills
  expect(run('if bar_index > 100\n    strategy.entry("x", strategy.long)')?.status).toBe('no-orders')
  expect(
    run(
      'if bar_index == 2\n    strategy.entry("x", strategy.long, limit=1)\nif bar_index == 4\n    strategy.cancel("x")\nif bar_index == 7\n    strategy.entry("y", strategy.long, limit=1)',
    )?.orders,
  ).toEqual([
    { bar: 2, reason: 'cancelled-or-replaced' },
    { bar: 7, reason: 'price-not-triggered' },
  ])
  expect(run('if bar_index == 2\n    strategy.entry("x", strategy.long, qty=10)')).toMatchObject({
    orders: [{ bar: 2, reason: 'no-cash' }],
    rejected: [{ bar: 3, available: 1 }],
  })
})

test('同名退出单按实际触发的止盈或止损分组', () => {
  const value = report(
    bars(20),
    `//@version=6
strategy("bracket", process_orders_on_close=true)
if bar_index == 0 or bar_index == 6
    strategy.entry("L", strategy.long)
    strategy.exit("bracket", "L", stop=close-2, limit=close+3)`,
  )
  expect(value.byExit).toEqual([
    { name: 'stop-loss', netProfit: -6, trades: 1 },
    { name: 'take-profit', netProfit: 3, trades: 1 },
  ])
  expect(value.worst[0]?.exitSignal).toBe('bracket')
})
