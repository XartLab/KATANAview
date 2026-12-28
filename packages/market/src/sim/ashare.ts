// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart/datafeed'
import type { AdjustFactor } from '../adjust'
import { isTradingDay, limitPrices, localClock, rulesFor, type SessionPhase } from '../rules'
import { SIM_EPOCH, MINUTE, minuteIndex, priceAt, round, type SimInstrument } from './minute'
import { minuteNodes } from './path'

// 模拟 A 股（#455，决策记录 0009、0019）：模拟市场的价格路径是 7×24 连续的，A 股品种在它上面叠两样东西——
// 1. 开市时段：只有交易所规则（rules.ts 的 rulesFor）里连续竞价与收盘集合竞价的分钟出柱，午休、盘前、收盘后、周末与休市日没有柱。
//    收盘集合竞价那三分钟也出柱，是行情软件通行的「一天 240 根分钟线」口径；开盘集合竞价、盘后固定价格交易不出柱。
// 2. 昨收与涨跌停：每个交易日有一个交易所口径的昨收（上一个交易日的收盘价），当天所有价格夹在 limitPrices 算出的涨跌停价之间，
//    价格走到涨跌停价就停在那里，原始路径回到区间里就是开板。
// 规则本身（时段、幅度、最小价位）一律问 rules.ts，这里不另写一套。
// 昨收不能靠「上一天夹完的价格」递推着读 K 线，所以按交易日从 SIM_EPOCH 往后逐日算一遍，结果按品种缓存：
// 当天收盘价 = 夹在（昨收 ± 涨跌幅）里的原始路径收盘值，下一个交易日的昨收就是它。
// 3. 除权除息（#460，SimSpec.exRights）：路径本身当成前复权价。除权日之前的不复权价 = 路径价 × 比例（exRightsOf），
//    除权日那天的昨收是交易所口径的除权参考价（前收 − 每股红利）÷（1 + 每股送转），所以除权日的价格跳下来、涨跌停照参考价算。
//    比例取成让参考价正好等于路径价：前一个交易日收盘时路径价 P，不复权前收 =（1 + 送转）P + 红利，参考价 = P。
//    复权因子（simAdjustFactors）按交易所口径从实际的不复权前收与参考价算（前收 ÷ 参考价），跟真实数据源给的是同一种数。
//    只调 K 线与昨收；逐笔、盘口还是路径价（除权日之前的逐笔看起来就是前复权价），模拟市场这一处不自洽，只影响除权日之前的逐笔。

const DAY = 86_400_000
const BAR_PHASES: ReadonlySet<SessionPhase> = new Set(['continuous', 'close_auction'])

/** UTC 毫秒的一段 [from, to)。 */
type Span = readonly [number, number]

const hasSessionsCache = new Map<string, boolean>()

/** 这个模拟品种按交易所时段开市（交易所有规则）。加密品种是 7×24，没有规则，返回 false。 */
export function hasSessions(instrument: SimInstrument): boolean {
  let known = hasSessionsCache.get(instrument.ref)
  if (known === undefined) {
    known = rulesFor(instrument, SIM_EPOCH) !== null
    hasSessionsCache.set(instrument.ref, known)
  }
  return known
}

const clockMs = (clock: string) => (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))) * MINUTE

const spanCache = new Map<string, readonly Span[]>()

/** 这一天（UTC 零点 dayStart 起的一天）里出柱的时段；不开市是空。交易所当地的交易日落在同一个 UTC 日里（上海 UTC+8，9:15–15:30 是 UTC 1:15–7:30）。 */
export function barSpans(instrument: SimInstrument, dayStart: number): readonly Span[] {
  const key = `${instrument.ref}:${dayStart}`
  let spans = spanCache.get(key)
  if (spans) return spans
  spans = []
  const noon = dayStart + DAY / 2
  const rules = rulesFor(instrument, noon)
  if (rules) {
    const local = localClock(noon, rules.timeZone)
    if (isTradingDay(local.date, rules.calendar)) {
      // 当地零点的 UTC 毫秒 = 当地日期的零点（按 UTC 写）减时区偏移；偏移从正午这一刻的当地钟点反推。
      const offset = Date.parse(`${local.date}T${local.clock}:00Z`) - noon
      const midnight = Date.parse(`${local.date}T00:00:00Z`) - offset
      const merged: [number, number][] = []
      for (const session of rules.sessions) {
        if (!BAR_PHASES.has(session.phase)) continue
        const from = midnight + clockMs(session.from)
        const to = midnight + clockMs(session.to)
        const last = merged.at(-1)
        if (last && last[1] === from) last[1] = to
        else merged.push([from, to])
      }
      spans = merged
    }
  }
  spanCache.set(key, spans)
  return spans
}

