// SPDX-License-Identifier: AGPL-3.0-only
import { QUEUE_LOCK, QUEUE_MINUTES } from '@katanaview/market/cn-auction-queue'
import { previousTradingDay } from '@katanaview/market/rules'
import { dayOf } from './ladder-replay-model'
import type { TableRow } from './table-rows'

// 内置工具「涨停还剩几只」（#3124）的纯计算：9:15 到 9:25 每分钟谁挂在涨停价上、谁掉了、还差多少买单没撮合。
// 「掉了」不都是撤单：9:20 起不能撤，再掉是卖单把价压下来了。
// 搬自 XartLab/design-pipeline 的样例 examples/a-share-board（盘前 · 涨停还剩几只），并进来的能力：
// - TSP A01（shy3130/tick-stock-panel，MIT，2026-12-25 读）：竞价强的票收盘怎么样，这里写开盘后封住没有。
// - 复盘吧 Z35、Z91：竞价里按昨天几板分开看，封单额占流通多少。

export { QUEUE_LOCK, QUEUE_MINUTES }

export type HoldPoint = { matched: number; rest: number }
export type HoldStock = {
  code: string
  name: string
  /** 昨天几板；0 是昨天没涨停，null 是不知道。 */
  boards: number | null
  cap: number | null
  /** 第几分钟挂在涨停价上的数；不在涨停价上是 null。 */
  points: readonly (HoldPoint | null)[]
  /** 开盘以后：封住、没封住；还不知道是 null。 */
  after: boolean | null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function pointsOf(trail: unknown): (HoldPoint | null)[] {
  const points = Array.from({ length: QUEUE_MINUTES }, (): HoldPoint | null => null)
  let parsed: unknown
  try {
    parsed = typeof trail === 'string' ? JSON.parse(trail) : null
  } catch {
    return points
  }
  if (!Array.isArray(parsed)) return points
  for (const item of parsed) {
    if (!Array.isArray(item)) continue
    const [minute, matched, rest] = item.map(num)
    if (minute != null && matched != null && rest != null && minute in points) points[minute] = { matched, rest }
  }
  return points
}

/** 最后一次挂着是第几分钟。 */
const lastOn = (stock: HoldStock): number => [...stock.points].findLastIndex((point) => point !== null)
/** 没撮合的买单占流通；缺流通市值按 0。 */
export const weightOf = (stock: HoldStock, minute: number): number =>
  stock.cap ? (stock.points[minute]?.rest ?? 0) / stock.cap : 0

type Side = readonly TableRow[] | null
const timeIn = (rows: readonly TableRow[], key: string): number | null =>
  rows.map((row) => num(row[key])).find((time) => time !== null) ?? null

/**
 * 昨天几板、开盘后封住没有，分别从哪张表来；没有能用的表是 null（不知道）。两张表都认票自己带的时刻，不认 asOf 的日子：
 * 开盘前它们给的还是上一个交易日的，那时「昨日涨停」（prev）说的是前天，昨天几板要看梯队。今天封住没有等到 09:30 才算。
 */
export function sidesOf(
  prev: readonly TableRow[],
  ladder: readonly TableRow[],
  ladderAsOf: number | null,
  day: string,
): { prev: Side; after: Side } {
  if (day === '') return { prev: null, after: null }
  const before = previousTradingDay(day, 'cn')
  const [prevTime, ladderTime] = [timeIn(prev, 'prevSealedAt'), timeIn(ladder, 'firstSealedAt')]
  const ladderDate = ladderTime === null ? null : dayOf(ladderTime)
  const sealed = ladder.filter((row) => row.status === 'sealed')
  return {
    prev:
      prevTime !== null && dayOf(prevTime) === before
        ? prev
        : ladderDate === before
          ? sealed.map((row) => ({ symbol: row.symbol, prevStreak: row.tier }))
          : null,
    after: ladderDate === day && (ladderAsOf ?? 0) >= Date.parse(`${day}T09:30:00+08:00`) ? sealed : null,
  }
}

/** 涨停池（昨日涨停、连板梯队都从它来）不收 ST：不在里面不等于没涨停。 */
export const isSt = (name: string): boolean => name.includes('ST')

/** queue 是 cn.auctionQueue，prev 是昨天涨停的（昨天几板），after 是今天封住的；不知道传 null。 */
export function holdStocks(queue: readonly TableRow[], prev: Side, after: Side): HoldStock[] {
  const boards = prev && new Map(prev.map((row) => [row.symbol, num(row.prevStreak) ?? 1]))
  const sealed = after && new Set(after.map((row) => row.symbol))
  return queue
    .flatMap((row): HoldStock[] => {
      if (typeof row.symbol !== 'string') return []
      const name = typeof row.name === 'string' ? row.name : row.symbol
      return [
        {
          code: row.symbol,
          name,
          boards: boards ? (boards.get(row.symbol) ?? (isSt(name) ? null : 0)) : null,
          cap: num(row.floatMarketCap),
          points: pointsOf(row.trail),
          after: sealed ? sealed.has(row.symbol) || (isSt(name) ? null : false) : null,
        },
      ]
    })
    .filter((stock) => lastOn(stock) >= 0)
    .sort((a, b) => {
      const [left, right] = [lastOn(a), lastOn(b)]
      return right - left || weightOf(b, right) - weightOf(a, left)
    })
}

/** 哪几分钟存到了（表里每行都带着同一份）：存到了、谁都不在涨停价上，是都掉了，不是没存。 */
export function recordedOf(queue: readonly TableRow[]): number[] {
  const minutes = queue[0]?.minutes
  try {
    const parsed: unknown = typeof minutes === 'string' ? JSON.parse(minutes) : null
    return Array.isArray(parsed)
      ? parsed.filter((minute): minute is number => Number.isInteger(minute) && minute >= 0 && minute < QUEUE_MINUTES)
      : []
  } catch {
    return []
  }
}

export type HoldState = 'on' | 'gone' | 'wait'
export function stateAt(stock: HoldStock, minute: number): HoldState {
  if (stock.points[minute]) return 'on'
  return stock.points.slice(0, minute).some((point) => point !== null) ? 'gone' : 'wait'
}
/** 掉了的是哪一分钟起不在的（按存到的分钟算）；没掉是 null。 */
export function goneAt(stock: HoldStock, minute: number, recorded: readonly number[]): number | null {
  if (stateAt(stock, minute) !== 'gone') return null
  const last = stock.points.slice(0, minute).findLastIndex((point) => point !== null)
  return recorded.find((item) => item > last) ?? minute
}

/** 每分钟挂着几只，其中几只到最后都在。 */
export function countsOf(stocks: readonly HoldStock[], recorded: readonly number[]) {
  const last = recorded.at(-1)
  return recorded.map((minute) => {
    const on = stocks.filter((stock) => stock.points[minute])
    return {
      minute,
      on: on.length,
      stay: last === undefined ? 0 : on.filter((stock) => stock.points[last]).length,
    }
  })
}

/** 这一分钟跟第一分钟比：走了几只、新来几只，一共还有多少买单没撮合。 */
export function momentOf(stocks: readonly HoldStock[], recorded: readonly number[], minute: number) {
  const first = recorded[0] ?? 0
  const on = stocks.filter((stock) => stock.points[minute])
  return {
    on: on.length,
    gone: stocks.filter((stock) => stateAt(stock, minute) === 'gone').length,
    came: on.filter((stock) => !stock.points[first]).length,
    rest: on.reduce((sum, stock) => sum + Math.max(0, stock.points[minute]!.rest), 0),
  }
}

/** 昨天几板分组：3 板以上、2 板、首板、昨天没涨停、不知道。 */
export const HOLD_GROUPS = [3, 2, 1, 0, -1] as const
export type HoldGroup = (typeof HOLD_GROUPS)[number]
export const holdGroupOf = (boards: number | null): HoldGroup =>
  boards === null ? -1 : boards >= 3 ? 3 : boards === 2 ? 2 : boards === 1 ? 1 : 0

export type HoldShow = 'all' | 'on' | 'gone'
export const showOf = (value: unknown): HoldShow => (value === 'on' || value === 'gone' ? value : 'all')
