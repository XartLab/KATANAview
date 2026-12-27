// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineSnapshot } from '@katanaview/market/wire/engine'
import { addDecimal, compareDecimal, multiplyDecimal, subtractDecimal } from '@katanaview/market/wire/engine-amount'
import { isAtVenue, isWorking, quoteCurrencyOf } from '../run-center-model'

// 每个实例离回撤线还有多远。回撤和线都用引擎（实例锁）或本机服务（面板额度）给的数，这里不重算盈亏。
// 只有「价格再走多少会碰线」是界面算的：剩余金额 ÷ 净名义价值，所有持仓按同一个涨跌幅、不含手续费和资金费。

/** 价格超过这么久没动就不拿来算：一分钟 K 线一根的间隔，再留半分钟送达（2026-12-26 定的）。 */
const PRICE_MAX_AGE_MS = 90_000

export type RulerLine = {
  stop: string
  used: string
  /** 还能再亏多少；碰线后是 0。 */
  remaining: string
  currency: string | null
}

export type RulerLeg = {
  instrumentId: string
  long: boolean
  /** 引擎算浮盈用的现价，由均价和浮盈反推；没价、不知道是几点的价是 null。 */
  price: number | null
  priceTs: number | null
  /** 发出去的止损单，confirmed 是交易所接了；只有计划价、没有单是 null。 */
  stop: { price: string | null; distancePct: string | null; confirmed: boolean } | null
}

/** 有线，但眼下的数不能当准：是哪一样缺了。 */
export type RulerBlind =
  /** 最旧的价过了多久没更新，毫秒。 */
  | { kind: 'stale'; age: number }
  /** 这几个品种没有价格，或不知道价是几点的。 */
  | { kind: 'unpriced' | 'untimed'; symbols: string[] }
  /** 这条线用了多少没有数；why 是引擎的原话。 */
  | { kind: 'line'; why: string | null }

export type DrawdownRuler = {
  id: string
  /** tripped 已碰线（引擎只许减仓）；unknown 有线但量不出；no-line 没有回撤线；not-given 引擎版本旧，不支持回撤线。 */
  state: 'line' | 'tripped' | 'unknown' | 'no-line' | 'not-given'
  /** 已碰线或量不出时，引擎的原话。 */
  why: string | null
  line: RulerLine | null
  /** 算不准的原因，要紧的在前；空的才能把 line 当结论（算不准时不能当结论）。 */
  blind: RulerBlind[]
  legs: RulerLeg[]
  /** 最旧那条仓位的价过期了多久，毫秒；都新鲜是 null。 */
  staleFor: number | null
  /** 带方向的净名义价值（计价币）；空仓是 0，算不出、价过期是 null。 */
  exposure: number | null
  /** 同一个数的十进制精确值，滑杆假设用它算，不走浮点。 */
  exposureExact: string | null
  /** 所有持仓一起涨跌百分之几会碰线；空仓、对冲平、算不出、碰不到都是 null。 */
  breachPct: number | null
  /** 只剩多头，价格跌到 0 也亏不到线。 */
  unreachable: boolean
  /** 策略不挂止损单。老引擎不说是 undefined。 */
  placesStop: boolean | undefined
}

const lineOf = (stop: string, used: string, currency: string | null): RulerLine => ({
  stop,
  used,
  remaining: compareDecimal(used, stop) >= 0 ? '0' : subtractDecimal(stop, used),
  currency,
})

/** 引擎那条线眼下的回撤：盈亏的高点减现在的；引擎没给数是 null。 */
export function engineUsed(drawdown: NonNullable<EngineInstance['drawdown']>): string | null {
  if (drawdown.pnl === null || drawdown.peakPnl === null) return null
  const used = subtractDecimal(drawdown.peakPnl, drawdown.pnl)
  return used.startsWith('-') ? '0' : used
}

function engineLine(drawdown: EngineInstance['drawdown']): RulerLine | null {
  const used = drawdown ? engineUsed(drawdown) : null
  return drawdown?.stop && used !== null ? lineOf(drawdown.stop, used, drawdown.currency) : null
}

