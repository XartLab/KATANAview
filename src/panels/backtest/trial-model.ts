// SPDX-License-Identifier: AGPL-3.0-only
import type { TrialBars } from '@katanaview/market/backtest-exit-trial'
import type { StrategyRun } from '../kit/order/strategy-runs'

// 用产生这份报告的行情，进出场下标与原始 K 线一一对应。
export function trialBars(request: StrategyRun['request'] | StrategyRun['pineMarket']): TrialBars | null {
  if (!request || request.bars.length === 0) return null
  return {
    open: Float64Array.from(request.bars, (bar) => bar.open),
    high: Float64Array.from(request.bars, (bar) => bar.high),
    low: Float64Array.from(request.bars, (bar) => bar.low),
    close: Float64Array.from(request.bars, (bar) => bar.close),
  }
}

/** 面板里数字框 0 是「关」。 */
export const ruleOf = (unit: 'percent' | 'money', value: number) => ({ unit, value: value > 0 ? value : null }) as const
