// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine } from '@katanaview/pine-wasm'
import { expect, it } from 'vite-plus/test'
import { withEquitySizing } from './costs'

const source = `//@version=6
strategy("Swing (1h)", overlay=true, initial_capital=10000)
// strategy.entry("old", strategy.long, qty=7)
if bar_index == 1
    strategy.entry("L", strategy.long)`

it('改默认仓位后同一笔入场按权益一半成交，保留原本金', async () => {
  const pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
  const bars = new Float64Array(5 * 6)
  for (let i = 0; i < 5; i++) bars.set([1.7e12 + i * 3600000, 50000, 50100, 49900, 50000, 10], i * 6)
  const run = (code: string) => {
    const out = pine.run({ source: code, bars, intervalMs: 3600000, ticker: 'BTCUSDT', tick: 0.01 })
    if (!out.ok || !out.strategy) throw new Error(JSON.stringify(out))
    return out.strategy
  }
  expect(run(source).rejected).toHaveLength(1)
  const fixed = withEquitySizing(source)!
  expect(run(fixed).trades.map((trade) => trade.quantity)).toEqual([0.1])
  expect(withEquitySizing(fixed)).toBeNull()
})

it.each(['qty=1', '1', 'math.max(1, 2)'])('不覆盖订单数量 %s', (qty) => {
  expect(withEquitySizing(source.replace('strategy.long)', `strategy.long, ${qty})`))).toBeNull()
})

it('只补真实策略声明，跳过多行字符串和注释里的声明', () => {
  const prefix = 's="hello\nstrategy(fake)\nworld"\n// strategy("样例")\n'
  const start = prefix + 'strategy("A",initial_capital=10000'
  expect(withEquitySizing(start + ',default_qty_type=strategy.fixed)')).toBeNull()
  expect(withEquitySizing(start + ')\nplot(close)')).toBe(
    start + ', default_qty_type = strategy.percent_of_equity, default_qty_value = 50)\nplot(close)',
  )
  expect(withEquitySizing(prefix + 'indicator("A")')).toBeNull()
})
