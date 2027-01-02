// SPDX-License-Identifier: AGPL-3.0-only
import type { PineStrategy, PineStrategyTrade } from '@katanaview/pine-wasm'
import type { SweepCell, SweepSlice } from './protocol'

function tally(trades: readonly PineStrategyTrade[]): SweepSlice {
  let net = 0
  let peak = 0
  let drawdown = 0
  for (const trade of trades) {
    net += trade.profit
    peak = Math.max(peak, net)
    drawdown = Math.min(drawdown, net - peak)
  }
  return { net, trades: trades.length, drawdown }
}

/** 一组参数的几个数，口径同报告的「净利润」：只算已平仓。传入 splitBar 时顺带按中点分成前后两半段。 */
export function sweepCell(strategy: PineStrategy | null | undefined, splitBar?: number): SweepCell | null {
  if (!strategy) return null
  const closed = strategy.trades.filter((trade) => trade.exit_bar !== null)
  const full = tally(closed)
  if (splitBar === undefined || splitBar <= 0) return full
  const first = tally(closed.filter((trade) => trade.exit_bar! < splitBar))
  const second = tally(closed.filter((trade) => trade.exit_bar! >= splitBar))
  return { ...full, first, second }
}
