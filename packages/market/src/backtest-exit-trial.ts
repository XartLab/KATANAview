// SPDX-License-Identifier: AGPL-3.0-only
import { positions, walkPine, type Position, type TrialPoint, type Visit } from './backtest-trial-position.ts'

// 止损止盈试算（回测面板「止损止盈」页）。照 TradesViz 的 Stop Loss / Profit Target Simulator：
// https://tradesviz.com/blog/stop-loss-profit-target-trade-simulator/（2026-12-27 读）。规则：
//   E1 内置回测在开盘成交，出场那根不算。Pine 按开仓单归并，边界根只算持仓部分；
//   E2 一根里止损止盈都碰到，按止损（更差的那个）；
//   E3 开盘就跳空穿过某条线，按那根开盘价成交（进场那根不查：进场就是那根开盘成交的）。开盘价先于高低价，
//      所以开盘已越过止盈就按开盘成交（哪怕同一根最低也碰了止损），开盘已越过止损同理；这是对 E2 的例外，不是缺陷；
//   E4 都没碰到，沿用实际离场；未平仓的不测，也不当 0 算；
//   E5 沿用报告的整笔手续费和资金费。未触发时直接保留报告净盈亏，包括强平时未记入账户的超额损失调整。
// 分批买卖：按成交逐步走，每根只用到那时为止的持仓数量和均价算止损止盈价，已平掉的部分按真实成交记账，只有剩下的才试算平掉；
//   价格先按最小跳动取整再比较。
// 近似：被提前平掉的那笔，出场手续费与资金费按实际那笔的总额，不按更短的持仓期重算。

export type TrialTrade = {
  /** 成交里的 trade 字段对的就是它（回测结果里的第几笔）。 */
  id: number
  pine?: { order: number; entry: TrialPoint; exit: TrialPoint | null }
  side: 'long' | 'short'
  entryBar: number
  exitBar: number | null
  entryPrice: number
  exitPrice: number | null
  quantity: number
  commission: number
  /** 净盈亏，已扣手续费、含资金费。 */
  pnl: number
  open: boolean
}

/** 回测成交：role entry 是加仓（多头买、空头卖），exit 是减仓。 */
export type TrialFill = {
  bar: number
  side: 'buy' | 'sell'
  qty: number
  price: number
  role: 'entry' | 'exit'
  trade: number
}

export type TrialBars = {
  open: ArrayLike<number>
  high: ArrayLike<number>
  low: ArrayLike<number>
  close?: ArrayLike<number>
}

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

export type TrialOptions = {
  /** 分批买卖的成交；没有这一笔的成交就当一次买入、一次卖出。 */
  fills?: readonly TrialFill[]
  /** 报告里的资金费，收到为正，付出为负。 */
  charges?: readonly { trade: number; amount: number }[]
  /** 最小价格跳动：止损止盈价和 K 线价先取整到它再比较，免得浮点误差把碰到写成没碰到。 */
  tick?: number
}

const active = (rule: TrialRule): number | null => (rule.value !== null && rule.value > 0 ? rule.value : null)

function snapper(tick: number | undefined) {
  if (tick === undefined || !(tick > 0)) return (price: number) => price
  const [mantissa, exponent] = String(tick).split('e')
  const scale = 10 ** Math.max(0, (mantissa!.split('.')[1]?.length ?? 0) - Number(exponent ?? 0))
  const step = Math.round(tick * scale)
  return (price: number) => {
    const ticks = (price * scale) / step
    // 均价和百分比算下来，恰好半跳会差几个浮点间距：先收到百万分之一跳，再取整跳。
    return (Math.round(Math.round(ticks * 1e6) / 1e6) * step) / scale
  }
}

const clean = (value: number) => Math.round(value * 1e8) / 1e8

function historyOf(options: TrialOptions) {
  const fills = new Map<number, TrialFill[]>()
  for (const fill of options.fills ?? []) {
    const group = fills.get(fill.trade)
    if (group) group.push(fill)
    else fills.set(fill.trade, [fill])
  }
  for (const group of fills.values()) group.sort((a, b) => a.bar - b.bar)
  const funding = new Map<number, number>()
  for (const { trade, amount } of options.charges ?? []) funding.set(trade, (funding.get(trade) ?? 0) + amount)
  return { fills, funding, snap: snapper(options.tick) }
}

type History = {
  fills: ReadonlyMap<number, readonly TrialFill[]>
  funding: ReadonlyMap<number, number>
  snap: (price: number) => number
}

// 开盘先检查隔夜仓位，再按报告顺序记入本根成交，最后检查盘中高低价。报告没有根内时间顺序。
function walkPosition(trade: Position, bars: TrialBars, history: History, visit: Visit) {
  if (trade.exits) return walkPine(trade, bars, history.snap, visit)
  const fills = history.fills.get(trade.id)
  let held = fills ? 0 : trade.quantity
  let average = fills ? 0 : trade.entryPrice
  let realized = 0
  let next = 0
  const last = Math.min(trade.exitBar ?? 0, bars.open.length)
  for (let bar = Math.max(0, trade.entryBar); bar < last; bar++) {
    if (bar > trade.entryBar && held > 0) {
      const open = history.snap(bars.open[bar]!)
      if (visit(bar, held, average, realized, open, open, true)) return
    }
    while (fills && next < fills.length && fills[next]!.bar <= bar) {
      const fill = fills[next++]!
      if (fill.role === 'entry') {
        average = (average * held + fill.price * fill.qty) / (held + fill.qty)
        held += fill.qty
      } else {
        realized += (fill.price - average) * fill.qty
        held -= fill.qty
      }
    }
    if (
      held > 0 &&
      visit(bar, held, average, realized, history.snap(bars.low[bar]!), history.snap(bars.high[bar]!), false)
    )
      return
  }
}

