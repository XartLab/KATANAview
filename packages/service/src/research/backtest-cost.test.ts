// SPDX-License-Identifier: AGPL-3.0-only
import { netRebalance } from '@katanaview/execution/net-rebalance'
import { simulateStrategy, type StrategyIntentInput, type StrategySettings } from '@katanaview/execution/strategy'
import { costView, type CostLevel } from '@katanaview/market/backtest-cost'
import { describe, expect, it } from 'vite-plus/test'

// 成本拨杆（#1105）拖动时在界面里改账（市场包 backtest-cost），松手后由这里的撮合重跑：两边要对得上。

const HOUR = 3_600_000
const opens = [100, 101, 105, 110, 108, 103, 99, 104, 109, 107, 101, 100]
const bars = opens.map((open, index) => ({
  time: index * HOUR,
  open,
  high: open + 2,
  low: open - 2,
  close: open + (index % 3) - 1,
  volume: 100_000,
}))
const enter = (bar: number, qty: number, direction: 1 | -1 = 1): StrategyIntentInput => ({
  bar,
  kind: 'entry',
  signal: 0,
  direction,
  qty,
})
const close = (bar: number): StrategyIntentInput => ({ bar, kind: 'close', signal: 0 })

// 数量写死，所以换成本不会换数量，估算该跟重跑分毫不差。第 3、5 根是同向调仓（先平再开）。
const intents = [enter(0, 3), close(2), enter(2, 5), close(4), enter(4, 2), close(6), enter(7, 4, -1), close(9)]
const run = (cost: CostLevel, takeProfitPercent: number | null = null) => {
  const settings: StrategySettings = {
    initialCapital: 10_000,
    commissionPercent: cost.commission,
    slippageTicks: cost.slippage,
    tickSize: '0.01',
    qtyStep: '0',
    qtyType: 'fixed',
    qtyValue: 1,
    ...(takeProfitPercent === null ? {} : { exits: { stopLossPercent: null, takeProfitPercent, maxHoldDays: null } }),
  }
  return netRebalance(bars, simulateStrategy(bars, intents, settings), settings, intents)
}
const NONE = { commission: 0, slippage: 0 }
const view = (was: CostLevel, now: CostLevel, takeProfit: number | null = null) =>
  costView(run(was, takeProfit), { initialCapital: 10_000, tick: 0.01, was, now, funding: null })

describe('换一档成本', () => {
  const agree = (was: CostLevel, now: CostLevel, takeProfit: number | null) => {
    const got = view(was, now, takeProfit)
    const want = run(now, takeProfit)
    got.equity.forEach((value, index) => expect(value).toBeCloseTo(want.equity[index]!, 6))
    got.trades.forEach((trade, index) => expect(trade.pnl).toBeCloseTo(want.trades[index]!.pnl, 6))
    expect(got.commission).toBeCloseTo(want.costs.commission, 6)
    expect(got.slippage).toBeCloseTo(want.costs.slippage, 6)
    expect(got.net).toBeCloseTo(want.equity.at(-1)! - 10_000, 6)
    return got
  }

  it('估算跟带着新成本重跑一致，已经计的不扣两次', () => {
    const levels = [NONE, { commission: 0.05, slippage: 0 }, { commission: 0.02, slippage: 7 }]
    for (const was of levels)
      for (const now of levels)
        expect(agree(was, now, null).grossEquity.at(-1)).toBeCloseTo(run(NONE).equity.at(-1)!, 6)
  })

  // 止盈价跟着进场价走，换滑点会换止盈价，所以这里滑点不变，只换手续费。
  it('止盈是挂单成交，不算滑点', () => {
    const was = { commission: 0.02, slippage: 7 }
    expect(run(was, 3).fills.some((fill) => fill.maker)).toBe(true)
    agree(was, { ...was, commission: 0.05 }, 3)
  })

  it('同向调仓只按差额算成交额：3 → 5 → 2 不是全平再全开', () => {
    const { turnover } = view(NONE, NONE)
    expect(turnover).toBeCloseTo(3 * 101 + 2 * 110 + 3 * 103 + 2 * 104 + 4 * (109 + 101), 0)
  })

  it('把平衡点当手续费再跑一遍，净盈亏是 0', () => {
    const { breakEven, verdict } = view(NONE, { commission: 0.05, slippage: 3 })
    expect(verdict).toBe('ok')
    const at = { commission: breakEven! / 100, slippage: 0 }
    expect(run(at).equity.at(-1)! - 10_000).toBeCloseTo(0, 6)
  })
})
