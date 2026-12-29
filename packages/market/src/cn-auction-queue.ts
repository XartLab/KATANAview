// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from './wire/dataset.ts'

// 集合竞价的涨停挂单（cn.auctionQueue，#3124）的纯计算：09:15 到 09:25 每分钟挂在涨停价上的票，撮合了多少、还差多少没撮合。
// 本机服务存、模拟源造，都用这一份。
//
// 五档有两种读法（2026-12-25 逐分钟实拉腾讯全市场 5578 只对过，09:15 到 09:24 每一分钟、每一只都一致）：
// - 撮合之前：买一、卖一是同一个虚拟匹配价、同一个量，就是能撮合上的；买二、卖二的价是 0，量是没撮合上的，两边只有一边有；
//   成交量、成交额一直是 0。
// - 09:25 撮合之后（09:25:02 取到的已经是）：成交量就是撮合了多少，五档变回平时的意思。封在涨停价上的，买一就是没买到的；
//   卖一还在涨停价上，就是卖的没卖完。

/** 竞价存几分钟：09:15 是第 0 分钟，09:25 是第 10 分钟；第 5 分钟（09:20）起不能撤单。 */
export const QUEUE_MINUTES = 11
export const QUEUE_LOCK = 5

/** 某一分钟的一只票。 */
export type AuctionBook = {
  /** 虚拟匹配价；没有是 null。 */
  price: number | null
  limitUp: number | null
  /** 能撮合上的股数（买一量）。 */
  matched: number
  /** 没撮合上的股数：买的多是正，卖的多是负。 */
  rest: number
}

/** 五档里用得上的几个数：价没有是 0，量是股。 */
export type AuctionLevels = {
  /** 已经成交的量；撮合之前是 0。 */
  volume: number
  bid1: number | null
  bid1Price: number
  bid2: number
  ask1: number
  ask1Price: number
  ask2: number
}

/** 全市场已撮合或个股已有成交时，买一是余单，匹配股数读成交量（含零）。 */
export const matchedShares = (levels: AuctionLevels, settled = false): number | null =>
  settled || levels.volume > 0 ? levels.volume : levels.bid1

/** 五档 → 竞价的两个量；撮合之前、之后两种读法。 */
export function bookOf(levels: AuctionLevels, price: number | null, limitUp: number | null): AuctionBook {
  const matched = matchedShares(levels) ?? 0
  if (levels.volume <= 0) return { price, limitUp, matched, rest: levels.bid2 - levels.ask2 }
  const at = (value: number) => limitUp !== null && Math.abs(value - limitUp) < 0.005
  const rest = (at(levels.bid1Price) ? (levels.bid1 ?? 0) : 0) - (at(levels.ask1Price) ? levels.ask1 : 0)
  return { price, limitUp, matched, rest }
}

/** 挂在涨停价上：匹配价就是涨停价，而且真有量（只有价、没有量的是还没人报）。 */
export const atLimit = (book: AuctionBook): boolean =>
  book.price !== null &&
  book.limitUp !== null &&
  Math.abs(book.price - book.limitUp) < 0.005 &&
  (book.matched > 0 || book.rest > 0)

/** 一分钟里挂在涨停价上的一只票（存档里的一行）：两个量都换成元。 */
export type QueueEntry = {
  symbol: string
  name: string
  floatMarketCap: number | null
  changePercent: number | null
  matched: number
  rest: number
}
export type QueueFrame = { minute: number; entries: readonly QueueEntry[] }

/**
 * 几分钟的 → 每只票一行，trail 是 JSON `[[第几分钟, 撮合了多少元, 没撮合的多少元], …]`，不在涨停价上的分钟没有那一点。
 * 最后还挂着的在前，同样的按没撮合的买单从多到少。minutes 是存到了哪几分钟（每行都一样）：有它才分得开「没存」和「都掉了」。
 */
export function queueRows(frames: readonly QueueFrame[]): DatasetRow[] {
  const ordered = [...frames].sort((a, b) => a.minute - b.minute)
  const last = ordered.at(-1)?.minute
  const minutes = JSON.stringify(ordered.map((frame) => frame.minute))
  const stocks = new Map<string, { entry: QueueEntry; trail: [number, number, number][] }>()
  for (const { minute, entries } of ordered)
    for (const entry of entries) {
      const stock = stocks.get(entry.symbol) ?? { entry, trail: [] }
      stock.entry = entry
      stock.trail.push([minute, Math.round(entry.matched), Math.round(entry.rest)])
      stocks.set(entry.symbol, stock)
    }
  return [...stocks.values()]
    .map(({ entry, trail }) => ({ entry, trail, held: trail.at(-1)![0] === last }))
    .sort((a, b) => Number(b.held) - Number(a.held) || b.entry.rest - a.entry.rest)
    .map(({ entry, trail, held }) => ({
      symbol: entry.symbol,
      name: entry.name,
      changePercent: entry.changePercent,
      floatMarketCap: entry.floatMarketCap,
      held: held ? 1 : 0,
      matched: Math.round(entry.matched),
      rest: Math.round(entry.rest),
      trail: JSON.stringify(trail),
      minutes,
    }))
}
