// SPDX-License-Identifier: AGPL-3.0-only
import type { AuctionCloseInput } from '@katanaview/market/cn-auction-close'
import type { RecapEvent, RecapInput, RecapSeries } from '@katanaview/market/cn-recap-sessions'
import { isTradingDay } from '@katanaview/market/rules'
import { beijingDate, openAuctionAt, settledAt } from './brief/judge'
import { staleOf, type Stale } from './format'
import type { TableRow } from './table-rows'

// 复盘四段与竞价对照（#2704）的取数到纯函数输入（纯函数在市场包 cn-recap-sessions.ts、cn-auction-close.ts）。
// query 取来的表里单位是 % 的列已经换成小数（functions.ts），这里换回百分数交给纯函数。
// 只用那一天的数（PIT）：分时与异动按北京时间的日子筛，别的日子的行一律不要；异动表全是别的日子的，整列给 null（不知道），不写 0。

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000

/** 比的三个指数（#2704：上证、深成、创业板），第一个是看走势的主指数。 */
export const RECAP_INDICES = ['000001.XSHG', '399001.XSHE', '399006.XSHE'] as const
/** 两市成交额：沪市综指加深证综指（同「分时」工具的口径，ashare-tools.ts 的 cnIntraday）。 */
export const RECAP_TURNOVER = ['000001.XSHG', '399106.XSHE'] as const

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const dayOf = (time: number) => new Date(time + BEIJING).toISOString().slice(0, 10)
const minuteOf = (time: number) => Math.floor(((time + BEIJING) % DAY) / 60_000)

/** 分时表 → 一条指数的输入：只留 date 那一天、这个品种的行。昨收优先用表里的 prevClose 列（#2661 加的），没有就由价与涨跌幅反推。 */
export function seriesOf(rows: readonly TableRow[], symbol: string, date: string): RecapSeries {
  const mine = rows
    .filter((row) => row.symbol === symbol && typeof row.time === 'number' && dayOf(row.time) === date)
    .sort((a, b) => (a.time as number) - (b.time as number))
  let prevClose: number | null = null
  const points = mine.flatMap((row) => {
    const price = num(row.price)
    if (price === null) return []
    const given = num(row.prevClose)
    const change = num(row.changePercent)
    prevClose ??= given ?? (change !== null && change > -1 ? price / (1 + change) : null)
    return [
      {
        minute: minuteOf(row.time as number),
        price,
        cumAmount: num(row.cumAmount),
        prevCumAmount: num(row.prevCumAmount),
      },
    ]
  })
  return { symbol, prevClose, points }
}

const KINDS: Readonly<Record<string, RecapEvent['kind']>> = {
  limit_up_seal: 'seal',
  limit_up_open: 'open',
  rocket_launch: 'rocket',
}

/**
 * 异动表 → 那一天的异动。上游只给最近一个交易日的（cn.changes 没有日期参数）：表里有别的日子的行、或表是空的而取数时刻不在那一天，
 * 就是给不了那一天的（null），不当成「那天没有异动」。涨跌幅换回百分数。
 */
export function eventsOf(rows: readonly TableRow[], date: string, asOf: number | null): RecapEvent[] | null {
  const dated = rows.filter((row) => typeof row.time === 'number')
  if (dated.some((row) => dayOf(row.time as number) !== date)) return null
  if (dated.length === 0 && (asOf === null || dayOf(asOf) !== date)) return null
  return dated.flatMap((row) => {
    const kind = KINDS[String(row.type)]
    if (!kind) return []
    const change = num(row.changePercent)
    return [
      {
        second: Math.floor((((row.time as number) + BEIJING) % DAY) / 1000),
        kind,
        symbol: String(row.symbol),
        name: typeof row.name === 'string' && row.name ? row.name : String(row.symbol),
        changePercent: change === null ? null : change * 100,
      },
    ]
  })
}

export function recapInput(
  intraday: readonly TableRow[],
  changes: readonly TableRow[] | null,
  changesAsOf: number | null,
  date: string,
): RecapInput {
  return {
    indices: RECAP_INDICES.map((symbol) => seriesOf(intraday, symbol, date)),
    turnover: RECAP_TURNOVER.map((symbol) => seriesOf(intraday, symbol, date)),
    events: changes === null ? null : eventsOf(changes, date, changesAsOf),
  }
}

/** 竞价榜、那天的快照、那天的涨停池 → 竞价对照的输入（百分数）。涨停池取不到给 null。 */
export function auctionCloseInput(
  auction: readonly TableRow[],
  snapshot: readonly TableRow[],
  limitUp: readonly TableRow[] | null,
  limit: number,
): AuctionCloseInput {
  const percent = (value: unknown) => {
    const n = num(value)
    return n === null ? null : n * 100
  }
  return {
    auction: auction.map((row) => ({
      symbol: String(row.symbol),
      name: typeof row.name === 'string' && row.name ? row.name : String(row.symbol),
      changePercent: percent(row.changePercent),
      amount: num(row.amount),
    })),
    close: new Map(snapshot.map((row) => [String(row.symbol), percent(row.changePercent)])),
    limitUp: limitUp ? new Set(limitUp.map((row) => String(row.symbol))) : null,
    limit,
  }
}

/**
 * 几张输入表里停住得最早的那张的停更说明（#2707 评审：定时重取失败时 query 保留旧行并带 stale，四段与竞价对照照旧画旧数，
 * 但要写「停在 14:32 · 原因」，不让人把停住的数当成当前盘面）。都没停是 null。
 */
export function earliestStale(...tables: readonly unknown[]): Stale | null {
  return tables
    .map((table) => staleOf(table))
    .reduce<Stale | null>((first, stale) => (stale && (!first || stale.at < first.at) ? stale : first), null)
}

/**
 * 竞价对照能不能对：看的是当天（没选交易日，或选的就是今天）、今天是交易日、已过 09:15 集合竞价开始、还没到收盘定稿（15:05）时，
 * 快照与涨停池还是盘中的（服务对当天与不写日子的请求直接问上游），不能当「收盘」写——这时返回 false（#2707 评审）。
 * 09:15 之前不写日子取到的是上一个交易日的竞价与收盘，对得上；往日的是存档，对得上。定稿时刻同稿件格（brief/judge.ts 的 settledAt）。
 */
export function auctionCloseReady(chosen: string | null, time: number): boolean {
  const today = beijingDate(time)
  const target = chosen ?? today
  if (target !== today || !isTradingDay(today, 'cn')) return true
  return time < openAuctionAt(today) || time >= settledAt(today)
}
