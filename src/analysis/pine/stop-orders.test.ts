// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { expect, it } from 'vite-plus/test'

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

async function trades(body: string, prices: number[]) {
  const pine = await loadPine(wasm)
  const source = `//@version=6\nstrategy("stop")\n${body}\n`
  const bars = prices.map((p, i): PineBar => [1.7e12 + i * 60_000, p, p + 0.5, p - 0.5, p, 10])
  const run = pine.run({ source, bars, intervalMs: 60_000, ticker: 'T', tick: 0.01 })
  if (!run.ok || !run.strategy) throw new Error(JSON.stringify(run))
  return run.strategy.trades
}

it('卖出止损下单时已触发，反向跳高仍按开盘成交', async () => {
  const result = await trades('if bar_index == 0\n    strategy.order("S", strategy.short, stop=11)', [10, 13])
  expect(result[0]).toMatchObject({ entry_bar: 1, entry_price: 13, long: false })
})

it('止损限价在下单时激活，未到限价不成交，后续无须再触发', async () => {
  const result = await trades(
    'if bar_index == 0\n    strategy.entry("L", strategy.long, stop=9, limit=6)',
    [12, 7, 6.25],
  )
  expect(result[0]).toMatchObject({ entry_bar: 2, entry_price: 6 })
})

it('同一开盘激活并成交全部已触价的止损限价单', async () => {
  const orders = Array.from({ length: 33 }, (_, i) => `    strategy.order("L${i}", strategy.long, stop=9, limit=8)`)
  const result = await trades(`if bar_index == 0\n${orders.join('\n')}`, [12, 7])
  expect(result.map((trade) => trade.entry_price)).toEqual(Array(33).fill(7))
})

it('同名持仓的止损在反跳开盘对每笔只平一次指定比例', async () => {
  const result = await trades(
    `if bar_index < 2
    strategy.order("E", strategy.long, qty=2)
if bar_index == 2
    strategy.exit("X", "E", stop=11, qty_percent=50)`,
    [12, 12, 10, 13, 9],
  )
  expect(result.map((trade) => [trade.entry_bar, trade.quantity, trade.exit_price])).toEqual([
    [1, 1, 13],
    [2, 1, 13],
    [1, 1, null],
    [2, 1, null],
  ])
})

it('同一根改价替换先前已激活的止损单', async () => {
  const result = await trades(
    'if bar_index == 0\n    strategy.entry("L", strategy.long, stop=9)\n    strategy.entry("L", strategy.long, stop=15)',
    [12, 7, 14.75],
  )
  expect(result[0]).toMatchObject({ entry_bar: 2, entry_price: 15 })
})

it('出场止损只对下单时已有的仓位触发一次，按指定数量平仓', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long, qty=2)
if bar_index == 1
    strategy.exit("X", "E", stop=11, qty=1)`,
    [12, 10, 13],
  )
  expect(result.map((trade) => [trade.quantity, trade.exit_price])).toEqual([
    [1, 13],
    [1, null],
  ])
})

it('等待入场的保护单不能被入场前的收盘价触发', async () => {
  const result = await trades(
    `if bar_index == 0
    strategy.entry("E", strategy.long)
    strategy.exit("X", "E", stop=11)`,
    [10, 13, 12],
  )
  expect(result[0]).toMatchObject({ entry_bar: 1, exit_bar: null })
})

for (const [side, price, stop, limit, next] of [
  ['long', 10, 11, 16, 13],
  ['short', 14, 13, 8, 11],
] as const) {
  it(`${side} 已持仓的出场止损下单即触发，下一根退回也平仓`, async () => {
    const result = await trades(
      `if bar_index == 0
    strategy.entry("E", strategy.${side})
if bar_index == 1
    strategy.exit("X", "E", stop=${stop}, limit=${limit})`,
      [12, price, next],
    )
    expect(result[0]).toMatchObject({ exit_bar: 2, exit_price: next, exit_id: 'X' })
  })
}
