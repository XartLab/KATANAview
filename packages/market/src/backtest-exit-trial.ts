// SPDX-License-Identifier: AGPL-3.0-only

// 止损止盈试算（回测面板「止损止盈」页）。照 TradesViz 的 Stop Loss / Profit Target Simulator：
// https://tradesviz.com/blog/stop-loss-profit-target-trade-simulator/（2026-12-27 读）。规则：
//   E1 只用持仓期间每根 K 线的开高低，从进场那根往后逐根走，出场那根不算；
//   E2 一根里止损止盈都碰到，按止损（更差的那个）；
//   E3 开盘就跳空穿过某条线，按那根开盘价成交（进场那根不查：进场就是那根开盘成交的）；
//   E4 都没碰到，沿用实际离场；未平仓的不测，也不当 0 算；
//   E5 费用跟实际那笔一样：费用 = 实际毛利 − 实际净盈亏（含手续费与资金费），被提前打掉的那笔照扣，所以关掉止损止盈时合计等于报告。
// 近似：被提前平掉的那笔，出场手续费与资金费按实际那笔的总额，不按更短的持仓期重算。

export type TrialTrade = {
  side: 'long' | 'short'
  entryBar: number
  exitBar: number | null
  entryPrice: number
  exitPrice: number | null
  quantity: number
  /** 净盈亏，已扣手续费、含资金费。 */
  pnl: number
  open: boolean
}

export type TrialBars = { open: ArrayLike<number>; high: ArrayLike<number>; low: ArrayLike<number> }

/** percent：距进场价的百分数；money：这一笔的金额。value 为 null 或不是正数是不开。 */
export type TrialRule = { unit: 'percent' | 'money'; value: number | null }
export type TrialUnit = TrialRule['unit']

export type TrialOutcome = 'stop' | 'target' | 'kept'
export type TrialRow = {
  /** 在传入交易数组里的下标。 */
  index: number
  outcome: TrialOutcome
  exitBar: number
  fill: number
  actual: number
  test: number
}

const active = (rule: TrialRule): number | null => (rule.value !== null && rule.value > 0 ? rule.value : null)

/** 价格上的距离。 */
const distance = (rule: TrialRule, trade: TrialTrade): number | null => {
  const value = active(rule)
  if (value === null) return null
  if (rule.unit === 'percent') return (trade.entryPrice * value) / 100
  return trade.quantity > 0 ? value / trade.quantity : null
}

const grossOf = (trade: TrialTrade, price: number) =>
  (trade.side === 'long' ? price - trade.entryPrice : trade.entryPrice - price) * trade.quantity

export function exitTrial(
  trades: readonly TrialTrade[],
  bars: TrialBars,
  stop: TrialRule,
  target: TrialRule,
): { rows: TrialRow[]; untested: number } {
  const rows: TrialRow[] = []
  let untested = 0
  const length = bars.open.length
  trades.forEach((trade, index) => {
    if (trade.open || trade.exitBar === null || trade.exitPrice === null) {
      untested += 1
      return
    }
    const sign = trade.side === 'long' ? 1 : -1
    const stopDistance = distance(stop, trade)
    const targetDistance = distance(target, trade)
    const stopPrice = stopDistance === null ? null : trade.entryPrice - sign * stopDistance
    const targetPrice = targetDistance === null ? null : trade.entryPrice + sign * targetDistance
    const cost = grossOf(trade, trade.exitPrice) - trade.pnl
    let hit: { outcome: 'stop' | 'target'; bar: number; fill: number } | null = null
    const last = Math.min(trade.exitBar, length)
    for (let bar = Math.max(0, trade.entryBar); bar < last && hit === null; bar += 1) {
      const open = bars.open[bar]!
      const gapped = bar > trade.entryBar
      if (gapped && stopPrice !== null && sign * (open - stopPrice) <= 0) hit = { outcome: 'stop', bar, fill: open }
      else if (gapped && targetPrice !== null && sign * (open - targetPrice) >= 0)
        hit = { outcome: 'target', bar, fill: open }
      else if (stopPrice !== null && (sign > 0 ? bars.low[bar]! <= stopPrice : bars.high[bar]! >= stopPrice))
        hit = { outcome: 'stop', bar, fill: stopPrice }
      else if (targetPrice !== null && (sign > 0 ? bars.high[bar]! >= targetPrice : bars.low[bar]! <= targetPrice))
        hit = { outcome: 'target', bar, fill: targetPrice }
    }
    if (hit === null)
      rows.push({
        index,
        outcome: 'kept',
        exitBar: trade.exitBar,
        fill: trade.exitPrice,
        actual: trade.pnl,
        test: trade.pnl,
      })
    else
      rows.push({
        index,
        outcome: hit.outcome,
        exitBar: hit.bar,
        fill: hit.fill,
        actual: trade.pnl,
        test: grossOf(trade, hit.fill) - cost,
      })
  })
  return { rows, untested }
}

export type TrialSide = {
  trades: number
  net: number
  /** 没有交易是 null。 */
  winRate: number | null
  avgWin: number | null
  avgLoss: number | null
  /** 没有亏损笔是 null。 */
  profitFactor: number | null
  /** 最大单笔亏损（≤ 0），没有亏损笔是 null。 */
  largestLoss: number | null
  /** 按顺序累计盈亏从 0 起算的最大回撤（≤ 0）。 */
  maxDrawdown: number
}

