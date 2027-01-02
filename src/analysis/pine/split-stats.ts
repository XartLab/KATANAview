// SPDX-License-Identifier: AGPL-3.0-only
import {
  segmentStats,
  type SegmentBasis,
  type SegmentStats,
  type StatsTrade,
} from '@katanaview/market/backtest-stats'
import type { PineSeries, PineStrategy } from '@katanaview/pine-wasm'

// 参数优化（#3987）给 Pine 算样本内、样本外、整段三段读数，口径同 packages/service/src/research/split-stats.ts（决策记录 0065）。
// 只引 @katanaview/market/backtest-stats（纯函数，不碰 React/Lingui），供 pine-worker.ts 直接在 Worker 里算。

export type PineSplitOptions = Omit<SegmentBasis, 'perYear'> & {
  split: number
  /** 一年几期，按品种的交易日历。样本内按它自己最后那年。 */
  perYear: { inSample: number; whole: number }
}

export type PineSplitStats = {
  whole: SegmentStats
  inSample: SegmentStats
  outSample: SegmentStats
}

/** 样本内截断 request.security 的外部品种 K 线：只留收盘时刻 ≤ cutoff 的柱，避免看到样本外。 */
export function clipPineSeries(series: readonly PineSeries[], cutoff: number): PineSeries[] {
  return series.map((item) => ({
    ...item,
    bars: item.bars ? item.bars.filter((bar) => bar[6] <= cutoff) : null,
  }))
}

function toSegment(
  strategy: PineStrategy,
  times: readonly number[],
  from: number,
  to: number,
  basis: SegmentBasis,
): SegmentStats {
  let last = strategy.initial_capital
  const equity = strategy.equity.map((value) => (last = value ?? last))
  const trades: StatsTrade[] = strategy.trades.map((trade) => ({
    pnl: trade.profit,
    commission: trade.commission,
    open: trade.exit_bar === null,
    entryBar: trade.entry_bar,
    exitBar: trade.exit_bar,
  }))
  return segmentStats({ times, equity, trades, initialCapital: strategy.initial_capital }, from, to, basis)
}

/** 一组参数的三段读数：样本内由截断到 split 的独立运行出数，整段与样本外由完整运行出数。 */
export function pineSplitStats(
  wholeStrategy: PineStrategy,
  inSampleStrategy: PineStrategy,
  times: readonly number[],
  { split, perYear, riskFreePercent, daily }: PineSplitOptions,
): PineSplitStats {
  const total = times.length
  return {
    whole: toSegment(wholeStrategy, times, 0, total, { perYear: perYear.whole, riskFreePercent, daily }),
    inSample: toSegment(inSampleStrategy, times.slice(0, split), 0, split, {
      perYear: perYear.inSample,
      riskFreePercent,
      daily,
    }),
    outSample: toSegment(wholeStrategy, times, split, total, { perYear: perYear.whole, riskFreePercent, daily }),
  }
}
