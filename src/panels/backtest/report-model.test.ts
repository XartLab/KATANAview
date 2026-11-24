// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../connections/research'
import { equityPoints, reportStats } from './report-model'

const trade = (pnl: number, open = false): BacktestTrade => ({
  id: 0,
  side: 'long',
  signal: 0,
  exitSignal: null,
  entryBar: 0,
  entryTime: 0,
  entryPrice: 100,
  exitBar: open ? null : 1,
  exitTime: open ? null : 1,
  exitPrice: open ? null : 100 + pnl,
  quantity: 1,
  commission: 0.5,
  pnl,
  maxRunup: 0,
  maxDrawdown: 0,
  open,
})

describe('策略报告的读数', () => {
  it('已平的交易进净盈亏、胜率、盈亏因子；没平的单列', () => {
    // 已平 +30、−10、+5：净 25，总盈利 35，总亏损 −10，因子 3.5，胜率 2/3；未平 +7。
    const stats = reportStats([trade(30), trade(-10), trade(5), trade(7, true)], [1000, 1030, 1020, 1025], 1000)
    expect(stats).toMatchObject({
      count: 3,
      wins: 2,
      losses: 1,
      netProfit: 25,
      grossProfit: 35,
      grossLoss: -10,
      profitFactor: 3.5,
      openPnl: 7,
      largestWin: 30,
      largestLoss: -10,
      commission: 2,
      finalEquity: 1025,
    })
    expect(stats.winRate).toBeCloseTo(2 / 3, 10)
    expect(stats.totalReturn).toBeCloseTo(0.025, 10)
    // 前高 1030 回到 1020：−10，−10 / 1030。
    expect(stats.maxDrawdown).toBe(-10)
    expect(stats.maxDrawdownPct).toBeCloseTo(-10 / 1030, 10)
  })

  it('没有交易：胜率、平均是空，因子是空', () => {
    const stats = reportStats([], [1000], 1000)
    expect(stats).toMatchObject({ count: 0, winRate: null, avgTrade: null, profitFactor: null, netProfit: 0 })
  })

  it('权益曲线每根一点，回撤离前高', () => {
    expect(equityPoints([1, 2, 3], [1000, 990, 1010], 1000)).toEqual([
      { time: 1, equity: 1000, drawdown: 0 },
      { time: 2, equity: 990, drawdown: -10 },
      { time: 3, equity: 1010, drawdown: 0 },
    ])
  })
})
