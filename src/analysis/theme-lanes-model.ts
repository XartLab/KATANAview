// SPDX-License-Identifier: AGPL-3.0-only
import { themesOfReasons } from '@katanaview/market/cn-themes'
import { sealedToday } from './desk-model'
import { isAuction, minuteOf } from './ladder-replay-model'
import type { TableRow } from './table-rows'

// 「题材龙头」（#3124）的数：今天封住的票按题材分成一条条跑道，每只票落在它首封的那一分钟。
// 一只票有几个题材就进几条跑道；只有一只票的题材不单开一条，这些票合成最后一条「没有同伴的」，所以每只涨停至少出现一次。

export type LaneStock = {
  code: string
  name: string
  /** 几连板。 */
  streak: number
  /** 首封是第几分钟；上游没给是 null，当开盘就封着。 */
  minute: number
  /** 集合竞价就封上的：摆在 09:30，字上写竞价。 */
  auction: boolean
  /** 开过几次板。 */
  opens: number
  /** 涨停原因全文。 */
  reasons: string
}

export type ThemeLane = {
  /** null 是「没有同伴的」。 */
  theme: string | null
  stocks: readonly LaneStock[]
  /** 最近几个交易日这个题材各几只涨停，旧到新，今天在最后；没取到的那天是 null。 */
  days: readonly (number | null)[]
}

const DAYS = ['day1', 'day2', 'day3', 'day4', 'day5'] as const

const byTime = (a: LaneStock, b: LaneStock) => a.minute - b.minute || b.streak - a.streak || (a.code < b.code ? -1 : 1)

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 连板数取涨停池的：涨停原因表写的是「8 天 4 板」，中间断过，不是连着 4 板。池子里没有的当首板。 */
export function laneStocks(reasons: readonly TableRow[], limitUp: readonly TableRow[]): LaneStock[] {
  const rows = sealedToday(limitUp, reasons)
  const streaks = new Map(limitUp.map((row) => [row.symbol, row.streak]))
  return rows
    .map((row) => {
      const at = typeof row.firstSealedAt === 'number' ? minuteOf(row.firstSealedAt) : 0
      return {
        code: text(row.symbol),
        name: text(row.name),
        streak: Math.max(1, Number(streaks.get(row.symbol) ?? 1) || 1),
        minute: Math.max(0, at),
        auction: typeof row.firstSealedAt === 'number' && isAuction(row.firstSealedAt),
        opens: typeof row.opens === 'number' ? row.opens : 0,
        reasons: typeof row.reasons === 'string' ? row.reasons : '',
      }
    })
    .filter((stock) => stock.code !== '')
    .sort(byTime)
}

export function themeLanes(stocks: readonly LaneStock[], matrix: readonly TableRow[]): ThemeLane[] {
  const byTheme = new Map<string, LaneStock[]>()
  for (const stock of stocks)
    for (const theme of themesOfReasons(stock.reasons)) byTheme.set(theme, [...(byTheme.get(theme) ?? []), stock])
  const history = new Map(
    matrix.map((row) => [
      text(row.theme),
      DAYS.map((day) => (typeof row[day] === 'number' ? (row[day] as number) : null)),
    ]),
  )
  const lanes: ThemeLane[] = [...byTheme]
    .filter(([, members]) => members.length >= 2)
    .map(([theme, members]) => ({ theme, stocks: members, days: history.get(theme) ?? [] }))
  const paired = new Set(lanes.flatMap((lane) => lane.stocks.map((stock) => stock.code)))
  const alone = stocks.filter((stock) => !paired.has(stock.code))
  return alone.length > 0 ? [...lanes, { theme: null, stocks: alone, days: [] }] : lanes
}

export type LaneRow = {
  lane: ThemeLane
  /** 到这一分钟封过的。 */
  sealed: readonly LaneStock[]
  /** 这一分钟之后还有几只封上来。 */
  later: number
  /** 带头的：连板最高的，同高封得最早的；还没有是 null。 */
  leader: LaneStock | null
}

const byLead = (a: LaneStock, b: LaneStock) => b.streak - a.streak || a.minute - b.minute

/** 到第 m 分钟时每条跑道的样子：已封多的在前，一样多看谁先到这个数；「没有同伴的」总在最后，一只都还没封的题材不列。 */
export function lanesAt(lanes: readonly ThemeLane[], m: number): LaneRow[] {
  return lanes
    .map((lane) => {
      const sealed = lane.stocks.filter((stock) => stock.minute < m + 1)
      return {
        lane,
        sealed,
        later: lane.stocks.length - sealed.length,
        leader: [...sealed].sort(byLead)[0] ?? null,
      }
    })
    .filter((row) => row.sealed.length > 0)
    .sort(
      (a, b) =>
        Number(a.lane.theme === null) - Number(b.lane.theme === null) ||
        b.sealed.length - a.sealed.length ||
        a.sealed.at(-1)!.minute - b.sealed.at(-1)!.minute,
    )
}

export type LaneTag = { stock: LaneStock; x: number; line: number; width: number }

/**
 * 一条跑道上名字怎么摆：每个名字的左边对着它封板的时刻，挤在一起的往下换一行，最多 lines 行；
 * 都占着就顺着最早空出来的那一行往右挪，所以名字不会盖住名字。右边放不下的往左收，还放不下的不写，算进 rest。
 */
export function placeTags(
  stocks: readonly LaneStock[],
  width: number,
  lines: number,
  xOf: (minute: number) => number,
  widthOf: (stock: LaneStock) => number,
): { tags: LaneTag[]; lines: number; rest: number } {
  const ends: number[] = []
  const tags: LaneTag[] = []
  let rest = 0
  for (const stock of stocks) {
    const need = widthOf(stock)
    const want = Math.max(0, Math.min(xOf(stock.minute), width - need))
    let line = ends.findIndex((end) => end <= want)
    if (line < 0 && ends.length < lines) line = ends.length
    if (line < 0) line = ends.indexOf(Math.min(...ends))
    const x = Math.max(want, ends[line] ?? 0)
    if (x + need > width + 0.5) {
      rest++
      continue
    }
    ends[line] = x + need + 6
    tags.push({ stock, x, line, width: need })
  }
  return { tags, lines: Math.max(1, ends.length), rest }
}
