// SPDX-License-Identifier: AGPL-3.0-only
import { runSplit, type BacktestSettings } from '@katanaview/execution/backtest'
import type { StrategyBar, StrategyIntentInput } from '@katanaview/execution/strategy'
import { segmentStats, type SegmentBasis } from '@katanaview/market/backtest-stats'
import type { RunStats } from './script-runner.ts'

export type StatsOptions = Omit<SegmentBasis, 'perYear'> & {
  split: number
  /** 一年几期，按品种的交易日历。两段分开给：A 股每年开市的天数不同，样本内按它自己最后那年。 */
  perYear: { inSample: number; whole: number }
  /** false：整段和样本外不算资金费，样本内照算（同一批里有的组整段缺历史）。 */
  wholeFunding?: boolean
}

/** 一组参数的三段读数（决策记录 0065）：样本内单独跑，样本外从整段里切。 */
export function splitStats(
  bars: readonly StrategyBar[],
  intentsOf: (count: number) => readonly StrategyIntentInput[],
  settings: BacktestSettings,
  { split, perYear, wholeFunding, ...rest }: StatsOptions,
): Omit<RunStats, 'ms'> {
  const run = runSplit(bars, intentsOf, settings, split, wholeFunding)
  const { initialCapital } = settings
  const stats = (part: 'inSample' | 'whole', from: number, to: number) =>
    segmentStats({ times: bars.slice(0, to).map((bar) => bar.time), initialCapital, ...run[part] }, from, to, {
      ...rest,
      perYear: perYear[part],
    })
  const missing = (['inSample', 'whole'] as const).find((part) => run[part].funding?.kind === 'missing')
  return {
    whole: stats('whole', 0, bars.length),
    inSample: stats('inSample', 0, split),
    outSample: stats('whole', split, bars.length),
    ...(missing ? { fundingShort: missing } : {}),
  }
}
