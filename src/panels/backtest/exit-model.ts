// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestExitReason, BacktestExits, BacktestTrade } from '../../connections/sources/research'
import type { Settings } from '../kit/types'

// 回测的离场规则与出场原因汇总（#3039）。规则在执行包 strategy-sim.ts 的 X1–X5；这里只读面板设置、按原因数交易。

/** 面板设置里「关」的写法。 */
export const EXIT_OFF = 0

const positive = (value: unknown): number | null => (typeof value === 'number' && value > 0 ? value : null)

/** 面板设置 → 带给图上策略的离场规则。 */
export function exitOptions(settings: Settings): BacktestExits {
  const hold = positive(settings.maxHold)
  return {
    stopLossPercent: positive(settings.stopLoss),
    takeProfitPercent: positive(settings.takeProfit),
    maxHoldDays: hold === null ? null : Math.round(hold),
  }
}

export type ExitRowId = BacktestExitReason | 'open' | 'unknown'

export type ExitRow = {
  id: ExitRowId
  trades: number
  wins: number
  /** 净盈亏之和（已扣手续费；未平的按最后一根收盘价）。 */
  pnl: number
}

export type ExitSummary = {
  /** 不把未报告原因的平仓归入信号。 */
  rows: ExitRow[]
  /** 出场被推迟过的：笔数、各原因几笔，以及比原定价多卖（正）或少卖（负）的金额（多头：(成交价 − 原定价) × 数量）。 */
  deferred: { trades: number; limitDown: number; t1: number; impact: number }
}

const ORDER: readonly ExitRowId[] = [
  'signal',
  'stop-loss',
  'take-profit',
  'max-hold',
  'ruined',
  'margin-call',
  'unknown',
  'open',
]

export function exitSummary(trades: readonly BacktestTrade[]): ExitSummary {
  const rows = new Map<ExitRowId, ExitRow>(ORDER.map((id) => [id, { id, trades: 0, wins: 0, pnl: 0 }]))
  const deferred = { trades: 0, limitDown: 0, t1: 0, impact: 0 }
  for (const trade of trades) {
    const id: ExitRowId = trade.open ? 'open' : (trade.exitReason ?? 'unknown')
    const row = rows.get(id)!
    row.trades += 1
    row.pnl += trade.pnl
    if (trade.pnl > 0) row.wins += 1
    if (trade.open || !trade.exitDeferred) continue
    deferred.trades += 1
    if (trade.exitDeferred === 'limit-down') deferred.limitDown += 1
    else deferred.t1 += 1
    if (trade.exitIntended != null && trade.exitPrice !== null) {
      const sign = trade.side === 'long' ? 1 : -1
      deferred.impact += sign * (trade.exitPrice - trade.exitIntended) * trade.quantity
    }
  }
  return {
    rows: [...rows.values()].filter((row) => row.trades > 0 || !['ruined', 'margin-call', 'unknown'].includes(row.id)),
    deferred,
  }
}
