// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { loadPine, type PineBar, type PineStrategy } from './index'

// Pine 策略的保证金与亏光（#3254 在脚本策略里做了亏光，这里是 Pine 这一路）。规则出处与我们自己定的地方见
// docs/architecture/adr/0066-pine-margin-and-ruin.md；数字都在测试里手算，不从引擎抄。

const wasm = readFileSync(fileURLToPath(new URL('../wasm/pine.wasm', import.meta.url)))
const HOUR = 3_600_000

type Ohlc = readonly [open: number, high: number, low: number, close: number]
const bars = (list: readonly Ohlc[]): PineBar[] =>
  list.map(([open, high, low, close], index) => [1.7e12 + index * HOUR, open, high, low, close, 100] as const)
const flat = (price: number, count: number): Ohlc[] => Array.from({ length: count }, () => [price, price, price, price])

async function run(source: string, list: readonly Ohlc[]): Promise<PineStrategy> {
  const pine = await loadPine(wasm)
  const result = pine.run({ source, bars: bars(list), intervalMs: HOUR, ticker: 'T', tick: 0.01 })
  if (!result.ok || !result.strategy) throw new Error(JSON.stringify(result))
  return result.strategy
}

const head = (extra: string) =>
  `//@version=6\nstrategy("t", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=500${extra})\n`

const netProfit = (strategy: PineStrategy) => strategy.trades.reduce((sum, trade) => sum + trade.profit, 0)

describe('Pine：亏光', () => {
  // 500% 仓位、不查保证金：100 买 50 个，价格到 80 权益正好是 0；脚本平了仓每根都再发开仓单，后面价格涨回去也不许再开。
  const keepEntering = (extra: string) =>
    head(extra) + ['if strategy.position_size == 0', '    strategy.entry("L", strategy.long)', ''].join('\n')

  it('做多满仓跌穿：权益到 0 当场平仓，之后不再开仓，后面涨回来也赚不到', async () => {
    const strategy = await run(keepEntering(', margin_long=0'), [
      ...flat(100, 3),
      [100, 100, 75, 76], // 跌穿：权益在 80 到 0
      [76, 400, 76, 400], // 后面大涨
      [400, 800, 400, 800],
      [800, 800, 800, 800],
    ])
    expect(strategy.ruin).toEqual({ bar: 3, time: 1.7e12 + 3 * HOUR, short: 0 })
    expect(strategy.trades).toHaveLength(1)
    expect(strategy.trades[0]!.exit_price).toBeCloseTo(80, 6)
    expect(strategy.trades[0]!.exit_id).toBe('Ruined')
    expect(strategy.equity.slice(3).every((value) => Math.abs(value ?? 0) < 1e-9)).toBe(true)
    expect(netProfit(strategy)).toBeCloseTo(-1000, 6)
  })

  it('做空满仓翻倍：价格涨一倍权益正好亏光，之后不再开仓', async () => {
    const strategy = await run(
      head(', margin_short=0') +
        ['if strategy.position_size == 0', '    strategy.entry("S", strategy.short)', ''].join('\n') +
        '',
      [...flat(100, 3), [100, 150, 100, 150], [150, 230, 150, 230], [230, 30, 30, 30], [30, 30, 10, 10]],
    )
    // 500% 的空头在价格涨到 120 时已经亏光（1000 + 50 × (100 − 120) = 0）。
    expect(strategy.ruin?.bar).toBe(3)
    expect(strategy.trades).toHaveLength(1)
    expect(strategy.trades[0]!.exit_price).toBeCloseTo(120, 6)
    expect(netProfit(strategy)).toBeCloseTo(-1000, 6)
  })

  it('金字塔加仓亏光：每一笔都开了（不查保证金），亏光以后后面几笔不开', async () => {
    const strategy = await run(
      `//@version=6\nstrategy("t", initial_capital=1000, pyramiding=4, default_qty_type=strategy.percent_of_equity, default_qty_value=200, margin_long=0)\nstrategy.entry("A" + str.tostring(bar_index), strategy.long)\n`,
      [...flat(100, 3), [100, 100, 40, 45], [45, 300, 45, 300], [300, 300, 300, 300], [300, 300, 300, 300]],
    )
    expect(strategy.ruin).not.toBeNull()
    const ruinBar = strategy.ruin!.bar
    expect(strategy.trades.every((trade) => trade.entry_bar <= ruinBar)).toBe(true)
    expect(Math.min(...strategy.equity.map((value) => value ?? 0))).toBeGreaterThanOrEqual(0)
    expect(netProfit(strategy)).toBeGreaterThanOrEqual(-1000 - 1e-6)
  })

  it('亏光以后脚本接着发 entry、order、close_all，一单都不成交', async () => {
    const strategy = await run(
      head(', margin_long=0') +
        [
          'if bar_index > 0',
          '    strategy.entry("L", strategy.long)',
          '    strategy.order("O", strategy.long, 3)',
          '',
        ].join('\n'),
      [...flat(100, 2), [100, 100, 50, 50], [50, 90, 50, 90], [90, 120, 90, 120], [120, 160, 120, 160]],
    )
    expect(strategy.ruin).not.toBeNull()
    const ruinBar = strategy.ruin!.bar
    expect(strategy.trades.every((trade) => trade.entry_bar <= ruinBar)).toBe(true)
    expect(strategy.equity.slice(ruinBar).every((value) => Math.abs(value ?? 0) < 1e-9)).toBe(true)
  })

  it('没亏光的没有 ruin 字段', async () => {
    const strategy = await run(
      head(', margin_long=0') + 'if bar_index == 1\n    strategy.entry("L", strategy.long)\n',
      [...flat(100, 3), [100, 100, 95, 96]],
    )
    expect(strategy.ruin).toBeNull()
  })
})

