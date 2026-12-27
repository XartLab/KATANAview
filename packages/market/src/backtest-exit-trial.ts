// SPDX-License-Identifier: AGPL-3.0-only

// 止损止盈试算（回测面板「止损止盈」页）。照 TradesViz 的 Stop Loss / Profit Target Simulator：
// https://tradesviz.com/blog/stop-loss-profit-target-trade-simulator/（2026-12-27 读）。规则：
//   E1 只用持仓期间每根 K 线的开高低，从进场那根往后逐根走，出场那根不算；
//   E2 一根里止损止盈都碰到，按止损（更差的那个）；
//   E3 开盘就跳空穿过某条线，按那根开盘价成交（进场那根不查：进场就是那根开盘成交的）。开盘价先于高低价，
//      所以开盘已越过止盈就按开盘成交（哪怕同一根最低也碰了止损），开盘已越过止损同理；这是对 E2 的例外，不是缺陷；
//   E4 都没碰到，沿用实际离场；未平仓的不测，也不当 0 算；
//   E5 费用跟实际那笔一样：费用 = 实际毛利 − 实际净盈亏（含手续费与资金费），被提前打掉的那笔照扣，所以关掉止损止盈时合计等于报告。
// 分批买卖：按成交逐步走，每根只用到那时为止的持仓数量和均价算止损止盈价，已平掉的部分按真实成交记账，只有剩下的才试算平掉；
//   价格先按最小跳动取整再比较。
// 近似：被提前平掉的那笔，出场手续费与资金费按实际那笔的总额，不按更短的持仓期重算。

