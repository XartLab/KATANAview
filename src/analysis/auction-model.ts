// SPDX-License-Identifier: AGPL-3.0-only
import {
  auctionRecap,
  auctionTier,
  auctionVane,
  hasTurnover,
  round2,
  type AuctionRecap,
  type AuctionTier,
  type LimitState,
  type ReturnNote,
} from '@katanaview/market/cn-auction'
import { CN_AUCTION } from '@katanaview/market/wire/cn/premarket'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import type { TableRow } from './table-rows'

// 「竞价」件（AuctionDesk，#2666）的界面整形：cn.auction 的行 → 表里的一行、药丸的家数、筛与排、竞价对照。
// 算法（风向标、命中率、层级）在市场包 cn-auction.ts，这里只做界面要的形状。query 取到的表里单位是 % 的列已经换成小数（functions.ts），
// 竞价对照要用百分数（风向标的 3% 门槛），先换回去再交给市场包；画的时候再按小数写。

export type AuctionItem = {
  symbol: string
  name: string
  /** 板块代码（main、chinext、star、bse）；取不到是 null。 */
  board: string | null
  price: number | null
  /** 竞价涨幅（小数，0.035 是 3.5%）。 */
  change: number | null
  amount: number | null
  /** 09:20 后新增的竞价金额。 */
  late: number | null
  themes: string[]
  prevStreak: number | null
  tier: AuctionTier | null
  limit: LimitState | null
  /** 09:15–09:25 每分钟一格的竞价涨幅（小数）与竞价金额；缺的分钟是 null。 */
  trail: (number | null)[]
  trailAmount: (number | null)[]
  fromOpen: number | null
  dayChange: number | null
  nextChange: number | null
  dayNote: ReturnNote | null
  nextNote: ReturnNote | null
  /** 在自选里。 */
  mine: boolean
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const note = (value: unknown): ReturnNote | null =>
  value === 'noData' || value === 'suspended' || value === 'pending' || value === 'preOpen' || value === 'noOpen'
    ? value
    : null

/** 走势列是数组的 JSON 文字；写坏了、长度不对当没有（全 null），不猜。 */
export function parseTrail(value: unknown, scale = 1): (number | null)[] {
  if (typeof value !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed.map((cell) => (typeof cell === 'number' && Number.isFinite(cell) ? cell * scale : null))
  } catch {
    return []
  }
}

/** 竞价走势里的涨幅：存的是百分数（市场包的写法，没经 query 换算），画图按小数。 */
const PERCENT = 1 / 100

export function itemsOf(rows: readonly TableRow[], watchlist: ReadonlySet<string>): AuctionItem[] {
  return rows.map((row) => {
    const symbol = typeof row.symbol === 'string' ? row.symbol : ''
    const prevStreak = num(row.prevStreak)
    const limit = row.limit === 'up' || row.limit === 'down' || row.limit === 'none' ? row.limit : null
    return {
      symbol,
      name: typeof row.name === 'string' && row.name ? row.name : symbol,
      board: typeof row.board === 'string' ? row.board : null,
      price: num(row.price),
      change: num(row.changePercent),
      amount: num(row.amount),
      late: num(row.lateAmount),
      themes:
        typeof row.themes === 'string'
          ? row.themes
              .split(/[+＋,，、]/)
              .map((theme) => theme.trim())
              .filter(Boolean)
          : [],
      prevStreak,
      tier: auctionTier(prevStreak),
      limit,
      trail: parseTrail(row.trail, PERCENT),
      trailAmount: parseTrail(row.trailAmount),
      fromOpen: num(row.fromOpen),
      dayChange: num(row.dayChange),
      nextChange: num(row.nextChange),
      dayNote: note(row.dayNote),
      nextNote: note(row.nextNote),
      mine: watchlist.has(symbol),
    }
  })
}

/** 层级药丸：昨日涨停（昨日连板 ≥ 1）、首板、一进二……四进五+。 */
export const TIER_PILLS = ['prevLimit', 'first', '1to2', '2to3', '3to4', '4plus'] as const
/** 盘面药丸：竞价涨停、红盘、绿盘、涨幅 >3%、>5%（复盘吧竞价强度表的几档，fupanba.md Z91）。 */
export const SIDE_PILLS = ['limitUp', 'red', 'green', 'gt3', 'gt5'] as const
/** 板块药丸：主板、创业板、科创板、北交所。 */
export const BOARD_PILLS = ['main', 'chinext', 'star', 'bse'] as const

export type AuctionFilters = { tiers: string[]; sides: string[]; boards: string[] }

const inTier = (item: AuctionItem, pill: string) =>
  pill === 'prevLimit' ? item.prevStreak !== null && item.prevStreak >= 1 : item.tier === pill

/** 涨幅门槛按小数比；浮点里 0.03 可能写成 0.029999…，按两位百分数比。 */
const atLeast = (change: number | null, percent: number) => change !== null && round2(change * 100) >= percent

const inSide = (item: AuctionItem, pill: string) =>
  pill === 'limitUp'
    ? item.limit === 'up'
    : pill === 'red'
      ? item.change !== null && item.change > 0
      : pill === 'green'
        ? item.change !== null && item.change < 0
        : pill === 'gt3'
          ? atLeast(item.change, 3)
          : pill === 'gt5'
            ? atLeast(item.change, 5)
            : false

const inBoard = (item: AuctionItem, pill: string) => item.board === pill

/** 各个药丸的家数：数的是整张表（不随别的组筛），药丸就是统计条。 */
export function pillCounts(items: readonly AuctionItem[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const pill of TIER_PILLS) counts[pill] = items.filter((item) => inTier(item, pill)).length
  for (const pill of SIDE_PILLS) counts[pill] = items.filter((item) => inSide(item, pill)).length
  for (const pill of BOARD_PILLS) counts[pill] = items.filter((item) => inBoard(item, pill)).length
  return counts
}

/** 筛：组内多选取并集，组与组之间取交集；一组都没选是不筛这一组。 */
export function filterItems(items: readonly AuctionItem[], filters: AuctionFilters): AuctionItem[] {
  const pass = (picked: readonly string[], test: (item: AuctionItem, pill: string) => boolean, item: AuctionItem) =>
    picked.length === 0 || picked.some((pill) => test(item, pill))
  return items.filter(
    (item) =>
      pass(filters.tiers, inTier, item) && pass(filters.sides, inSide, item) && pass(filters.boards, inBoard, item),
  )
}

export type AuctionSortKey =
  | 'change'
  | 'amount'
  | 'late'
  | 'fromOpen'
  | 'dayChange'
  | 'nextChange'
  | 'prevStreak'
  | 'name'
export type AuctionSort = { id: AuctionSortKey; desc: boolean }

const sortValue = (item: AuctionItem, id: AuctionSortKey): number | string | null =>
  id === 'name' ? item.name : id === 'prevStreak' ? item.prevStreak : item[id]

/**
 * 排序：没有数的排最后（不论升降）；同值按代码，结果稳定。pin 为真时自选的票整体放最上面，自选里面照同一个次序。
 */
export function sortItems(items: readonly AuctionItem[], sort: AuctionSort, pin: boolean): AuctionItem[] {
  const direction = sort.desc ? -1 : 1
  return [...items].sort((a, b) => {
    if (pin && a.mine !== b.mine) return a.mine ? -1 : 1
    const x = sortValue(a, sort.id)
    const y = sortValue(b, sort.id)
    if (x === null || y === null) return x === y ? byCode(a, b) : x === null ? 1 : -1
    if (x < y) return -direction
    if (x > y) return direction
    return byCode(a, b)
  })
}
const byCode = (a: AuctionItem, b: AuctionItem) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0)