describe('Pine：保证金', () => {
  it('资金不够的入场单不成交：默认 100% 保证金，500% 仓位一单都开不了', async () => {
    const strategy = await run(head('') + 'if bar_index == 1\n    strategy.entry("L", strategy.long)\n', flat(100, 5))
    expect(strategy.margin).toEqual({ long: 100, short: 100, declared: false })
    expect(strategy.trades).toHaveLength(0)
    expect(strategy.rejected).toHaveLength(1)
    expect(strategy.rejected[0]).toMatchObject({ bar: 1, id: 'L', long: true })
    expect(strategy.rejected[0]!.needed).toBeCloseTo(5000, 6)
    expect(strategy.rejected[0]!.available).toBeCloseTo(1000, 6)
  })

  it('margin_long=0 不检查：同样的单子开了', async () => {
    const strategy = await run(
      head(', margin_long=0') + 'if bar_index == 1\n    strategy.entry("L", strategy.long)\n',
      flat(100, 5),
    )
    expect(strategy.margin).toEqual({ long: 0, short: 100, declared: true })
    expect(strategy.rejected).toHaveLength(0)
    expect(strategy.trades).toHaveLength(1)
    expect(strategy.trades[0]!.quantity).toBeCloseTo(50, 9)
  })

  it('100% 权益的仓位在 100% 保证金下照常开仓', async () => {
    const strategy = await run(
      `//@version=6\nstrategy("t", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)\nif bar_index == 1\n    strategy.entry("L", strategy.long)\n`,
      flat(100, 5),
    )
    expect(strategy.rejected).toHaveLength(0)
    expect(strategy.trades[0]!.quantity).toBeCloseTo(10, 9)
  })

  it('做多 5 倍杠杆跌 2%：按 TradingView 的公式强平 4 倍的缺口，成交表标 Margin call', async () => {
    const strategy = await run(
      head(', margin_long=20') + 'if bar_index == 1\n    strategy.entry("L", strategy.long)\n',
      [...flat(100, 2), [100, 100, 98, 99], [99, 99, 99, 99]],
    )
    // 100 买 50 个，价格到 98：权益 900，市值 4900，要的保证金 980，可用资金 −80，
    // 亏掉 −80 / 0.2 = −400，要还 400 / 98 = 4.0816326… 个（截到 1e-8），乘 4。
    const cover = Math.floor((400 / 98) * 1e8) / 1e8
    const call = strategy.trades.find((trade) => trade.exit_id === 'Margin call')!
    expect(call).toBeDefined()
    expect(call.quantity).toBeCloseTo(cover * 4, 7)
    expect(call.exit_price).toBeCloseTo(98, 9)
    expect(call.exit_bar).toBe(2)
    const left = strategy.trades.find((trade) => trade.exit_id === null)!
    expect(left.quantity).toBeCloseTo(50 - cover * 4, 7)
    expect(strategy.ruin).toBeNull()
  })

  it('跌得更深：4 倍的量超过持仓就全平', async () => {
    const strategy = await run(
      head(', margin_long=20') + 'if bar_index == 1\n    strategy.entry("L", strategy.long)\n',
      [...flat(100, 2), [100, 100, 90, 91], [91, 91, 91, 91]],
    )
    const call = strategy.trades.find((trade) => trade.exit_id === 'Margin call')!
    expect(call.quantity).toBeCloseTo(50, 9)
    expect(strategy.trades.filter((trade) => trade.exit_id === null)).toHaveLength(0)
  })

  it('做空 100% 保证金涨 5%：空头也会被强平', async () => {
    const strategy = await run(
      `//@version=6\nstrategy("t", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)\nif bar_index == 1\n    strategy.entry("S", strategy.short)\n`,
      [...flat(100, 2), [100, 105, 100, 104], [104, 104, 104, 104]],
    )
    // 100 卖 10 个，价格到 105：权益 950，市值 1050，保证金 1050，可用 −100，亏 −100，要还 100 / 105，乘 4。
    const cover = Math.floor((100 / 105) * 1e8) / 1e8
    const call = strategy.trades.find((trade) => trade.exit_id === 'Margin call')!
    expect(call.quantity).toBeCloseTo(cover * 4, 7)
    expect(call.exit_price).toBeCloseTo(105, 9)
  })

  it('金字塔加仓：加的这一笔资金不够就不成交，已有的不动', async () => {
    const strategy = await run(
      `//@version=6\nstrategy("t", initial_capital=1000, pyramiding=3, default_qty_type=strategy.percent_of_equity, default_qty_value=100)\nstrategy.entry("A" + str.tostring(bar_index), strategy.long)\n`,
      flat(100, 5),
    )
    expect(strategy.trades).toHaveLength(1)
    expect(strategy.rejected.length).toBeGreaterThan(0)
    expect(strategy.rejected.every((entry) => entry.bar >= strategy.trades[0]!.entry_bar)).toBe(true)
  })
})