/** 持仓的现值：成本加减引擎给的浮盈。币本位、计价币不同的不能直接相加，返回 null。 */
function positionsOf(snapshot: EngineSnapshot, id: string, currency: string | null, now: number) {
  const strategy = snapshot.strategies.find((item) => item.strategyId === id)
  let staleFor: number | null = null
  let exposure: number | null = 0
  let exact: string | null = '0'
  let settle = currency
  const legs = snapshot.positions
    .filter((row) => row.strategyId === id && Number(row.quantity) !== 0)
    .map((row): RulerLeg => {
      const long = row.positionSide !== 'SHORT'
      const quote = quoteCurrencyOf(row.instrumentId)
      settle ??= quote
      const multiplier = snapshot.instruments.find((item) => item.instrumentId === row.instrumentId)?.multiplier
      const size = multiplier === undefined ? NaN : Math.abs(Number(row.quantity)) * Number(multiplier)
      const sizeExact = multiplier === undefined ? null : multiplyDecimal(row.quantity.replace(/^-/, ''), multiplier)
      // 老引擎不带价的时间，给的浮盈还是整个品种的合计：不知道就不算。
      const known = row.priceTs != null && row.avgPxOpen !== null && row.unrealizedPnl !== null && size > 0
      const value = known
        ? size * Number(row.avgPxOpen) + (long ? Number(row.unrealizedPnl) : -Number(row.unrealizedPnl))
        : null
      const valueExact =
        known && sizeExact !== null && row.avgPxOpen !== null && row.unrealizedPnl !== null
          ? addDecimal(
              multiplyDecimal(sizeExact, row.avgPxOpen),
              long ? row.unrealizedPnl : subtractDecimal('0', row.unrealizedPnl),
            )
          : null
      const linear = quote !== null && quote !== 'USD' && quote === settle
      // 旧不旧只看价的时间：缺乘数算不出敞口时，价照样是旧的。
      const age = row.priceTs != null ? now - row.priceTs : 0
      const stale = age > PRICE_MAX_AGE_MS
      if (stale) staleFor = Math.max(staleFor ?? 0, age)
      const ok = value !== null && valueExact !== null && linear && !stale
      exposure = exposure === null || !ok ? null : exposure + (long ? value : -value)
      exact = exact === null || !ok ? null : long ? addDecimal(exact, valueExact) : subtractDecimal(exact, valueExact)
      const sent = snapshot.orders.filter(
        (item) =>
          item.strategyId === id &&
          item.instrumentId === row.instrumentId &&
          item.role === 'stop' &&
          item.orderSide === (long ? 'SELL' : 'BUY') &&
          isWorking(item),
      )
      const order = sent.find(isAtVenue) ?? sent[0]
      const stopPrice = order ? (order.triggerPrice ?? order.price) : null
      // 引擎按计划价算的距离：场上那张就是这个价、现价也没过期才能用。
      const planned = strategy?.instrumentId === row.instrumentId ? strategy.stopPrice : null
      const distancePct =
        stopPrice !== null && planned !== null && !stale && compareDecimal(stopPrice, planned) === 0
          ? (strategy?.stopDistancePct ?? null)
          : null
      return {
        instrumentId: row.instrumentId,
        long,
        price: value === null ? null : value / size,
        priceTs: row.priceTs ?? null,
        stop: order ? { price: stopPrice, distancePct, confirmed: isAtVenue(order) } : null,
      }
    })
  return { legs, exposure, exact, staleFor }
}

function blindOf(snapshot: EngineSnapshot, row: EngineInstance, staleFor: number | null): RulerBlind[] {
  const out: RulerBlind[] = []
  if (staleFor !== null) out.push({ kind: 'stale', age: staleFor })
  const held = snapshot.positions.filter((item) => item.strategyId === row.id && Number(item.quantity) !== 0)
  const priceless = held.filter((item) => item.unrealizedPnl === null).map((item) => item.instrumentId)
  const unpriced = [...new Set(priceless)]
  if (unpriced.length > 0) out.push({ kind: 'unpriced', symbols: unpriced })
  const untimed = held.filter((item) => item.unrealizedPnl !== null && item.priceTs == null)
  if (untimed.length > 0) out.push({ kind: 'untimed', symbols: untimed.map((item) => item.instrumentId) })
  const { drawdown } = row
  if (drawdown && (drawdown.stop !== null || drawdown.reason) && !engineLine(drawdown))
    out.push({ kind: 'line', why: drawdown.reason })
  return out
}

