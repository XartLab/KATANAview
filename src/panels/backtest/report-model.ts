// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import type { BacktestTrade } from '../../connections/sources/research'
import { symbolLabel, type StrategyRun } from '../kit/order/strategy-runs'

// 策略报告的读数（M3，#1993）：从服务交回的交易与每根权益算。指标的口径照 KatanaUI StrategyReport 的 strategy-report-model.ts
// （KatanaUI #35、#42：净盈亏、总盈利、总亏损、盈亏因子、胜率、最大回撤……），应用依赖的 KatanaUI v0.2.0 里还没有这个件，
// 先在应用侧算这几项；KatanaUI 发版后整页换成 StrategyReport（交易的形状已经照它的 ReportTrade）。
// 已平的交易才进净盈亏与胜率（同 TradingView 策略测试器的 Net Profit）；没平的那笔单列「未平盈亏」。

/**
 * 报告标题：「策略显示名 · 品种名称」，如「均线交叉 · 宁德时代」（#2271）。策略名是内置示例在指标库里的中文显示名，
 * 没有就用脚本声明的标题；品种是目录里的简称，没有简称（加密）或目录没到时是显示代码，不显示内部 id。
 */
export const reportTitle = (
  run: Pick<StrategyRun, 'title' | 'titleMessage' | 'symbol' | 'symbolName'>,
  translate: (message: MessageDescriptor) => string,
): string =>
  `${run.titleMessage ? translate(run.titleMessage) : run.title} · ${symbolLabel(run.symbol, run.symbolName)}`

export type ReportStats = {
  count: number
  wins: number
  losses: number
  netProfit: number
  grossProfit: number
  /** ≤ 0。 */
  grossLoss: number
  /** 总盈利 / |总亏损|；没有亏损是 null。 */
  profitFactor: number | null
  /** 净盈亏 / 初始资金。 */
  totalReturn: number
  /** 盈利笔数 / 总笔数，没有交易是 null。 */
  winRate: number | null
  /** 每笔平均净盈亏，没有交易是 null。 */
  avgTrade: number | null
  largestWin: number
  largestLoss: number
  commission: number
  /** 权益从前高回落的最大金额（≤ 0）与占前高的比例。 */
  maxDrawdown: number
  maxDrawdownPct: number
  openPnl: number
  finalEquity: number
}

export function reportStats(
  trades: readonly BacktestTrade[],
  equity: readonly number[],
  initialCapital: number,
): ReportStats {
  const closed = trades.filter((trade) => !trade.open)
  const wins = closed.filter((trade) => trade.pnl > 0)
  const losses = closed.filter((trade) => trade.pnl < 0)
  const sum = (list: readonly BacktestTrade[]) => list.reduce((total, trade) => total + trade.pnl, 0)
  const grossProfit = sum(wins)
  const grossLoss = sum(losses)
  const netProfit = sum(closed)
  let peak = initialCapital
  let maxDrawdown = 0
  let maxDrawdownPct = 0
  for (const value of equity) {
    peak = Math.max(peak, value)
    const drop = value - peak
    if (drop < maxDrawdown) maxDrawdown = drop
    if (peak > 0 && drop / peak < maxDrawdownPct) maxDrawdownPct = drop / peak
  }
  return {
    count: closed.length,
    wins: wins.length,
    losses: losses.length,
    netProfit,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss < 0 ? grossProfit / -grossLoss : null,
    totalReturn: netProfit / initialCapital,
    winRate: closed.length > 0 ? wins.length / closed.length : null,
    avgTrade: closed.length > 0 ? netProfit / closed.length : null,
    largestWin: wins.reduce((best, trade) => Math.max(best, trade.pnl), 0),
    largestLoss: losses.reduce((worst, trade) => Math.min(worst, trade.pnl), 0),
    commission: trades.reduce((total, trade) => total + trade.commission, 0),
    maxDrawdown,
    maxDrawdownPct,
    openPnl: sum(trades.filter((trade) => trade.open)),
    finalEquity: equity.at(-1) ?? initialCapital,
  }
}

/** 权益曲线的点：每根一点，回撤是离此前高点的距离（≤ 0）。 */
export function equityPoints(times: readonly number[], equity: readonly number[], initialCapital: number) {
  let peak = initialCapital
  return equity.map((value, index) => {
    peak = Math.max(peak, value)
    return { time: times[index] ?? index, equity: value, drawdown: value - peak }
  })
}
