// SPDX-License-Identifier: AGPL-3.0-only
import { trialSummary, type TrialRow } from '@katanaview/market/backtest-exit-trial'
import type { BacktestTrade } from '../../connections/sources/research'

// 「复盘」页那张图的计算：一笔交易一根竖线，单位都是相对进场价的百分比。
// 浮盈浮亏的用法参照 MetaTrader 5 测试报告的 MFE / MAE（metatrader5.com 帮助 testing_report，读于 2027-01-02）。

export type Mark = {
  trade: BacktestTrade
  notional: number
  commission: number
  /** 持仓途中最多亏到、最多赚到哪（%）。 */
  low: number
  high: number
  /** 手续费占进场金额的百分比。 */
  fee: number
}

type Group = Mark & { trades: BacktestTrade[] }

/** 分批平仓的几条记录是同一次进场，合成一根；顺序和试算引擎的行一致。 */
export function marksOf(trades: readonly BacktestTrade[], rows: readonly TrialRow[]): Mark[] {
  const parts = new Map<string, BacktestTrade[]>()
  const keyOf = (trade: BacktestTrade, index: number) => (trade.pine ? `order:${trade.pine.order}` : `row:${index}`)
  trades.forEach((trade, index) => {
    if (trade.open) return
    const key = keyOf(trade, index)
    const list = parts.get(key)
    if (list) list.push(trade)
    else parts.set(key, [trade])
  })
  return rows.map((row) => {
    const trade = trades[row.index]!
    const group: Group = {
      trades: parts.get(keyOf(trade, row.index)) ?? [trade],
      trade,
      notional: 0,
      commission: 0,
      low: 0,
      high: 0,
      fee: 0,
    }
    for (const part of group.trades) {
      const size = part.entryPrice * part.quantity
      group.notional += size
      group.commission += part.commission
      if (!(size > 0)) continue
      group.low = Math.min(group.low, (part.maxDrawdown / size) * 100)
      group.high = Math.max(group.high, (part.maxRunup / size) * 100)
    }
    group.fee = group.notional > 0 ? (group.commission / group.notional) * 100 : 0
    const { trades: _, ...mark } = group
    return mark
  })
}

/** 平仓时赚到或亏到哪（%，没扣手续费）。 */
export const endOf = (mark: Mark, pnl: number) =>
  mark.notional > 0 ? ((pnl + mark.commission) / mark.notional) * 100 : 0

/** 方向对了，赚的却不够付手续费。 */
export const eatenByFee = (mark: Mark, pnl: number) => pnl < 0 && pnl + mark.commission > 0

export type Scale = { up: number; down: number; fee: number }

/** 竖向的范围：平仓点全放得下，途中的极端值超出就截到边上。 */
export function scaleOf(marks: readonly Mark[], rows: readonly TrialRow[]): Scale {
  const edge = (values: number[]) => {
    values.sort((a, b) => a - b)
    return values[Math.floor((values.length - 1) * 0.98)] ?? 0
  }
  const ends = rows.map((row, index) => endOf(marks[index]!, row.actual))
  const fees = marks.map((mark) => mark.fee).sort((a, b) => a - b)
  const fee = fees[Math.floor(fees.length / 2)] ?? 0
  const up = Math.max(0.05, fee * 2, edge(marks.map((mark) => mark.high)), ...chunkedMax(ends))
  const down = Math.max(0.05, edge(marks.map((mark) => -mark.low)), ...chunkedMax(ends.map((end) => -end)))
  return { up: up * 1.08, down: down * 1.08, fee }
}

const chunkedMax = (values: readonly number[]) => [values.reduce((most, value) => Math.max(most, value), 0)]

// 开平方的刻度：多数交易只有零点几个百分点，少数几笔大的不能把它们压成一条线。
const root = (value: number) => Math.sign(value) * Math.sqrt(Math.abs(value))

/** 百分比落在 0（顶）到 1（底）的哪里。 */
export function placeOf(scale: Scale, value: number): number {
  const top = root(scale.up)
  const at = (top - root(value)) / (top + root(scale.down))
  return Math.min(1, Math.max(0, at))
}

export function valueAt(scale: Scale, place: number): number {
  const top = root(scale.up)
  const at = top - place * (top + root(scale.down))
  return Math.sign(at) * at * at
}

/** 拖出来的止损止盈取整：1% 以内两位小数，往上按 0.05。拖到边上就是关，拖过零线停在最小一格。 */
export function snapRule(value: number, edge: number): number {
  if (value >= edge * 0.97) return 0
  const step = value < 1 ? 0.01 : 0.05
  return Number(Math.max(step, Math.round(value / step) * step).toFixed(2))
}

/** 刻度：范围里好读的几个百分比，离零线、手续费和两头太近的不写。 */
export function ticksOf(scale: Scale, height: number): number[] {
  const taken = [0, scale.fee, scale.up, -scale.down].map((value) => placeOf(scale, value) * height)
  const ticks: number[] = []
  for (const step of [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05]) {
    for (const value of [step, -step]) {
      if (value > scale.up || -value > scale.down) continue
      const at = placeOf(scale, value) * height
      if (taken.some((other) => Math.abs(other - at) < 22)) continue
      taken.push(at)
      ticks.push(value)
    }
  }
  return ticks
}

export type Order = 'time' | 'pnl'

/** 每一名是第几根：按时间就是原顺序，按盈亏从亏得最多排到赚得最多。 */
export function orderOf(rows: readonly TrialRow[], order: Order): number[] {
  const ranks = rows.map((_, index) => index)
  return order === 'time' ? ranks : ranks.sort((a, b) => rows[a]!.test - rows[b]!.test || a - b)
}

export type Verdict = 'feeAte' | 'noEdge' | 'fewWins' | 'pays' | 'flat'

export type Reading = {
  count: number
  net: number
  actualNet: number
  gross: number
  commission: number
  winRate: number | null
  profitFactor: number | null
  maxDrawdown: number
  /** 方向对了却不够付手续费的笔数。 */
  eaten: number
  /** 赚得最多的五笔一共多少。 */
  best: number
  verdict: Verdict
}

/** 一段交易的读数，和左边那句话。 */
export function readingOf(marks: readonly Mark[], rows: readonly TrialRow[]): Reading {
  const { test, actual } = trialSummary(rows)
  const commission = marks.reduce((sum, mark) => sum + mark.commission, 0)
  const gross = test.net + commission
  const best = rows
    .map((row) => row.test)
    .filter((value) => value > 0)
    .sort((a, b) => b - a)
    .slice(0, 5)
    .reduce((sum, value) => sum + value, 0)
  const verdict: Verdict =
    test.net < 0
      ? gross > 0
        ? 'feeAte'
        : 'noEdge'
      : test.net === 0
        ? 'flat'
        : best >= test.net && rows.length > 10
          ? 'fewWins'
          : 'pays'
  return {
    count: rows.length,
    net: test.net,
    actualNet: actual.net,
    gross,
    commission,
    winRate: test.winRate,
    profitFactor: test.profitFactor,
    maxDrawdown: test.maxDrawdown,
    eaten: marks.filter((mark, index) => eatenByFee(mark, rows[index]!.test)).length,
    best,
    verdict,
  }
}
