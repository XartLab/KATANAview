// SPDX-License-Identifier: AGPL-3.0-only
// 集合竞价榜（cn.auction，标准定义在 wire/cn/premarket.ts）的行：由 09:15–09:25 每分钟一份的全市场快照，加昨日连板、题材、日线算出来。
// 纯函数，真实源（本机服务 ashare/auction.ts）和模拟源（sim/cn-premarket.ts）跑同一份（#2666）。
// 口径：
// - 竞价价、竞价涨幅、竞价金额、竞价量取最后一份快照；lateAmount 是最后一份比 09:20 那份（没有就取 09:20 之前最晚的一份）多出的金额：
//   09:20 之后的申报不能撤（深沪交易所集合竞价规则：09:15–09:20 可申报可撤单，09:20–09:25 可申报不可撤单）。
// - trail 是 09:15 到 09:25 每分钟一格的竞价涨幅（11 格，JSON 文字）；那一分钟没存快照、或快照里没有这只票的，那一格是 null，不插值。
// - limit：竞价价到没到涨跌停价。涨跌停价用规则表的幅度与最小价位（rules.ts 的 limitPrices，同下单与图上画的是一套），
//   昨收有就用（日线存档里那天的昨收）；没有就由竞价价与两位小数的竞价涨幅反推，能还原出这个涨幅的几个候选判得不一样时判不了（null）。
// - 收益对照照 TSP（shy3130/tick-stock-panel，MIT，backend/app/services/auction_benchmark.py 的 enrich，commit 51f0929，2026-12-05 读，只照口径）：
//   fromOpen 开盘买到收盘（close ÷ open − 1，开盘价就是 09:25 竞价撮合的价）、dayChange 全天（close ÷ 昨收 − 1）、nextChange 次日。
//   次日跟 TSP 不同：TSP 用「次日收盘 ÷ 当日收盘」，除权除息日会把分红算成跌；这里用「次日收盘 ÷ 次日的昨收」，昨收是交易所给的除权参考价。
//   当天还没收盘：dayChange 是现价涨幅、fromOpen 是现价 ÷ 竞价价 − 1、nextChange 是 null。

import { limitPrices } from './rules'
import type { DatasetCell, DatasetRow } from './wire/dataset'

/** 存快照的分钟：09:15 到 09:25（含），每分钟一份。 */
export const AUCTION_FIRST = 9 * 60 + 15
export const AUCTION_LAST = 9 * 60 + 25
/** 09:20：这之后的申报不能撤。 */
export const AUCTION_NO_CANCEL = 9 * 60 + 20

/** 一份竞价快照：几点几分（当天的分钟数）存的、那时的全市场快照行（cn.snapshot 的字段：symbol、name、board、last、changePercent、amount、volume）。 */
export type AuctionSnapshot = { minute: number; rows: readonly DatasetRow[] }

/** 一只票当天与次日的日线（全市场日线存档）：开、收、昨收。 */
export type DayClose = { open: number; close: number; prev: number }

export type AuctionReturns = { fromOpen: number | null; dayChange: number | null; nextChange: number | null }

export type AuctionInput = {
  snapshots: readonly AuctionSnapshot[]
  /** 昨日连板数（昨日涨停池的 prevStreak）；不在池里的票是 0。池子取不到给 null：整列是 null，不写 0。 */
  prevStreaks: ReadonlyMap<string, number> | null
  /** 题材（上一个交易日的涨停原因，「+」连）；没有的票不在表里。 */
  themes: ReadonlyMap<string, string> | null
  /** 这只票当天的涨跌幅（百分数）、最小价位与昨收（有就给）；不设涨跌幅（新股前几天）、认不出、确认不了是不是新股都是 null。 */
  limitOf: (symbol: string, name: string) => AuctionLimit | null
  /** 收益对照；给了竞价价（当天现价的 fromOpen 要用）。 */
  returnsOf: (symbol: string, auctionPrice: number | null, row: DatasetRow) => AuctionReturns
}

const NO_RETURNS: AuctionReturns = { fromOpen: null, dayChange: null, nextChange: null }

const numberOf = (cell: DatasetCell | undefined): number | null =>
  typeof cell === 'number' && Number.isFinite(cell) ? cell : null

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** 两个价格在半个价位以内算相等（浮点）。 */
const same = (a: number, b: number, tick: number) => Math.abs(a - b) < tick / 2

/** 这只票这一天的涨跌停口径：规则表的幅度与最小价位；prevClose 是交易所的昨收（除权参考价），有就用它，不再反推。 */
export type AuctionLimit = { percent: number; tick: number; prevClose?: number | null }

/**
 * 竞价价到没到涨跌停：'up' 涨停、'down' 跌停、'none' 都没到；判不了是 null（价或涨幅缺、不设涨跌幅，或反推的昨收有歧义）。
 * changePercent 是百分数（9.98 表示 9.98%），percent 是规则表的幅度（10、20、30、5）。
 * 给了昨收就只按它判。没给就由竞价价与两位小数的涨幅反推：能还原出这个涨幅的昨收可能不止一个
 * （#2668 评审：昨收 300 与 299.99、竞价 329.99 都是 +10.00%，一个算涨停、一个不算），几个候选判得不一样就是 null，不给确定的结论。
 */
