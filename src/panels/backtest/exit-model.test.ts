// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../connections/sources/research'
import { exitOptions, exitSummary } from './exit-model'

const trade = (patch: Partial<BacktestTrade>): BacktestTrade => ({
  id: 0,
  side: 'long',
  signal: 0,
  exitSignal: null,
  entryBar: 0,
  entryTime: 0,
  entryPrice: 10,
  exitBar: 1,
  exitTime: 1,
  exitPrice: 10,
  quantity: 100,
  commission: 0,
  pnl: 0,
  maxRunup: 0,
  maxDrawdown: 0,
  open: false,
  ...patch,
})

describe('出场原因汇总', () => {
  it('按原因数笔数、赢的笔数与净盈亏；未平单列；没有原因字段的（Pine）算信号', () => {
    const summary = exitSummary([
      trade({ exitReason: 'stop-loss', pnl: -50 }),
      trade({ exitReason: 'stop-loss', pnl: -30 }),
      trade({ exitReason: 'take-profit', pnl: 80 }),
      trade({ exitReason: 'max-hold', pnl: 12 }),
      trade({ pnl: 5 }),
      trade({ open: true, exitBar: null, exitPrice: null, pnl: -7 }),
    ])
    expect(summary.rows).toEqual([
      { id: 'signal', trades: 1, wins: 1, pnl: 5 },
      { id: 'stop-loss', trades: 2, wins: 0, pnl: -80 },
      { id: 'take-profit', trades: 1, wins: 1, pnl: 80 },
      { id: 'max-hold', trades: 1, wins: 1, pnl: 12 },
      { id: 'open', trades: 1, wins: 0, pnl: -7 },
    ])
  })

  it('顺延：按原因数笔数，比原定价多卖少卖的金额 = (成交价 − 原定价) × 数量', () => {
    const { deferred } = exitSummary([
      // 止损线 9.5，跌停封死后次日开盘 8.6 卖：少卖 0.9 × 100。
      trade({ exitReason: 'stop-loss', exitDeferred: 'limit-down', exitIntended: 9.5, exitPrice: 8.6 }),
      // T+1 当天到线，次日开盘 9.7 卖：比线价多卖 0.2 × 200。
      trade({ exitReason: 'stop-loss', exitDeferred: 't1', exitIntended: 9.5, exitPrice: 9.7, quantity: 200 }),
      trade({ exitReason: 'signal' }),
    ])
    expect(deferred.trades).toBe(2)
    expect(deferred.limitDown).toBe(1)
    expect(deferred.t1).toBe(1)
    expect(deferred.impact).toBeCloseTo(-90 + 40, 9)
  })
})

describe('面板设置 → 离场规则', () => {
  it('0 是关、滑点 -1 是按脚本；持有天数取整', () => {
    expect(exitOptions({})).toEqual({
      exits: { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: null },
      slippageTicks: null,
    })
    expect(exitOptions({ stopLoss: 5, takeProfit: 0, maxHold: 3.4, slippage: 2 })).toEqual({
      exits: { stopLossPercent: 5, takeProfitPercent: null, maxHoldDays: 3 },
      slippageTicks: 2,
    })
    expect(exitOptions({ slippage: 0 }).slippageTicks).toBe(0)
    expect(exitOptions({ slippage: -1 }).slippageTicks).toBeNull()
  })
})
