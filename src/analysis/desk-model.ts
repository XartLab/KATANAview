// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import type { TableRow } from './table-rows'
import { themesBySymbol } from '@katanaview/market/cn-themes'

// 「盘前盘中盘后」三格新画法的数（#3124，样子照用户认可的样例）：今天看什么、昨天涨停的今天怎样、盘后报头。只归并，不取数。

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
/** 北京时间比 UTC 早 8 小时，没有夏令时。 */
const BEIJING_MS = 8 * 3_600_000
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

export type FocusStock = { code: string; name: string; streak: string }
export type FocusTheme = {
  name: string
  /** 涨停几只。 */
  count: number
  /** 龙头的涨停原因：为什么炒它。 */
  why: string
  /** 涨停的那几只一共成交多少（元）；一只都没有数时是 null。 */
  amount: number | null
  stocks: FocusStock[]
}

/** 一个题材列几只领头的。 */
const LEADERS = 2

/** 今天看什么：涨停多的题材在前，每个题材给连板最高的两只（一样高取封得早的）。 */
export function focusThemes(
  themes: readonly TableRow[],
  reasons: readonly TableRow[],
  ladder: readonly TableRow[],
  limit: number,
): FocusTheme[] {
  const known = new Map(ladder.map((row) => [text(row.symbol), row]))
  const members = new Map<string, TableRow[]>()
  const bySymbol = themesBySymbol(reasons as readonly DatasetRow[], [])
  for (const row of reasons)
    for (const name of bySymbol.get(text(row.symbol)) ?? []) members.set(name, [...(members.get(name) ?? []), row])
  const tier = (row: TableRow) => num(known.get(text(row.symbol))?.tier) ?? 1
  return themes.slice(0, limit).map((row) => {
    const name = text(row.theme)
    const own = [...(members.get(name) ?? [])].sort(
      (a, b) => tier(b) - tier(a) || (num(a.firstSealedAt) ?? Infinity) - (num(b.firstSealedAt) ?? Infinity),
    )
    const amounts = own.flatMap((item) => num(known.get(text(item.symbol))?.amount) ?? [])
    return {
      name,
      count: num(row.count) ?? own.length,
      why: text(own[0]?.reasons),
      amount: amounts.length > 0 ? amounts.reduce((sum, value) => sum + value, 0) : null,
      stocks: own.slice(0, LEADERS).map((item) => ({
        code: text(item.symbol),
        name: text(item.name),
        streak: text(item.streakLabel),
      })),
    }
  })
}

export type PrevStock = { code: string; name: string; topic: string; change: number | null }
export type PrevTier = { boards: number; stocks: PrevStock[] }

/** 昨天涨停的票，按昨天几板分档（高的在前），档里今天涨得多的在前。topic 给图标用：涨停原因里的第一个题材，没有写行业。 */
export function prevTiers(rows: readonly TableRow[], reasons: readonly TableRow[]): PrevTier[] {
  const topics = themesBySymbol([], reasons as readonly DatasetRow[])
  const tiers = new Map<number, PrevStock[]>()
  for (const row of rows) {
    const boards = num(row.prevStreak) ?? 1
    const code = text(row.symbol)
    const stock = {
      code,
      name: text(row.name),
      topic: topics.get(code)?.[0] ?? text(row.industry),
      change: num(row.changePercent),
    }
    tiers.set(boards, [...(tiers.get(boards) ?? []), stock])
  }
  return [...tiers]
    .sort(([a], [b]) => b - a)
    .map(([boards, stocks]) => ({
      boards,
      stocks: stocks.sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity)),
    }))
}

const clockMinute = (hour: number, minute: number) => hour * 60 + minute
/** 盘后报头的五段：北京时间当天第几分钟到第几分钟（含头不含尾）。照钟点分：11:30 是上午，13:00 是下午，按交易分钟数它俩是同一分钟。 */
export const RECAP_SPANS = [
  { key: 'auction', from: 0, to: clockMinute(9, 30) },
  { key: 'open', from: clockMinute(9, 30), to: clockMinute(10, 0) },
  { key: 'morning', from: clockMinute(10, 0), to: clockMinute(13, 0) },
  { key: 'afternoon', from: clockMinute(13, 0), to: clockMinute(14, 30) },
  { key: 'close', from: clockMinute(14, 30), to: Infinity },
] as const
export type RecapSpan = {
  key: (typeof RECAP_SPANS)[number]['key']
  count: number
  themes: { name: string; count: number }[]
}

/**
 * 今天封住的票，全页只数这一份：有哪几只听涨停池的（东方财富，沪深北都有）；涨停原因表（同花顺）不收北交所，只拿它补原因与时刻。
 * 只数原因表会比涨停数少几只（2026-12-31：76 对 77，差的是北交所的众诚科技）。两张缺一张时照原因表的来。
 */
export function sealedToday(limitUp: readonly TableRow[], reasons: readonly TableRow[]): readonly TableRow[] {
  if (limitUp.length === 0 || reasons.length === 0) return reasons
  const known = new Map(reasons.map((row) => [row.symbol, row]))
  return limitUp.map((row) => {
    const more = known.get(row.symbol)
    return more
      ? { ...row, ...more, firstSealedAt: more.firstSealedAt ?? row.firstSealedAt }
      : { ...row, opens: row.breaks }
  })
}

/** 每一段第一次封住的有几只、哪几个题材最多。只看收盘还封着的（rows 是 sealedToday 给的）。 */
export function recapSpans(reasons: readonly TableRow[], top: number): RecapSpan[] {
  const bySymbol = themesBySymbol(reasons as readonly DatasetRow[], [])
  return RECAP_SPANS.map(({ key, from, to }) => {
    const rows = reasons.filter((row) => {
      const time = num(row.firstSealedAt)
      if (time === null) return false
      const minute = Math.floor((time + BEIJING_MS) / 60_000) % 1440
      return minute >= from && minute < to
    })
    const counts = new Map<string, number>()
    for (const row of rows)
      for (const name of bySymbol.get(text(row.symbol)) ?? []) counts.set(name, (counts.get(name) ?? 0) + 1)
    return {
      key,
      count: rows.length,
      themes: [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, top)
        .map(([name, count]) => ({ name, count })),
    }
  })
}

/** 逐日存档里的一列，日期从早到晚；最后一根是看的那天（sentiment 那一行）。 */
export function recapSeries(history: readonly TableRow[], today: TableRow | undefined, key: string): (number | null)[] {
  const date = text(today?.date)
  const before = [...history]
    .filter((row) => text(row.date) !== '' && (date === '' || text(row.date) < date))
    .sort((a, b) => (text(a.date) < text(b.date) ? -1 : 1))
  return [...before, ...(today ? [today] : [])].map((row) => num(row[key]))
}