export function auctionLimitState(
  price: number | null,
  changePercent: number | null,
  limit: AuctionLimit | null,
): 'up' | 'down' | 'none' | null {
  if (price === null || !limit || !(price > 0) || !(limit.tick > 0)) return null
  const { percent, tick } = limit
  const known = typeof limit.prevClose === 'number' && limit.prevClose > 0 ? limit.prevClose : null
  if (known === null && changePercent === null) return null
  const prevs =
    known !== null
      ? [known]
      : [0, -1, 1, -2, 2]
          .map((offset) => (Math.round(price / (1 + changePercent! / 100) / tick) + offset) * tick)
          .filter((prev) => prev > 0 && Math.abs(round((price / prev - 1) * 100, 2) - changePercent!) <= 0.005 + 1e-9)
  const states = new Set<'up' | 'down' | 'none'>()
  for (const prev of prevs) {
    const prices = limitPrices({ priceLimitPercent: percent }, prev, tick)
    if (!prices) return null
    states.add(
      same(price, prices.up, tick) || price > prices.up
        ? 'up'
        : same(price, prices.down, tick) || price < prices.down
          ? 'down'
          : 'none',
    )
  }
  return states.size === 1 ? [...states][0]! : null
}

/**
 * 每只票 09:15–09:25 的竞价涨幅，一分钟一格（11 格）；那一分钟没存快照、或快照里没有这只票、涨幅不是数的，那一格是 null。
 */
export function auctionTrails(snapshots: readonly AuctionSnapshot[]): Map<string, (number | null)[]> {
  const size = AUCTION_LAST - AUCTION_FIRST + 1
  const trails = new Map<string, (number | null)[]>()
  for (const { minute, rows } of snapshots) {
    const at = minute - AUCTION_FIRST
    if (at < 0 || at >= size) continue
    for (const row of rows) {
      const symbol = String(row.symbol)
      let trail = trails.get(symbol)
      if (!trail) {
        trail = Array.from({ length: size }, () => null)
        trails.set(symbol, trail)
      }
      trail[at] = numberOf(row.changePercent)
    }
  }
  return trails
}

/** 往日的收益对照：当天的日线与下一个交易日的日线（存档里没有就是 null，那几列写 null，不补）。百分数，两位小数。 */
export function pastReturns(day: DayClose | null, next: DayClose | null): AuctionReturns {
  const ratio = (a: number | undefined, b: number | undefined) =>
    a !== undefined && b !== undefined && Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0
      ? round((a / b - 1) * 100, 2)
      : null
  return {
    fromOpen: ratio(day?.close, day?.open),
    dayChange: ratio(day?.close, day?.prev),
    nextChange: ratio(next?.close, next?.prev),
  }
}

/** 当天（还没收盘）的收益对照：现价涨幅、现价对竞价价；次日是 null。 */
export function liveReturns(last: number | null, changePercent: number | null, auctionPrice: number | null) {
  return {
    fromOpen:
      last !== null && auctionPrice !== null && last > 0 && auctionPrice > 0
        ? round((last / auctionPrice - 1) * 100, 2)
        : null,
    dayChange: changePercent,
    nextChange: null,
  } satisfies AuctionReturns
}

/** 竞价榜的行（字段同 CN_AUCTION）；一份快照都没有是空表，调用方先报原因。 */
export function auctionRows(input: AuctionInput): DatasetRow[] {
  const ordered = [...input.snapshots].sort((a, b) => b.minute - a.minute)
  const final = ordered[0]
  if (!final) return []
  const base = ordered.find((item) => item.minute <= AUCTION_NO_CANCEL)
  const baseAmount = new Map(base?.rows.map((row) => [String(row.symbol), numberOf(row.amount)]))
  const trails = auctionTrails(ordered)
  return final.rows.map((row): DatasetRow => {
    const symbol = String(row.symbol)
    const name = typeof row.name === 'string' ? row.name : ''
    const price = numberOf(row.last)
    const changePercent = numberOf(row.changePercent)
    const amount = numberOf(row.amount)
    const before = baseAmount.get(symbol)
    const late =
      base && base.minute !== final.minute && amount !== null && typeof before === 'number' && amount >= before
        ? amount - before
        : null
    const returns = input.returnsOf(symbol, price, row) ?? NO_RETURNS
    const trail = trails.get(symbol)
    return {
      symbol: row.symbol ?? null,
      name: row.name ?? null,
      board: row.board ?? null,
      price,
      changePercent,
      amount,
      volume: numberOf(row.volume),
      lateAmount: late,
      themes: input.themes?.get(symbol) ?? null,
      prevStreak: input.prevStreaks ? (input.prevStreaks.get(symbol) ?? 0) : null,
      limit: auctionLimitState(price, changePercent, input.limitOf(symbol, name)),
      trail: trail ? JSON.stringify(trail) : null,
      fromOpen: returns.fromOpen,
      dayChange: returns.dayChange,
      nextChange: returns.nextChange,
    }
  })
}
