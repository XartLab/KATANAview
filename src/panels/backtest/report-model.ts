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

/** 权益曲线的点：每根一点，回撤是离此前高点的距离（≤ 0）。 */
export function equityPoints(
  times: readonly number[],
  equity: readonly number[],
  initialCapital: number,
  basis: 'amount' | 'rate' = 'amount',
  range?: { start: number; end: number },
) {
  // 分母取截至该根的权益前高，与 reportStats 一致。起始资金非正时整段没有可比的回撤率。
  if (basis === 'rate' && !(initialCapital > 0)) return []
  // 全段从初始资金算。框选和预设窗口的首点就是区间内的第一个前高。
  const start = range?.start ?? 0
  let peak = range ? equity[start]! : initialCapital
  const values = range ? equity.slice(start, range.end) : equity
  return values.map((value, offset) => {
    const index = start + offset
    peak = Math.max(peak, value)
    const drop = value - peak
    const drawdown = basis === 'rate' && peak > 0 ? Math.max(-1, drop / peak) : drop
    return { time: times[index] ?? index, equity: value, drawdown }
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

/** 包着第 index 根的那一段回撤：最近前高、最早谷底、首次收复。这一根就在前高上（回撤为 0）时不属于任何一段。 */
export function drawdownAt(points: readonly { drawdown: number }[], index: number) {
  if (!points[index] || points[index].drawdown === 0) return null
  let peak: number | null = null
  for (let at = index - 1; at >= 0; at--) {
    if (points[at]!.drawdown === 0) {
      peak = at
      break
    }
  }
  let recovered: number | null = null
  for (let at = index + 1; at < points.length; at++) {
    if (points[at]!.drawdown === 0) {
      recovered = at
      break
    }
  }
  let trough = (peak ?? -1) + 1
  for (let at = trough; at < (recovered ?? points.length); at++)
    if (points[at]!.drawdown < points[trough]!.drawdown) trough = at
  return { peak, trough, recovered }
}

/** 点权益图上的某个时刻：取那时持有的那笔（几笔同时持有取最后进场的）；空仓时取离它最近的一笔。 */
export function tradeAtTime(trades: readonly BacktestTrade[], time: number): BacktestTrade | null {
  const held = trades.filter(
    (trade) => trade.entryTime <= time && (trade.open || (trade.exitTime ?? -Infinity) >= time),
  )
  if (held.length) return held.reduce((latest, trade) => (trade.entryTime >= latest.entryTime ? trade : latest))
  let nearest: BacktestTrade | null = null
  let gap = Infinity
  for (const trade of trades) {
    const away = Math.min(Math.abs(trade.entryTime - time), Math.abs((trade.exitTime ?? trade.entryTime) - time))
    if (away < gap) {
      gap = away
      nearest = trade
    }
  }
  return nearest
}
