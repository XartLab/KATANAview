// SPDX-License-Identifier: AGPL-3.0-only
import { backtestPine } from '../../analysis/pine/study'
import { sweepCell } from '../../analysis/pine/sweep-cell'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { VersionResult } from '../kit/version-curves'

/** 跟图上那份报告同一段行情、同样的参数和成本跑一遍，几版的盈亏才能直接比。 */
export async function tryVersion(
  code: string,
  { pineMarket: feed, pineRun: same }: Pick<StrategyRun, 'pineMarket' | 'pineRun'>,
): Promise<VersionResult | null> {
  if (!feed || !same) return null
  const reply = await backtestPine(code, same.params, feed.bars, feed.tickSize, same.costs, same.market)
  const cell = reply.ok ? sweepCell(reply.strategy) : null
  return reply.ok && cell ? { cell, equity: reply.strategy.equity, capital: reply.strategy.initial_capital } : null
}