export type TrialTrade = {
  /** 成交里的 trade 字段对的就是它（回测结果里的第几笔）。 */
  id: number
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

/** 回测成交：role entry 是加仓（多头买、空头卖），exit 是减仓。 */
export type TrialFill = {
  bar: number
  side: 'buy' | 'sell'
  qty: number
  price: number
  role: 'entry' | 'exit'
  trade: number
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

export type TrialOptions = {
  /** 分批买卖的成交；没有这一笔的成交就当一次买入、一次卖出。 */
  fills?: readonly TrialFill[]
  /** 最小价格跳动：止损止盈价和 K 线价先取整到它再比较，免得浮点误差把碰到写成没碰到。 */
  tick?: number
}

const active = (rule: TrialRule): number | null => (rule.value !== null && rule.value > 0 ? rule.value : null)

const decimalsOf = (tick: number) => {
  let places = 0
  while (places < 12 && Math.abs(Math.round(tick * 10 ** places) - tick * 10 ** places) > 1e-9) places += 1
  return places
}

const snapper = (tick: number | undefined) => {
  if (tick === undefined || !(tick > 0)) return (price: number) => price
  const places = decimalsOf(tick)
  return (price: number) => Number((Math.round(price / tick) * tick).toFixed(places))
}

const clean = (value: number) => Math.round(value * 1e8) / 1e8

const fillsOf = (trade: TrialTrade, all: readonly TrialFill[] | undefined): TrialFill[] => {
  const mine = all?.filter((fill) => fill.trade === trade.id) ?? []
  if (mine.length > 0)
    return mine
      .map((fill, order) => ({ fill, order }))
      .sort((x, y) => x.fill.bar - y.fill.bar || x.order - y.order)
      .map((x) => x.fill)
  if (trade.exitBar === null || trade.exitPrice === null) return []
  const enter = trade.side === 'long' ? 'buy' : 'sell'
  const leave = trade.side === 'long' ? 'sell' : 'buy'
  return [
    { bar: trade.entryBar, side: enter, qty: trade.quantity, price: trade.entryPrice, role: 'entry', trade: trade.id },
    { bar: trade.exitBar, side: leave, qty: trade.quantity, price: trade.exitPrice, role: 'exit', trade: trade.id },
  ]
}

export function exitTrial(
  trades: readonly TrialTrade[],
  bars: TrialBars,
  stop: TrialRule,
  target: TrialRule,
  options: TrialOptions = {},
): { rows: TrialRow[]; untested: number } {
  const rows: TrialRow[] = []
  let untested = 0
  const length = bars.open.length
  const snap = snapper(options.tick)
  const stopValue = active(stop)
  const targetValue = active(target)
  trades.forEach((trade, index) => {
    if (trade.open || trade.exitBar === null || trade.exitPrice === null) {
      untested += 1
      return
    }
    const sign = trade.side === 'long' ? 1 : -1
    const fills = fillsOf(trade, options.fills)
    const signed = (list: readonly TrialFill[]) =>
      sign * list.reduce((sum, fill) => sum + (fill.role === 'exit' ? 1 : -1) * fill.qty * fill.price, 0)
    const cost = signed(fills) - trade.pnl
    const keep: TrialRow = {
      index,
      outcome: 'kept',
      exitBar: trade.exitBar,
      fill: trade.exitPrice,
      actual: trade.pnl,
      test: trade.pnl,
    }
    // 逐根走：位置只由那根之前（含该根开盘成交）的成交决定，之后的成交一律不看。
    let held = 0
    let entered = 0
    let enteredValue = 0
    let applied = 0
    const taken: TrialFill[] = []
    const take = (upTo: number) => {
      while (applied < fills.length && fills[applied]!.bar <= upTo) {
        const fill = fills[applied]!
        taken.push(fill)
        if (fill.role === 'entry') {
          held += fill.qty
          entered += fill.qty
          enteredValue += fill.qty * fill.price
        } else held -= fill.qty
        applied += 1
      }
    }
    const close = (bar: number, outcome: 'stop' | 'target', fill: number): TrialRow => {
      const closing: TrialFill = {
        bar,
        side: sign > 0 ? 'sell' : 'buy',
        qty: held,
        price: fill,
        role: 'exit',
        trade: trade.id,
      }
      return { index, outcome, exitBar: bar, fill, actual: trade.pnl, test: clean(signed([...taken, closing]) - cost) }
    }
    const last = Math.min(trade.exitBar, length)
    const first = Math.max(0, trade.entryBar)
    take(first - 1)
    let result: TrialRow | null = null
    for (let bar = first; bar < last && result === null; bar += 1) {
      const gapped = bar > trade.entryBar
      if (gapped && held > 0 && entered > 0) {
        // 开盘价先于高低价：开盘已越过某条线就按开盘成交，这时还没算这根开盘的成交。
        const avg = enteredValue / entered
        const stopAt =
          stopValue === null
            ? null
            : snap(avg - sign * (stop.unit === 'percent' ? (avg * stopValue) / 100 : stopValue / held))
        const targetAt =
          targetValue === null
            ? null
            : snap(avg + sign * (target.unit === 'percent' ? (avg * targetValue) / 100 : targetValue / held))
        const open = snap(bars.open[bar]!)
        if (stopAt !== null && sign * (open - stopAt) <= 0) result = close(bar, 'stop', open)
        else if (targetAt !== null && sign * (open - targetAt) >= 0) result = close(bar, 'target', open)
        if (result !== null) break
      }
      take(bar)
      if (held <= 0 || entered <= 0) continue
      const avg = enteredValue / entered
      const stopAt =
        stopValue === null
          ? null
          : snap(avg - sign * (stop.unit === 'percent' ? (avg * stopValue) / 100 : stopValue / held))
      const targetAt =
        targetValue === null
          ? null
          : snap(avg + sign * (target.unit === 'percent' ? (avg * targetValue) / 100 : targetValue / held))
      const low = snap(bars.low[bar]!)
      const high = snap(bars.high[bar]!)
      if (stopAt !== null && (sign > 0 ? low <= stopAt : high >= stopAt)) result = close(bar, 'stop', stopAt)
      else if (targetAt !== null && (sign > 0 ? high >= targetAt : low <= targetAt))
        result = close(bar, 'target', targetAt)
    }
    rows.push(result ?? keep)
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
  options: TrialOptions = {},
): TrialCell[][] {
  return stops.map((stopValue) =>
    targets.map((targetValue) => {
      const { rows } = exitTrial(trades, bars, { unit, value: stopValue }, { unit, value: targetValue }, options)
      return {
        change: rows.reduce((total, row) => total + row.test - row.actual, 0),
        stopped: rows.filter((row) => row.outcome === 'stop').length,
        targeted: rows.filter((row) => row.outcome === 'target').length,
        kept: rows.filter((row) => row.outcome === 'kept').length,
      }
    }),
  )
}
