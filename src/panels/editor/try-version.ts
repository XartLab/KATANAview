// SPDX-License-Identifier: AGPL-3.0-only
import { backtestPine } from '../../analysis/pine/study'
import { sweepCell } from '../../analysis/pine/sweep-cell'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { VersionResult } from './version-curves'

/** 跟图上那份报告同一段行情、同一套成本跑一遍，几版的盈亏才能直接比。 */
export async function tryVersion(code: string, run: StrategyRun): Promise<VersionResult | null> {
  const { pineMarket: market, costs } = run
  if (!market) return null
  const reply = await backtestPine(code, {}, market.bars, market.tickSize, {
    capital: run.initialCapital,
    ...(costs?.fixed
      ? { mode: costs.fixed.mode, commission: costs.fixed.amount }
      : costs?.commission == null || costs.commissionFrom === 'script'
        ? {}
        : { commission: costs.commission }),
    ...(costs?.slippage == null || costs.slippageFrom === 'script' ? {} : { slippage: costs.slippage }),
  })
  const cell = reply.ok ? sweepCell(reply.strategy) : null
  return reply.ok && cell ? { cell, equity: reply.strategy.equity, capital: reply.strategy.initial_capital } : null
}