function sideOf(values: readonly number[]): TrialSide {
  const wins = values.filter((value) => value > 0)
  const losses = values.filter((value) => value < 0)
  const sum = (list: readonly number[]) => list.reduce((total, value) => total + value, 0)
  let cumulative = 0
  let peak = 0
  let maxDrawdown = 0
  for (const value of values) {
    cumulative += value
    peak = Math.max(peak, cumulative)
    maxDrawdown = Math.min(maxDrawdown, cumulative - peak)
  }
  return {
    trades: values.length,
    net: sum(values),
    winRate: values.length > 0 ? wins.length / values.length : null,
    avgWin: wins.length > 0 ? sum(wins) / wins.length : null,
    avgLoss: losses.length > 0 ? sum(losses) / losses.length : null,
    profitFactor: losses.length > 0 ? sum(wins) / -sum(losses) : null,
    largestLoss: losses.length > 0 ? Math.min(...losses) : null,
    maxDrawdown,
  }
}

export type TrialGroup = { trades: number; helped: number; hurt: number; change: number }

export type TrialSummary = {
  actual: TrialSide
  test: TrialSide
  stop: TrialGroup
  target: TrialGroup
  kept: { trades: number }
  /** 按传入顺序的累计盈亏。 */
  curve: { actual: number[]; test: number[] }
}

export function trialSummary(rows: readonly TrialRow[]): TrialSummary {
  const group = (outcome: TrialOutcome): TrialGroup => {
    const part = rows.filter((row) => row.outcome === outcome)
    return {
      trades: part.length,
      helped: part.filter((row) => row.test > row.actual).length,
      hurt: part.filter((row) => row.test < row.actual).length,
      change: part.reduce((total, row) => total + row.test - row.actual, 0),
    }
  }
  const running = (pick: (row: TrialRow) => number) => {
    let total = 0
    return rows.map((row) => (total += pick(row)))
  }
  return {
    actual: sideOf(rows.map((row) => row.actual)),
    test: sideOf(rows.map((row) => row.test)),
    stop: group('stop'),
    target: group('target'),
    kept: { trades: rows.filter((row) => row.outcome === 'kept').length },
    curve: { actual: running((row) => row.actual), test: running((row) => row.test) },
  }
}

/** 每笔持仓期间走过的最大不利、最大有利（正数；单位同规则）。 */
function excursions(trades: readonly TrialTrade[], bars: TrialBars, unit: TrialUnit) {
  const against: number[] = []
  const toward: number[] = []
  const length = bars.open.length
  for (const trade of trades) {
    if (trade.open || trade.exitBar === null) continue
    let worst = 0
    let best = 0
    for (let bar = Math.max(0, trade.entryBar); bar < Math.min(trade.exitBar, length); bar += 1) {
      const long = trade.side === 'long'
      worst = Math.max(worst, long ? trade.entryPrice - bars.low[bar]! : bars.high[bar]! - trade.entryPrice)
      best = Math.max(best, long ? bars.high[bar]! - trade.entryPrice : trade.entryPrice - bars.low[bar]!)
    }
    const scale = unit === 'percent' ? (trade.entryPrice > 0 ? 100 / trade.entryPrice : 0) : trade.quantity
    against.push(worst * scale)
    toward.push(best * scale)
  }
  return { against, toward }
}

const niceRound = (value: number) => Number(value.toPrecision(2))

/**
 * 别的止损止盈格子的行列：取这些交易实际走过的范围（最大不利、最大有利）的几个分位，保留两位有效数字，
 * 正数、升序、去重。原型写「行列从交易实际走过的范围取」，分位点（25/50/75/90/100）是我们定的，没有出处。
 */
export function trialAxes(trades: readonly TrialTrade[], bars: TrialBars, unit: TrialUnit) {
  const { against, toward } = excursions(trades, bars, unit)
  const pick = (values: number[]) => {
    const sorted = values.filter((value) => value > 0).sort((a, b) => a - b)
    if (sorted.length === 0) return []
    const levels = [0.25, 0.5, 0.75, 0.9, 1].map((p) =>
      niceRound(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!),
    )
    return [...new Set(levels)].filter((value) => value > 0).sort((a, b) => a - b)
  }
  return { stops: pick(against), targets: pick(toward) }
}

export type TrialCell = { change: number; stopped: number; targeted: number; kept: number }

/** cells[止损下标][止盈下标]：这一组相对实际离场的合计变化，与三类笔数。 */
export function trialGrid(
  trades: readonly TrialTrade[],
  bars: TrialBars,
  unit: TrialUnit,
  stops: readonly number[],
  targets: readonly number[],
): TrialCell[][] {
  return stops.map((stopValue) =>
    targets.map((targetValue) => {
      const { rows } = exitTrial(trades, bars, { unit, value: stopValue }, { unit, value: targetValue })
      return {
        change: rows.reduce((total, row) => total + row.test - row.actual, 0),
        stopped: rows.filter((row) => row.outcome === 'stop').length,
        targeted: rows.filter((row) => row.outcome === 'target').length,
        kept: rows.filter((row) => row.outcome === 'kept').length,
      }
    }),
  )
}
