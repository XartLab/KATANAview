// SPDX-License-Identifier: AGPL-3.0-only
import type { ReportTrade } from '@katana-ui/react/blocks'
import type { MessageDescriptor } from '@lingui/core'
import type { BacktestTrade } from '../../connections/sources/research'
import { zonedClock } from '../../time/clock'
import type { DisplayZone } from '../../time/zone'
import { symbolLabel, type StrategyRun } from '../kit/order/strategy-runs'
import type { TradeFocus } from '../kit/order/trade-focus'

/** 重跑可能复用交易编号，也可能补上原先未平仓的出场信息。 */
export function focusedTrade(
  run: Pick<StrategyRun, 'key' | 'symbol' | 'configKey'>,
  trades: readonly BacktestTrade[],
  focus: Pick<TradeFocus, 'runKey' | 'symbol' | 'trade' | 'configKey'> | null,
) {
  if (focus?.runKey !== run.key || focus.symbol !== run.symbol || focus.configKey !== run.configKey) return undefined
  return trades.find((trade) => trade.id === focus.trade.id && trade.entryTime === focus.trade.entryTime)
}

// #2997，KatanaUI StrategyReport 只接受有完整出场时间与价格的平仓。服务的 pnl 已扣费。
// 未平和缺出场信息的原始记录仍在交易列表和四段 CSV 里。
function isClosed(trade: BacktestTrade): trade is BacktestTrade & { exitTime: number; exitPrice: number } {
  return !trade.open && trade.exitTime !== null && trade.exitPrice !== null
}

type TradingHour = { pnl: number; trades: BacktestTrade[] }

/** 持仓与选中的 K 线区间相交。按两端的柱时刻比较，含在首根平仓和在末根开仓。 */
export function overlappingTrades(trades: readonly BacktestTrade[], from: number, to: number) {
  return trades.filter(
    (trade) => trade.entryTime <= to && (trade.open || (trade.exitTime !== null && trade.exitTime >= from)),
  )
}

/** #3131：周一到周日，按显示时区的进场小时归组。保留原交易供图表定位和回放。 */
export function tradingHours(trades: readonly BacktestTrade[], zone: DisplayZone) {
  const clock = zonedClock(zone)
  const week = Array.from({ length: 7 }, () => Array<TradingHour | null>(24).fill(null))
  for (const trade of trades) {
    if (!isClosed(trade)) continue
    const { weekday, hour } = clock.parts(trade.entryTime)
    const cell: TradingHour = (week[weekday]![hour] ??= { pnl: 0, trades: [] })
    cell.pnl += trade.pnl
    cell.trades.push(trade)
  }
  return week
}

export function closedTrades(
  trades: readonly BacktestTrade[],
  signals: readonly string[],
  closeLabel: string,
): ReportTrade[] {
  const signal = (index: number | null) => (index === null ? closeLabel : (signals[index] ?? `#${index}`))
  return trades.flatMap((trade) => {
    if (!isClosed(trade)) return []
    return [
      {
        id: String(trade.id),
        side: trade.side,
        entryTime: trade.entryTime,
        exitTime: trade.exitTime,
        entryPrice: trade.entryPrice,
        exitPrice: trade.exitPrice,
        quantity: trade.quantity,
        pnl: trade.pnl,
        maxRunup: trade.maxRunup,
        maxDrawdown: trade.maxDrawdown,
        entrySignal: signal(trade.signal),
        exitSignal: signal(trade.exitSignal),
      },
    ]
  })
}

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
export function equityPoints(
  times: readonly number[],
  equity: readonly number[],
  initialCapital: number,
  basis: 'amount' | 'rate' = 'amount',
) {
  // 分母取截至该根的权益前高，与 reportStats 一致。起始资金非正时整段没有可比的回撤率。
  if (basis === 'rate' && !(initialCapital > 0)) return []
  let peak = initialCapital
  return equity.map((value, index) => {
    peak = Math.max(peak, value)
    const drop = value - peak
    return { time: times[index] ?? index, equity: value, drawdown: basis === 'rate' ? drop / peak : drop }
  })
}

/** 按传入的逐 K 回撤额或回撤率找对应窗口。第一根已经亏损时只知道初始资金，不能给它编一个前高时刻。 */
export function drawdownWindow(points: readonly { drawdown: number }[]) {
  let peak: number | null = null
  let worst: { peak: number | null; trough: number; recovered: number | null } | null = null
  for (const [index, point] of points.entries()) {
    if (point.drawdown === 0) {
      peak = index
      if (worst && worst.recovered === null) worst.recovered = index
    } else if (point.drawdown < (worst ? points[worst.trough]!.drawdown : 0)) {
      worst = { peak, trough: index, recovered: null }
    }
  }
  return worst
}