export function rulerOf(snapshot: EngineSnapshot, row: EngineInstance, now: number): DrawdownRuler {
  const line = engineLine(row.drawdown)
  const hasLine = (row.drawdown?.stop ?? null) !== null
  // 引擎说碰过线，或它报的数已经到线（停手的回报还没来）。
  const tripped = !!row.drawdown?.tripped || (!!line && compareDecimal(line.used, line.stop) >= 0)
  const state = tripped
    ? 'tripped'
    : line
      ? 'line'
      : hasLine || row.drawdown?.reason
        ? 'unknown'
        : row.drawdown === undefined
          ? 'not-given'
          : 'no-line'
  const { legs, exposure, exact, staleFor } = positionsOf(snapshot, row.id, line?.currency ?? null, now)
  const blind = state === 'line' || state === 'unknown' ? blindOf(snapshot, row, staleFor) : []
  const raw =
    state === 'line' && blind.length === 0 && line && exposure ? (-Number(line.remaining) / exposure) * 100 : null
  const unreachable = raw !== null && raw < -100
  const strategy = snapshot.strategies.find((item) => item.strategyId === row.id)
  return {
    id: row.id,
    state,
    why: row.drawdown?.reason ?? null,
    line,
    blind,
    legs,
    staleFor,
    exposure,
    exposureExact: exact,
    breachPct: unreachable ? null : raw,
    unreachable,
    placesStop: strategy?.placesStop,
  }
}

const RANK = { tripped: 0, line: 1, unknown: 2, 'no-line': 3, 'not-given': 3 } as const
/** 有线但算不准的，跟量不出的排一起：不拿旧价争先后。 */
const rankOf = (row: DrawdownRuler) =>
  row.state === 'line' && (row.exposure === null || row.blind.length > 0) ? RANK.unknown : RANK[row.state]

/** 先碰线的在前：已碰线、按还要走多少、空仓的按剩余比例，然后是量不出的和没设线的。停掉又空仓的不列。 */
export function drawdownRulers(snapshot: EngineSnapshot, now: number): DrawdownRuler[] {
  const left = ({ line }: DrawdownRuler) => (line ? Number(line.remaining) / Number(line.stop) : 1)
  return snapshot.instances
    .map((row) => ({ row, ruler: rulerOf(snapshot, row, now) }))
    .filter(({ row, ruler }) => row.state !== 'stopped' || ruler.legs.length > 0)
    .map(({ ruler }) => ruler)
    .sort(
      (a, b) =>
        rankOf(a) - rankOf(b) || Math.abs(a.breachPct ?? 1e9) - Math.abs(b.breachPct ?? 1e9) || left(a) - left(b),
    )
}

/** 滑杆的涨跌幅写成十进制字符串（四位小数），好跟服务一样精确地算。 */
const moveText = (movePct: number): string => movePct.toFixed(4)

/** 所有持仓一起涨跌 movePct（百分数）后的回撤，十进制精确值；涨回高点以上算 0。没有精确敞口时按没动算。 */
export function usedAfterText({ line, exposureExact }: DrawdownRuler, movePct: number): string {
  const used = line?.used ?? '0'
  if (exposureExact === null) return used
  const delta = multiplyDecimal(multiplyDecimal(exposureExact, moveText(movePct)), '0.01')
  const next = subtractDecimal(used, delta)
  return next.startsWith('-') ? '0' : next
}

/** 同上，给画图用的浮点数。 */
export const usedAfter = (row: DrawdownRuler, movePct: number): number => Number(usedAfterText(row, movePct))

/** 假设涨跌后到线了没有（只用于滑杆上的假设；真的碰没碰线看引擎的 tripped）。 */
export const reachesAfter = (row: DrawdownRuler, movePct: number): boolean =>
  !!row.line && compareDecimal(usedAfterText(row, movePct), row.line.stop) >= 0

/** 回撤要到 used，所有持仓得一起涨跌百分之几；没有敞口是 null。多头最多跌 100%。 */
export function moveFor({ line, exposure }: DrawdownRuler, used: number): number | null {
  if (!line || !exposure) return null
  return Math.max(-100, ((Number(line.used) - used) / exposure) * 100)
}

/** 所有持仓一起涨跌 movePct 后会碰线的实例（已碰线的不算，算不准的不猜）。 */
export const hitsAt = (rulers: readonly DrawdownRuler[], movePct: number): string[] =>
  rulers
    .filter(
      (row) =>
        row.state === 'line' && row.blind.length === 0 && !!row.exposure && !!row.line && reachesAfter(row, movePct),
    )
    .map((row) => row.id)