const dayOf = (time: number) => Math.floor(time / DAY) * DAY

/** 这一天里可以报单的时段（集合竞价与连续竞价），带阶段与能不能撤单；不开市是空。时刻换算同 barSpans。 */
export type PhaseSpan = { from: number; to: number; phase: SessionPhase; cancellable: boolean }
const ORDER_PHASES: ReadonlySet<SessionPhase> = new Set(['open_auction', 'continuous', 'close_auction'])
const phaseCache = new Map<string, readonly PhaseSpan[]>()

export function orderPhases(instrument: SimInstrument, dayStart: number): readonly PhaseSpan[] {
  const key = `${instrument.ref}:${dayStart}`
  let spans = phaseCache.get(key)
  if (spans) return spans
  const out: PhaseSpan[] = []
  const noon = dayStart + DAY / 2
  const rules = rulesFor(instrument, noon)
  if (rules) {
    const local = localClock(noon, rules.timeZone)
    if (isTradingDay(local.date, rules.calendar)) {
      const offset = Date.parse(`${local.date}T${local.clock}:00Z`) - noon
      const midnight = Date.parse(`${local.date}T00:00:00Z`) - offset
      for (const session of rules.sessions) {
        if (!ORDER_PHASES.has(session.phase)) continue
        out.push({
          from: midnight + clockMs(session.from),
          to: midnight + clockMs(session.to),
          phase: session.phase,
          cancellable: session.cancellable,
        })
      }
    }
  }
  spans = out
  phaseCache.set(key, spans)
  return spans
}

/** 这一分钟（开始时间 time）出不出柱。 */
export const isBarMinute = (instrument: SimInstrument, time: number): boolean =>
  barSpans(instrument, dayOf(time)).some(([from, to]) => time >= from && time < to)

/** [from, to) 里有没有出柱的分钟。 */
export function hasBarsIn(instrument: SimInstrument, from: number, to: number): boolean {
  for (let day = dayOf(from); day < to; day += DAY)
    if (barSpans(instrument, day).some(([start, end]) => start < to && end > from)) return true
  return false
}

type ExRights = { day: number; scale: number }
const exRightsCache = new Map<string, ExRights | null>()

/** 这个品种的除权除息日（UTC 0 点）与除权日之前的价格比例；没有除权的是 null。 */
function exRightsOf(instrument: SimInstrument): ExRights | null {
  const event = instrument.sim.exRights
  if (!event) return null
  let known = exRightsCache.get(instrument.ref)
  if (known === undefined) {
    const day = Date.parse(`${event.date}T00:00:00Z`)
    let before = day - DAY
    while (before > dayOf(SIM_EPOCH) && !barSpans(instrument, before).length) before -= DAY
    const spans = barSpans(instrument, before)
    const end = minuteIndex(spans[spans.length - 1][1])
    const path = priceAt(instrument.sim, minuteNodes(instrument.sim.seed, end, end)[0])
    known = { day, scale: 1 + event.bonus + event.cash / path }
    exRightsCache.set(instrument.ref, known)
  }
  return known
}

/** 路径价（已按精度取整）在 time 那一刻的不复权价：除权日之前乘比例再取整。 */
function unadjusted(instrument: SimInstrument, ex: ExRights | null, time: number, price: number): number {
  return ex && time < ex.day ? round(price * ex.scale, instrument.precision) : price
}

