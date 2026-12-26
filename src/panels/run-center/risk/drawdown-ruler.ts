// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineSnapshot } from '@katanaview/market/wire/engine'
import { compareDecimal, subtractDecimal, type EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { quoteCurrencyOf } from '../run-center-model'

// 每个实例离回撤线还有多远。回撤和线都用引擎（实例锁）或本机服务（面板额度）给的数，这里不重算盈亏。
// 只有「价格再走多少会碰线」是界面算的：剩余金额 ÷ 净名义价值，所有持仓按同一个涨跌幅、不含手续费和资金费。

export type RulerLine = {
  /** 谁在守这条线：引擎的实例回撤线，或面板设的额度。 */
  by: 'engine' | 'panel'
  stop: string
  used: string
  /** 还能再亏多少；碰线后是 0。 */
  remaining: string
  currency: string | null
}

export type RulerLeg = {
  instrumentId: string
  long: boolean
  /** 引擎算浮盈用的现价，由均价和浮盈反推；没价是 null。 */
  price: number | null
  priceTs: number | null
}

export type DrawdownRuler = {
  id: string
  /** tripped 已碰线停着；unknown 有线但量不出；no-line 没设线；not-given 老引擎不报、面板也没设。 */
  state: 'line' | 'tripped' | 'unknown' | 'no-line' | 'not-given'
  /** 已碰线时是谁停的。 */
  trippedBy: RulerLine['by'] | null
  /** 已碰线或量不出时，引擎的原话。 */
  why: string | null
  line: RulerLine | null
  /** 引擎和面板都设了线时，后到的那条。 */
  other: RulerLine | null
  legs: RulerLeg[]
  /** 带方向的净名义价值（计价币）；空仓是 0，算不出是 null。 */
  exposure: number | null
  /** 所有持仓一起涨跌百分之几会碰线；空仓、对冲平、算不出、碰不到都是 null。 */
  breachPct: number | null
  /** 只剩多头，价格跌到 0 也亏不到线。 */
  unreachable: boolean
  /** 面板这条线暂时没量全的品种。 */
  unpriced: string[]
  stopPrice: string | null
  stopDistancePct: string | null
  /** 策略不挂止损单。老引擎不说是 undefined。 */
  placesStop: boolean | undefined
}

const lineOf = (by: RulerLine['by'], stop: string, used: string, currency: string | null): RulerLine => ({
  by,
  stop,
  used,
  remaining: compareDecimal(used, stop) >= 0 ? '0' : subtractDecimal(stop, used),
  currency,
})

function engineLine(drawdown: EngineInstance['drawdown']): RulerLine | null {
  if (!drawdown || drawdown.stop === null || drawdown.pnl === null || drawdown.peakPnl === null) return null
  const used = subtractDecimal(drawdown.peakPnl, drawdown.pnl)
  return lineOf('engine', drawdown.stop, used.startsWith('-') ? '0' : used, drawdown.currency)
}

const panelLine = (budget: EngineBudgetState | undefined): RulerLine | null =>
  budget?.budget && budget.drawdown !== null ? lineOf('panel', budget.budget.drawdownStop, budget.drawdown, null) : null

/** 持仓的现值：成本加减引擎给的浮盈。币本位、计价币不同的不能直接相加，返回 null。 */
function positionsOf(snapshot: EngineSnapshot, id: string, currency: string | null) {
  let exposure: number | null = 0
  let settle = currency
  const legs = snapshot.positions
    .filter((row) => row.strategyId === id && Number(row.quantity) !== 0)
    .map((row): RulerLeg => {
      const long = row.positionSide !== 'SHORT'
      const quote = quoteCurrencyOf(row.instrumentId)
      settle ??= quote
      const multiplier = snapshot.instruments.find((item) => item.instrumentId === row.instrumentId)?.multiplier
      const size = multiplier === undefined ? NaN : Math.abs(Number(row.quantity)) * Number(multiplier)
      const known = row.avgPxOpen !== null && row.unrealizedPnl !== null && size > 0
      const value = known
        ? size * Number(row.avgPxOpen) + (long ? Number(row.unrealizedPnl) : -Number(row.unrealizedPnl))
        : null
      const linear = quote !== null && quote !== 'USD' && quote === settle
      exposure = exposure === null || value === null || !linear ? null : exposure + (long ? value : -value)
      return {
        instrumentId: row.instrumentId,
        long,
        price: value === null ? null : value / size,
        priceTs: row.priceTs ?? null,
      }
    })
  return { legs, exposure }
}

function rulerOf(snapshot: EngineSnapshot, row: EngineInstance, budget: EngineBudgetState | undefined): DrawdownRuler {
  const [line = null, other = null] = [engineLine(row.drawdown), panelLine(budget)]
    .filter((item) => item !== null)
    .sort((a, b) => compareDecimal(a.remaining, b.remaining))
  const hasLine = !!budget?.budget || (row.drawdown?.stop ?? null) !== null
  const tripped = !!row.drawdown?.tripped || !!budget?.riskPaused
  const state = tripped
    ? 'tripped'
    : line
      ? 'line'
      : hasLine || row.drawdown?.reason
        ? 'unknown'
        : row.drawdown === undefined
          ? 'not-given'
          : 'no-line'
  const { legs, exposure } = positionsOf(snapshot, row.id, line?.currency ?? null)
  const raw = state === 'line' && line && exposure ? (-Number(line.remaining) / exposure) * 100 : null
  const unreachable = raw !== null && raw < -100
  const strategy = snapshot.strategies.find((item) => item.strategyId === row.id)
  return {
    id: row.id,
    state,
    trippedBy: row.drawdown?.tripped ? 'engine' : budget?.riskPaused ? 'panel' : null,
    why: row.drawdown?.reason ?? null,
    line,
    other,
    legs,
    exposure,
    breachPct: unreachable ? null : raw,
    unreachable,
    unpriced: budget?.budget ? budget.unpriced : [],
    stopPrice: strategy?.stopPrice ?? null,
    stopDistancePct: strategy?.stopDistancePct ?? null,
    placesStop: strategy?.placesStop,
  }
}

const RANK = { tripped: 0, line: 1, unknown: 2, 'no-line': 3, 'not-given': 3 } as const

/** 先碰线的在前：已碰线、按还要走多少、空仓的按剩余比例，然后是量不出的和没设线的。停掉又空仓的不列。 */
export function drawdownRulers(
  snapshot: EngineSnapshot,
  budgets: Readonly<Record<string, EngineBudgetState>>,
): DrawdownRuler[] {
  const left = ({ line }: DrawdownRuler) => (line ? Number(line.remaining) / Number(line.stop) : 1)
  return snapshot.instances
    .map((row) => ({ row, ruler: rulerOf(snapshot, row, budgets[row.id]) }))
    .filter(({ row, ruler }) => row.state !== 'stopped' || ruler.legs.length > 0)
    .map(({ ruler }) => ruler)
    .sort(
      (a, b) =>
        RANK[a.state] - RANK[b.state] ||
        Math.abs(a.breachPct ?? 1e9) - Math.abs(b.breachPct ?? 1e9) ||
        left(a) - left(b),
    )
}

/** 所有持仓一起涨跌 movePct（百分数）后的回撤；涨回高点以上算 0。 */
export const usedAfter = ({ line, exposure }: DrawdownRuler, movePct: number): number =>
  Math.max(0, Number(line?.used ?? 0) - ((exposure ?? 0) * movePct) / 100)

/** 回撤要到 used，所有持仓得一起涨跌百分之几；没有敞口是 null。多头最多跌 100%。 */
export function moveFor({ line, exposure }: DrawdownRuler, used: number): number | null {
  if (!line || !exposure) return null
  return Math.max(-100, ((Number(line.used) - used) / exposure) * 100)
}
