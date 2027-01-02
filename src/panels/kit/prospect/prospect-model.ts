// SPDX-License-Identifier: AGPL-3.0-only
import type { Expectation } from '@katanaview/market/wire/trading'

// 「接下来」图：把回测里的每一笔成段重抽，铺出一批可能的未来。
// 停机规则跟 paper-strategies.ts 一致：当天盈亏（含浮亏）碰到单日上限就停，不再恢复。

const DAY_MS = 86_400_000
// 引擎按北京时间切天。
const DAY_OFFSET_MS = 8 * 3_600_000
export const HORIZON_DAYS = 30
/** 少于这么多笔，重抽只是在重复那几笔，不画未来。 */
export const MIN_TRADES = 10
const PATHS = 1000
const MAX_DRAWS = 3_000_000
/** 一段最多连着抽几笔：保住连亏连赚。 */
const RUN_LENGTH = 5

/** 每一份数量的盈亏。low 是这笔途中最深的浮亏，不大于 0。 */
export type Step = { time: number; pnl: number; low: number }
/** open 是这段时间里有几成日子开盘：全天交易的是 1，股票约七成；openDays 是一共开了几天。 */
export type Past = { steps: Step[]; from: number; to: number; open: number; openDays: number }
/** 回测用的那段行情：头尾时刻，和有 K 线的天数。 */
export type Span = { from: number; to: number; days: number }
export type Day = { day: number; low: number }

const dayOf = (time: number) => Math.floor((time + DAY_OFFSET_MS) / DAY_MS)

type ClosedTrade = { pnl: number; maxDrawdown: number; quantity: number; exitTime: number | null; open: boolean }

export function spanOf(times: readonly number[], intervalMs: number): Span {
  const from = times[0] ?? 0
  return { from, to: (times.at(-1) ?? from) + intervalMs, days: new Set(times.map(dayOf)).size }
}

export function pastOf(trades: readonly ClosedTrade[], { from, to, days }: Span): Past {
  const steps: Step[] = []
  for (const trade of trades) {
    if (trade.open || trade.exitTime === null || !(trade.quantity > 0)) continue
    const pnl = trade.pnl / trade.quantity
    steps.push({ time: trade.exitTime, pnl, low: Math.min(0, pnl, -Math.abs(trade.maxDrawdown) / trade.quantity) })
  }
  const open = Math.min(1, days / Math.max(1, dayOf(to - 1) - dayOf(from) + 1))
  return {
    steps: steps.sort((a, b) => a.time - b.time),
    from,
    to: Math.max(to, from + 1),
    open,
    // 天天开盘的按时长算，头尾不满一天也准；有休市的按开盘日数。
    openDays: Math.max(1, open < 1 ? days : (to - from) / DAY_MS),
  }
}

/** 回测里有平仓的每一天，当天最深亏到哪。 */
export function pastDays(past: Past): Day[] {
  const days: Day[] = []
  let total = 0
  for (const step of past.steps) {
    const day = dayOf(step.time)
    let last = days.at(-1)
    if (last?.day !== day) {
      total = 0
      last = { day, low: 0 }
      days.push(last)
    }
    last.low = Math.min(last.low, total + step.low)
    total += step.pnl
    last.low = Math.min(last.low, total)
  }
  return days
}

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/** 每条路按天存：totals 是收盘时的累计，lows 是当天最深亏到哪。都按一份数量算。 */
export type Futures = { paths: number; days: number; totals: Float64Array; lows: Float64Array }

export function futuresOf(past: Past, days = HORIZON_DAYS, seed = 20260101): Futures | null {
  const { steps } = past
  if (steps.length < MIN_TRADES) return null
  // 休市的日子不下单，那几天的笔数都落在开盘日里。
  const perDay = steps.length / past.openDays
  const paths = Math.max(200, Math.min(PATHS, Math.floor(MAX_DRAWS / (perDay * days))))
  const totals = new Float64Array(paths * days)
  const lows = new Float64Array(paths * days)
  const draw = random(seed)
  for (let path = 0; path < paths; path += 1) {
    let total = 0
    let owed = draw()
    let opening = draw()
    let at = 0
    let left = 0
    for (let day = 0; day < days; day += 1) {
      let today = 0
      let low = 0
      opening += past.open
      const trading = opening >= 1
      if (trading) opening -= 1
      for (owed += trading ? perDay : 0; trading && owed >= 1; owed -= 1) {
        if (left === 0) {
          at = Math.floor(draw() * steps.length)
          left = RUN_LENGTH
        }
        const step = steps[at]!
        low = Math.min(low, today + step.low, today + step.pnl)
        today += step.pnl
        at = (at + 1) % steps.length
        left -= 1
      }
      total += today
      totals[path * days + day] = total
      lows[path * days + day] = low
    }
  }
  return { paths, days, totals, lows }
}