export type DayReference = {
  /** 交易所口径的昨收：上一个交易日的收盘价（第一个交易日是品种的起点价）。 */
  prevClose: number
  /** 这一天的收盘价（夹过涨跌停）。 */
  close: number
  /** 涨跌停价；这一天不设涨跌幅时没有。 */
  limits: { up: number; down: number } | null
}

type Chain = { next: number; last: number; days: Map<number, DayReference> }
const chains = new Map<string, Chain>()

function limitsOn(instrument: SimInstrument, dayStart: number, prevClose: number) {
  const rules = rulesFor(instrument, dayStart + DAY / 2)
  return rules ? limitPrices(rules, prevClose, rules.tickSize ?? instrument.tickSize) : null
}

const clampTo = (price: number, limits: DayReference['limits']) =>
  limits ? Math.min(limits.up, Math.max(limits.down, price)) : price

/** 这一天的昨收、收盘与涨跌停价；不开市的日子是 null。逐日往后算到这一天为止，算过的不重算。 */
export function dayReference(instrument: SimInstrument, dayStart: number): DayReference | null {
  let chain = chains.get(instrument.ref)
  if (!chain) {
    chain = { next: dayOf(SIM_EPOCH), last: round(instrument.sim.price, instrument.precision), days: new Map() }
    chains.set(instrument.ref, chain)
  }
  const ex = exRightsOf(instrument)
  const event = instrument.sim.exRights
  for (let day = chain.next; day <= dayStart; day += DAY) {
    const spans = barSpans(instrument, day)
    if (!spans.length) continue
    // 除权日的昨收是除权（息）参考价（ashare 规则的出处见 adjust.ts 的 exRightsRatio），按最小价位取整。
    const prevClose =
      ex && event && day === ex.day
        ? round((chain.last - event.cash) / (1 + event.bonus), instrument.precision)
        : chain.last
    const limits = limitsOn(instrument, day, prevClose)
    const end = minuteIndex(spans[spans.length - 1][1])
    const path = round(priceAt(instrument.sim, minuteNodes(instrument.sim.seed, end, end)[0]), instrument.precision)
    const close = clampTo(unadjusted(instrument, ex, day, path), limits)
    chain.days.set(day, { prevClose, close, limits })
    chain.last = close
  }
  chain.next = Math.max(chain.next, dayStart + DAY)
  return chain.days.get(dayStart) ?? null
}

/**
 * 路径上的一根柱换成交易所的样子：除权日之前的乘除权比例（不复权价），再夹进它所在交易日的涨跌停价；高低跟着开收一起夹，OHLC 仍然自洽。
 */
export function clampBar(instrument: SimInstrument, bar: Bar): Bar {
  const limits = dayReference(instrument, dayOf(bar.time))?.limits
  const ex = exRightsOf(instrument)
  if (!limits && !(ex && bar.time < ex.day)) return bar
  const fit = (price: number) => clampTo(unadjusted(instrument, ex, bar.time, price), limits ?? null)
  return { ...bar, open: fit(bar.open), high: fit(bar.high), low: fit(bar.low), close: fit(bar.close) }
}

/** now 之前最近一个已经开盘的交易日（第一段开始时间 ≤ now）的零点；SIM_EPOCH 之前没有。 */
export function latestOpenedDay(instrument: SimInstrument, now: number): number | null {
  for (let day = dayOf(now); day >= dayOf(SIM_EPOCH); day -= DAY) {
    const spans = barSpans(instrument, day)
    if (spans.length && spans[0][0] <= now) return day
  }
  return null
}

/**
 * 模拟 A 股的后复权因子（#460，同新浪 hfq.js 的口径）：除权日起是「除权前一天的不复权收盘价 ÷ 除权参考价」，之前是 1。
 * 没有除权的品种是空表。
 */
export function simAdjustFactors(instrument: SimInstrument): AdjustFactor[] {
  const ex = exRightsOf(instrument)
  const reference = ex ? dayReference(instrument, ex.day) : null
  if (!ex || !reference) return []
  let before = ex.day - DAY
  while (!dayReference(instrument, before)) before -= DAY
  return [{ time: ex.day, factor: dayReference(instrument, before)!.close / reference.prevClose }]
}
