// SPDX-License-Identifier: AGPL-3.0-only
import type { PineStrategy } from '@katanaview/pine-wasm'
import type { SweepCell } from './protocol'

/** 一组参数的几个数，口径同报告的「净利润」：只算已平仓。 */
export function sweepCell(strategy: PineStrategy | null | undefined): SweepCell | null {
  if (!strategy) return null
  let net = 0
  let peak = 0
  let drawdown = 0
  let trades = 0
  for (const trade of strategy.trades) {
    if (trade.exit_bar === null) continue
    trades++
    net += trade.profit
    peak = Math.max(peak, net)
    drawdown = Math.min(drawdown, net - peak)
  }
  return { net, trades, drawdown }
}