const pct = (value: number | null) => (value === null ? null : round2(value * 100))

/** 表的行换回市场包的写法（百分数），给竞价对照用。 */
export function marketRows(items: readonly AuctionItem[]): DatasetRow[] {
  return items.map((item) => ({
    symbol: item.symbol,
    name: item.name,
    changePercent: pct(item.change),
    amount: item.amount,
    limit: item.limit,
    fromOpen: pct(item.fromOpen),
    dayChange: pct(item.dayChange),
    nextChange: pct(item.nextChange),
    nextNote: item.nextNote,
  }))
}

/** 竞价对照：风向标（市场包 auctionVane 的口径）与全部竞价票（参照）。百分数。 */
export function recapOf(items: readonly AuctionItem[]): { vane: AuctionRecap; all: AuctionRecap } {
  const rows = marketRows(items)
  return { vane: auctionRecap(auctionVane(rows)), all: auctionRecap(rows.filter(hasTurnover)) }
}

/** 单位是 % 的列（cn.auction 的定义里写的），直接经数据源取的原表（没经 query 换算）用它换成小数，再交给 itemsOf。 */
const PERCENT_FIELDS = CN_AUCTION.fields.filter((field) => field.unit === '%').map((field) => field.name)
export function fractionRows(rows: readonly DatasetRow[]): TableRow[] {
  return rows.map((row) => {
    const out: TableRow = { ...row }
    for (const field of PERCENT_FIELDS) {
      const value = row[field]
      if (typeof value === 'number') out[field] = value / 100
    }
    return out
  })
}