export type Outlook = {
  /** 每条路在第几天停机；没停是 days。 */
  stopped: Uint16Array
  /** 每条路每天收盘的累计，停机后不再变。已乘数量。 */
  totals: Float64Array
  /** 每天的第 5、25、50、75、95 百分位。 */
  bands: Float64Array[]
  stopShare: number
  median: number
  bad: number
}

const SHARES = [0.05, 0.25, 0.5, 0.75, 0.95]

/** 换数量或上限时只重读这一批路，不重抽：变的只有你拖的那个数。 */
export function outlookOf(futures: Futures, quantity: number, limit: number): Outlook {
  const { paths, days } = futures
  const stopped = new Uint16Array(paths).fill(days)
  const totals = new Float64Array(paths * days)
  let halted = 0
  for (let path = 0; path < paths; path += 1) {
    let end: number | null = null
    for (let day = 0; day < days; day += 1) {
      const at = path * days + day
      if (end === null && futures.lows[at]! * quantity <= -limit) {
        // 停机只停开新仓，手上的仓位还在：碰线那天回测亏得更多，就按更多的算。
        end = Math.min((day === 0 ? 0 : totals[at - 1]!) - limit, futures.totals[at]! * quantity)
        stopped[path] = day
        halted += 1
      }
      totals[at] = end ?? futures.totals[at]! * quantity
    }
  }
  const bands = SHARES.map(() => new Float64Array(days))
  const column = new Float64Array(paths)
  for (let day = 0; day < days; day += 1) {
    for (let path = 0; path < paths; path += 1) column[path] = totals[path * days + day]!
    column.sort()
    SHARES.forEach((share, index) => {
      bands[index]![day] = column[Math.min(paths - 1, Math.floor(share * paths))]!
    })
  }
  return {
    stopped,
    totals,
    bands,
    stopShare: halted / paths,
    median: bands[2]![days - 1]!,
    bad: bands[0]![days - 1]!,
  }
}

/** 起手的上限：回测里最坏的一天再多留一半。 */
export function startLimit(past: Past, quantity: number): number | null {
  const worst = Math.min(0, ...pastDays(past).map((day) => day.low)) * quantity
  if (worst === 0) return null
  return Number((-worst * 1.5).toPrecision(2))
}

/** 起手的数量：回测里每笔数量的中位数。 */
export function startQuantity(trades: readonly ClosedTrade[], step: number): number | null {
  const sizes = trades
    .map((trade) => trade.quantity)
    .filter((size) => size > 0)
    .sort((a, b) => a - b)
  const middle = sizes[Math.floor(sizes.length / 2)]
  if (middle === undefined) return null
  if (!(step > 0)) return Number(middle.toPrecision(3))
  const count = Math.floor(middle / step + 1e-9)
  return count > 0 ? Number((count * step).toPrecision(12)) : step
}

const TAIL_DAYS = 18
const TAIL_POINTS = 80

/** 随策略一起存下的范围：上线以后拿真实走势跟它比，不用再跑一遍回测。 */
export function expectationOf(past: Past, outlook: Outlook, quantity: number): Expectation {
  const round = (value: number) => Number(value.toPrecision(6))
  const tail = [{ day: 0, total: 0 }]
  let total = 0
  for (let index = past.steps.length - 1; index >= 0; index -= 1) {
    const step = past.steps[index]!
    const day = (step.time - past.to) / DAY_MS
    if (day < -TAIL_DAYS) break
    total += step.pnl
    tail.push({ day: round(day), total: round(-total * quantity) })
  }
  const every = Math.ceil(tail.length / TAIL_POINTS)
  return {
    days: outlook.bands[0]!.length,
    bands: outlook.bands.map((band) => Array.from(band, round)),
    past: tail.filter((_, index) => index % every === 0).reverse(),
  }
}

/** 第 day 天（可以不是整天）的五条分位线。 */
export const bandsAt = (expect: Expectation, day: number): number[] =>
  expect.bands.map((band) => {
    const at = Math.min(band.length, Math.max(0, day))
    const left = Math.floor(at)
    const from = left === 0 ? 0 : band[left - 1]!
    const to = band[Math.min(band.length - 1, left)]!
    return from + (to - from) * (at - left)
  })

export type Standing = 'under' | 'within' | 'over'

export function standingOf(expect: Expectation, day: number, total: number): Standing {
  const bands = bandsAt(expect, day)
  if (total < bands[0]!) return 'under'
  return total > bands[4]! ? 'over' : 'within'
}
