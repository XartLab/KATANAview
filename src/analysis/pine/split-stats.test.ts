// SPDX-License-Identifier: AGPL-3.0-only
import type { PineSeries, PineStrategy } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { clipPineSeries, pineSplitStats, type PineSplitOptions } from './split-stats'

const DAY = 86_400_000
const START = Date.UTC(2026, 0, 1)

const strategy = (
  equity: (number | null)[],
  trades: Partial<PineStrategy['trades'][number]>[] = [],
  initialCapital = 10_000,
): PineStrategy => ({
  initial_capital: initialCapital,
  trades: trades.map((trade, index) => ({
    id: index,
    entry_id: 'L',
    entry_sequence: index,
    entry_point: [trade.entry_bar ?? 0, 0],
    exit_point: trade.exit_bar === null ? null : [trade.exit_bar ?? 1, 0],
    exit_id: trade.exit_bar === null ? null : 'Close entry(s) order L',
    long: true,
    quantity: 1,
    entry_bar: trade.entry_bar ?? 0,
    entry_time: START + (trade.entry_bar ?? 0) * DAY,
    entry_price: 100,
    exit_bar: trade.exit_bar === undefined ? 1 : trade.exit_bar,
    exit_time: trade.exit_bar === null ? null : START + (trade.exit_bar ?? 1) * DAY,
    exit_price: trade.exit_bar === null ? null : 100 + (trade.profit ?? 0),
    commission: trade.commission ?? 0,
    profit: trade.profit ?? 0,
    max_runup: 0,
    max_drawdown: 0,
  })),
  closed: trades.filter((trade) => trade.exit_bar !== null).length,
  equity,
  open_profit: 0,
  margin: { long: 100, short: 100, declared: false },
  ruin: null,
  rejected: [],
})

describe('Pine 样本内外分段读数', () => {
  const times = Array.from({ length: 10 }, (_, index) => START + index * DAY)
  const options: PineSplitOptions = {
    split: 7,
    perYear: { inSample: 365, whole: 365 },
    riskFreePercent: 2,
    daily: true,
  }

  it('G1-G3：样本内与样本外盈亏相加等于整段，跨切分点的交易计入平仓段，样本外回撤从切分点权益重起前高', () => {
    const wholeEq = [10_000, 10_500, 10_200, 10_600, 10_400, 10_800, 11_000, 10_900, 10_700, 11_200]
    const inEq = wholeEq.slice(0, 7)
    const trades = [
      { entry_bar: 1, exit_bar: 3, profit: 600 },
      { entry_bar: 5, exit_bar: 8, profit: 200 },
      { entry_bar: 8, exit_bar: 9, profit: 400 },
    ]
    const inTrades = [
      { entry_bar: 1, exit_bar: 3, profit: 600 },
      { entry_bar: 5, exit_bar: null, profit: 400 },
    ]
    const stats = pineSplitStats(strategy(wholeEq, trades), strategy(inEq, inTrades), times, options)
    expect(stats.whole.profit).toBeCloseTo(stats.inSample.profit + stats.outSample.profit, 8)
    expect(stats.inSample.trades).toBe(1)
    expect(stats.outSample.trades).toBe(2)
    expect(stats.whole.trades).toBe(3)
    // 样本外切分前权益是 11_000，样本外最低 10_700，回撤 -300（不沿用样本内更早的谷或峰）
    expect(stats.outSample.maxDrawdown).toBe(-300)
    expect(stats.outSample.maxDrawdownRate).toBeCloseTo(-300 / 11_000, 10)
  })

  it('样本外改动或出现 null 权益不影响样本内读数', () => {
    const inEq = [10_000, 10_100, 10_250, 10_150, 10_300, 10_400, 10_500]
    const inRun = strategy(inEq, [{ entry_bar: 1, exit_bar: 4, profit: 300 }])
    const calm = pineSplitStats(strategy([...inEq, 10_600, 10_700, 10_800]), inRun, times, options)
    const shock = pineSplitStats(strategy([...inEq, null, 2_000, 50_000]), inRun, times, options)
    expect(shock.inSample).toEqual(calm.inSample)
    expect(shock.outSample.profit).toBe(50_000 - 10_500)
  })

  it('clipPineSeries 截断收盘晚于样本内截止时刻的外部品种 K 线', () => {
    const series: PineSeries[] = [
      {
        symbol: 'ETHUSDT',
        interval: 86_400,
        bars: [
          [START, 1, 2, 1, 2, 10, START + DAY],
          [START + DAY, 2, 3, 2, 3, 10, START + 2 * DAY],
          [START + 2 * DAY, 3, 4, 3, 4, 10, START + 3 * DAY],
        ],
      },
      { symbol: 'MISSING', interval: 86_400, bars: null },
    ]
    const clipped = clipPineSeries(series, START + 2 * DAY)
    expect(clipped[0]!.bars).toHaveLength(2)
    expect(clipped[0]!.bars!.map((bar) => bar[6])).toEqual([START + DAY, START + 2 * DAY])
    expect(clipped[1]!.bars).toBeNull()
  })
})
