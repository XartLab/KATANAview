// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, it } from 'vite-plus/test'
import { loadPine, type PineBar } from './index.ts'

const bars: PineBar[] = Array.from({ length: 6 }, (_, i) => [i * 60000, 100, 101, 99, 100, 10])
const pine = await loadPine(readFileSync(new URL('../wasm/pine.wasm', import.meta.url)))

it.each([false, true])('批量状态与各前缀一致，市价收盘撮合 %s', (onClose) => {
  const source = `//@version=6
strategy("分批",process_orders_on_close=${onClose})
if bar_index == 1
    strategy.entry("L",strategy.long,qty=4)
    strategy.exit("A","L",stop=90,qty=1)
    strategy.exit("B","L",limit=110,qty_percent=50)
if bar_index == 2
    strategy.close("L",qty=2)
if bar_index == 3
    strategy.close("L")
    strategy.entry("S",strategy.short)
if bar_index == 4
    strategy.entry("X",strategy.long,stop=120)
    strategy.exit("Y","X",loss=3)
`
  const request = { source, bars, intervalMs: 60000, tick: 0.1, ticker: '' }
  const result = pine.targets(request, 1)
  if (!result.ok) throw new Error(JSON.stringify(result))
  expect(result.targets.map((t) => t.target)).toEqual([1, 0.5, -1, -1, -1])
  expect(result.targets[0]).toMatchObject({
    position: expect.closeTo(onClose ? 4 : 0, 10),
    lots: [{ fresh: true, exits: [{ units: 0.25 }, { units: 0.5 }] }],
  })
  expect(result.targets[1]?.lots[0]).toMatchObject({
    fresh: false,
    units: 0.5,
    exits: [{ units: 0.25 }, { units: 0.25 }],
  })
  expect(result.targets[3]?.pending).toMatchObject([{ fresh: true, stop: 120, target: 1, exits: [{ loss: 3 }] }])
  expect(result.targets[4]?.pending[0]?.fresh).toBe(false)
  for (const [i, t] of result.targets.entries()) {
    const prefix = pine.targets({ ...request, bars: bars.slice(0, i + 2) }, i + 1)
    expect(prefix.ok && prefix.targets).toEqual([t])
  }
})

it('保证金不足的市价委托不授予开仓额度', () => {
  const source = '//@version=6\nstrategy("不足",initial_capital=10)\nstrategy.order("L",strategy.long)\n'
  const result = pine.targets({ source, bars, intervalMs: 60000, ticker: '', tick: 0.1 }, bars.length - 1)
  expect(result.ok && result.targets[0]?.lots).toEqual([])
})