export function exitTrial(
  trades: readonly TrialTrade[],
  bars: TrialBars,
  stop: TrialRule,
  target: TrialRule,
  options: TrialOptions = {},
): { rows: TrialRow[]; untested: number; worstCase: number } {
  return simulate(positions(trades), bars, stop, target, historyOf(options))
}

function simulate(trades: readonly Position[], bars: TrialBars, stop: TrialRule, target: TrialRule, history: History) {
  const rows: TrialRow[] = []
  let untested = 0
  let worstCase = 0
  const { snap, funding } = history
  const stopValue = active(stop)
  const targetValue = active(target)
  trades.forEach((trade) => {
    const { index } = trade
    if (trade.open || trade.exitBar === null || trade.exitPrice === null) {
      untested += 1
      return
    }
    const sign = trade.side === 'long' ? 1 : -1
    const keep: TrialRow = {
      index,
      outcome: 'kept',
      exitBar: trade.exitBar,
      fill: trade.exitPrice,
      actual: trade.pnl,
      test: trade.pnl,
    }
    if (stopValue === null && targetValue === null) {
      rows.push(keep)
      return
    }
    let result = keep
    let uncertain = false
    let alternative: TrialRow | undefined
    walkPosition(
      trade,
      bars,
      history,
      (bar, held, avg, realized, low, high, opening, possibleLow = low, possibleHigh = high) => {
        const stopAt =
          stopValue === null
            ? null
            : snap(avg - sign * (stop.unit === 'percent' ? (avg * stopValue) / 100 : stopValue / held))
        const targetAt =
          targetValue === null
            ? null
            : snap(avg + sign * (target.unit === 'percent' ? (avg * targetValue) / 100 : targetValue / held))
        const stopped = stopAt !== null && (sign > 0 ? low <= stopAt : high >= stopAt)
        const targeted = targetAt !== null && (sign > 0 ? high >= targetAt : low <= targetAt)
        const canStop = stopAt !== null && (sign > 0 ? possibleLow <= stopAt : possibleHigh >= stopAt)
        const canTarget = targetAt !== null && (sign > 0 ? possibleHigh >= targetAt : possibleLow <= targetAt)
        if (!canStop && !canTarget) return false
        const fill = opening ? low : canStop ? stopAt! : targetAt!
        const gross = sign * (realized + (fill - avg) * (held - (trade.unclosed ?? 0)))
        const row: TrialRow = {
          index,
          outcome: canStop ? 'stop' : 'target',
          exitBar: bar,
          fill,
          actual: trade.pnl,
          test: clean(gross - trade.commission + (funding.get(trade.id) ?? 0)),
        }
        if (!opening && canStop && canTarget) uncertain = true
        if (!stopped && !targeted) {
          // 只有对侧极值触线。继续算实际减仓后的结果，再与可能的提前离场比较。
          uncertain = true
          if (!alternative || row.test < alternative.test) alternative = row
          return false
        }
        result = row
        return true
      },
    )
    if (uncertain) worstCase++
    rows.push(alternative && alternative.test < result.test ? alternative : result)
  })
  return { rows, untested, worstCase }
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
function excursions(trades: readonly TrialTrade[], bars: TrialBars, unit: TrialUnit, history: History) {
  const against: number[] = []
  const toward: number[] = []
  for (const trade of positions(trades)) {
    if (trade.open || trade.exitBar === null) continue
    let worst = 0
    let best = 0
    const long = trade.side === 'long'
    walkPosition(trade, bars, history, (_, held, avg, _realized, low, high, _opening, bottom = low, top = high) => {
      const scale = unit === 'percent' ? (avg > 0 ? 100 / avg : 0) : held
      worst = Math.max(worst, (long ? avg - bottom : top - avg) * scale)
      best = Math.max(best, (long ? top - avg : avg - bottom) * scale)
      return false
    })
    against.push(worst)
    toward.push(best)
  }
  return { against, toward }
}

const niceRound = (value: number) => Number(value.toPrecision(2))

/**
 * 别的止损止盈格子的行列：取这些交易实际走过的范围（最大不利、最大有利）的几个分位，保留两位有效数字，
 * 正数、升序、去重。原型写「行列从交易实际走过的范围取」，分位点（25/50/75/90/100）是我们定的，没有出处。
 */
export function trialAxes(trades: readonly TrialTrade[], bars: TrialBars, unit: TrialUnit, options: TrialOptions = {}) {
  const { against, toward } = excursions(trades, bars, unit, historyOf(options))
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
  options: TrialOptions = {},
): TrialCell[][] {
  const history = historyOf(options)
  const grouped = positions(trades)
  return stops.map((stopValue) =>
    targets.map((targetValue) => {
      const { rows } = simulate(grouped, bars, { unit, value: stopValue }, { unit, value: targetValue }, history)
      return {
        change: rows.reduce((total, row) => total + row.test - row.actual, 0),
        stopped: rows.filter((row) => row.outcome === 'stop').length,
        targeted: rows.filter((row) => row.outcome === 'target').length,
        kept: rows.filter((row) => row.outcome === 'kept').length,
      }
    }),
  )
}
