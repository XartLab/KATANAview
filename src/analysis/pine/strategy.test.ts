// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { reportStats } from '@katanaview/market/backtest-stats'
import { toBacktest } from './strategy'
import { withPineCosts } from './costs'

// 手算得出的策略：每 6 根（第 2 根收盘后）进多，第 5 根收盘后平；市价单在下一根开盘成交。
// 开盘价 100 + i，收盘 = 开盘 + 0.5，一共 30 根（序号 0..29）。进场成交在 3、9、15、21、27，出场成交在 6、12、18、24；
// 第 5 笔进场（序号 27，价 127）没等到出场（出场信号在最后一根 29，成交要到不存在的第 30 根）。
// 所以：已平 4 笔，每笔 +3（数量 1、无手续费、无滑点），净盈亏 12；没平 1 笔，按最后收盘 129.5 估 +2.5；期末权益 1000 + 12 + 2.5。
const SOURCE = [
  '//@version=6',
  'strategy("手算", overlay=true, initial_capital=1000)',
  'if bar_index % 6 == 2',
  '    strategy.entry("L", strategy.long)',
  'if bar_index % 6 == 5',
  '    strategy.close("L")',
  '',
].join('\n')

const bars = new Float64Array(30 * 6)
for (let index = 0; index < 30; index++)
  bars.set([1.7e12 + index * 60_000, 100 + index, 101 + index, 99 + index, 100.5 + index, 10], index * 6)

describe('Pine 策略回测', () => {
  it('回测副本单独覆盖本金和每单费用，脚本原值不变', async () => {
    const pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
    const run = (source: string) => {
      const out = pine.run({ source, bars, intervalMs: 60_000, ticker: 'T', tick: 0.01 })
      if (!out.ok || !out.strategy) throw new Error(JSON.stringify(out))
      return out.strategy
    }
    const edited = run(withPineCosts(SOURCE, { capital: 2000, commission: 12, mode: 'cash_per_order' }))
    expect(edited.initial_capital).toBe(2000)
    expect(edited.trades[0]).toMatchObject({ commission: 24, profit: -21 })
    expect(run(SOURCE).initial_capital).toBe(1000)
  })
  it('引擎的成交与权益对得上手算的数，并译成策略报告的形状', async () => {
    const pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
    const run = pine.run({ source: SOURCE, bars, intervalMs: 60_000, ticker: 'T', tick: 0.01 })
    if (!run.ok || !run.strategy) throw new Error(JSON.stringify(run))
    const { result, signals } = toBacktest(run.strategy)

    expect(result.trades.filter((trade) => !trade.open)).toHaveLength(4)
    expect(result.trades.filter((trade) => trade.open)).toHaveLength(1)
    expect(result.trades.slice(0, 4).map((trade) => trade.pnl)).toEqual([3, 3, 3, 3])
    expect(result.trades[0]?.exitReason).toBe('signal')
    expect(result.trades.slice(0, 4).map((trade) => trade.entryBar)).toEqual([3, 9, 15, 21])
    expect(result.trades[4]).toMatchObject({ open: true, entryBar: 27, entryPrice: 127, exitBar: null, pnl: 2.5 })
    expect(signals).toEqual(['L'])
    expect(result.fills).toHaveLength(9)
    expect(result.fills.map((fill) => fill.role).slice(0, 4)).toEqual(['entry', 'exit', 'entry', 'exit'])
    expect(result.equity).toHaveLength(30)
    expect(result.equity.at(-1)).toBeCloseTo(1014.5, 9)

    // 报告读数（面板用的 reportStats）：4 笔已平，净盈亏 12，期末权益 1014.5。
    const stats = reportStats(result.trades, result.equity, 1000)
    expect(stats).toMatchObject({ count: 4, wins: 4, netProfit: 12, finalEquity: 1014.5 })
    expect(stats.openPnl).toBeCloseTo(2.5, 9)
  })
  it('保证金与亏光：强平、亏光记成出场原因，没成交的入场记成资金不够，亏光交 ruined', async () => {
    const pine = await loadPine(readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
    const list = new Float64Array(8 * 6)
    const closes = [100, 100, 100, 76, 400, 800, 800, 800]
    closes.forEach((close, index) => {
      const open = index === 0 ? 100 : closes[index - 1]!
      const low = index === 3 ? 75 : Math.min(open, close)
      list.set([1.7e12 + index * 3_600_000, open, Math.max(open, close), low, close, 10], index * 6)
    })
    const source = (margin: string) =>
      [
        '//@version=6',
        `strategy("亏光", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=500${margin})`,
        'if strategy.position_size == 0',
        '    strategy.entry("L", strategy.long)',
        '',
      ].join('\n')
    const run = (margin: string) => {
      const out = pine.run({ source: source(margin), bars: list, intervalMs: 3_600_000, ticker: 'T', tick: 0.01 })
      if (!out.ok || !out.strategy) throw new Error(JSON.stringify(out))
      return toBacktest(out.strategy)
    }

    const ruined = run(', margin_long=0').result
    expect(ruined.ruined).toEqual({ bar: 3, short: 0 })
    expect(ruined.trades).toHaveLength(1)
    expect(ruined.trades[0]).toMatchObject({
      exitReason: 'ruined',
      exitPrice: expect.closeTo(80, 6),
      pnl: expect.closeTo(-1000, 6),
    })
    expect(ruined.equity.slice(3).every((value) => Math.abs(value) < 1e-9)).toBe(true)
    expect(ruined.margin).toEqual({ long: 0, short: 100, declared: true })

    // 默认 100%：500% 的仓位一单都开不了，记成「现金不够」，没有成交也没有亏光。
    const refused = run('').result
    expect(refused.trades).toHaveLength(0)
    expect(refused.skipped.length).toBeGreaterThan(0)
    expect(refused.skipped.every((skip) => skip.reason === 'no-cash')).toBe(true)
    expect(refused.ruined).toBeUndefined()
    expect(refused.margin).toEqual({ long: 100, short: 100, declared: false })

    // 5 倍杠杆跌 2% 以上：强平的那一笔写 Margin call。
    list.set([1.7e12 + 3 * 3_600_000, 100, 100, 98, 99, 10], 3 * 6)
    const called = run(', margin_long=20').result
    expect(called.trades.find((trade) => trade.exitReason === 'margin-call')).toMatchObject({ exitPrice: 98 })
    expect(called.ruined).toBeUndefined()
  })
})
