// SPDX-License-Identifier: AGPL-3.0-only
import type { TrialBars } from '@katanaview/market/backtest-exit-trial'
import type { BacktestRequest } from '../../connections/sources/research'

// 止损止盈试算要的 K 线：只取开高低三列，按回测发出去的那一份（交易的进出场下标就是这份 K 线的下标）。
// Pine 路径没有发给服务的请求，没有这份 K 线，页面写明做不了，不拿别的数据顶替。
export function trialBars(request: Pick<BacktestRequest, 'bars'> | undefined): TrialBars | null {
  if (!request || request.bars.length === 0) return null
  return {
    open: Float64Array.from(request.bars, (bar) => bar.open),
    high: Float64Array.from(request.bars, (bar) => bar.high),
    low: Float64Array.from(request.bars, (bar) => bar.low),
  }
}

/** 面板里数字框 0 是「关」。 */
export const ruleOf = (unit: 'percent' | 'money', value: number) => ({ unit, value: value > 0 ? value : null }) as const
