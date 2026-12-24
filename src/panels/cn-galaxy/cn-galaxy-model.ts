// SPDX-License-Identifier: AGPL-3.0-only
import { changeBand, snapshotLimit, type ChangeBand } from '@katanaview/market/cn-snapshot-limit'
import type { Board } from '@katanaview/market/rules'

// 全市场星系（#3129）的纯计算：把 cn.snapshot 的行换成星系的点，按三种分组方式归团，算图上读数与图下答案。
// 功能参照 Arc Pro「Customer galaxy」（uiarc.dev/components/blocks/customer-galaxy，2026-12-24 读，只看页面的功能与交互，不取源码）：
// 换分组时同一批点飞到新团里、团名旁写合计、悬停一团别的压暗、图下按团列合计；口径参照复盘吧「题材星图」。
// 涨跌停与涨跌档的口径在市场包（cn-snapshot-limit.ts，取规则表），这里不另写。

/** 分组方式：交易所板块、涨跌档、市值五分位。 */
export type GroupingId = 'exchange' | 'band' | 'cap'
export const GROUPINGS: readonly GroupingId[] = ['exchange', 'band', 'cap']

/** 大小口径：总市值、成交额。 */
export type SizeMetric = 'cap' | 'amount'
export const SIZE_METRICS: readonly SizeMetric[] = ['cap', 'amount']

/** 交易所板块：主板按交易所拆成沪、深两团。 */
export type ExchangeGroup = 'shMain' | 'szMain' | 'chinext' | 'star' | 'bse'

/** 市值五分位：1 是最小的 20%，5 是最大的 20%。 */
export type CapQuintile = 1 | 2 | 3 | 4 | 5
/** 分几档：五分位（对齐卡定的）。 */
const QUINTILES = 5

/** 星系的一个点（全市场一只票）。 */
export type GalaxyStock = {
  /** 「代码.场所」，点了联动用它。 */
  ref: string
  name: string
  exchange: ExchangeGroup | null
  last: number | null
  /** 涨跌幅，百分数。 */
  change: number | null
  /** 成交额（元）。 */
  amount: number | null
  /** 总市值（元）；数据源没给总市值的用流通市值顶上（capIsFloat 标出来）。 */
  cap: number | null
  capIsFloat: boolean
  band: ChangeBand | null
  limit: 'up' | 'down' | null
}

const BOARDS: readonly Board[] = ['main', 'chinext', 'star', 'bse']
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const positive = (value: unknown): number | null => {
  const n = num(value)
  return n !== null && n > 0 ? n : null
}

/** 主板按场所分沪深；认不出的板块是 null。 */
export function exchangeOf(ref: string, board: Board | null): ExchangeGroup | null {
  if (board === 'main') return ref.endsWith('.XSHG') ? 'shMain' : ref.endsWith('.XSHE') ? 'szMain' : null
  return board
}

/** 快照的原始行换成点：at 是快照的行情时刻（毫秒），涨跌幅规则按那天取。没有代码的行丢掉。 */
export function stocksOf(rows: readonly Record<string, unknown>[], at: number): GalaxyStock[] {
  const out: GalaxyStock[] = []
  for (const row of rows) {
    const ref = typeof row.symbol === 'string' ? row.symbol : ''
    if (!ref) continue
    const name = typeof row.name === 'string' && row.name ? row.name : ref
    const board = BOARDS.find((item) => item === row.board) ?? null
    const limitRow = {
      symbol: ref,
      name,
      board,
      last: num(row.last),
      changePercent: num(row.changePercent),
      prevClose: num(row.prevClose),
    }
    const total = positive(row.marketCap)
    const float = positive(row.floatMarketCap)
    out.push({
      ref,
      name,
      exchange: exchangeOf(ref, board),
      last: limitRow.last,
      change: limitRow.changePercent,
      amount: positive(row.amount),
      cap: total ?? float,
      capIsFloat: total === null && float !== null,
      band: changeBand(limitRow, at),
      limit: snapshotLimit(limitRow, at),
    })
  }
  return out
}

/**
 * 按当天全市场市值排的五分位（不写死亿元阈值）：从小到大排第 i（0 起）只落在第 ⌊i × 5 ÷ n⌋ + 1 档。没有市值的不进任何一档。
 * 同市值按代码排，同样的数据永远同样的分档。
 */
export function capQuintiles(stocks: readonly GalaxyStock[]): Map<string, CapQuintile> {
  const ranked = stocks
    .filter((stock) => stock.cap !== null)
    .sort((a, b) => a.cap! - b.cap! || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
  const out = new Map<string, CapQuintile>()
  ranked.forEach((stock, i) => out.set(stock.ref, (Math.floor((i * QUINTILES) / ranked.length) + 1) as CapQuintile))
  return out
}

/** 一只票在这种分组下属于哪一团（团的编号，界面按编号写团名）；归不了团的是 null（不画）。 */
export function groupKeyOf(
  stock: GalaxyStock,
  grouping: GroupingId,
  quintiles: ReadonlyMap<string, CapQuintile>,
): string | null {
  if (grouping === 'exchange') return stock.exchange
  if (grouping === 'band') return stock.band
  const q = quintiles.get(stock.ref)
  return q === undefined ? null : `q${q}`
}

/** 圆的大小：口径是总市值或成交额；没有数的是 0（星系不画不是正数的点）。 */
export const sizeOf = (stock: GalaxyStock, metric: SizeMetric): number =>
  (metric === 'cap' ? stock.cap : stock.amount) ?? 0

/** 读数：一批票的上涨 / 平 / 下跌家数、涨停 / 跌停家数、中位涨跌幅（百分数）与成交额合计。 */
export type Breadth = {
  count: number
  up: number
  flat: number
  down: number
  limitUp: number
  limitDown: number
  /** 有涨跌幅的票的中位数；一只都没有是 null。 */
  median: number | null
  amount: number
}

/** 平盘的口径同市场包：涨跌幅两位小数是 0.00。 */
const FLAT_BELOW = 0.005

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function breadthOf(stocks: readonly GalaxyStock[]): Breadth {
  let up = 0
  let flat = 0
  let down = 0
  let limitUp = 0
  let limitDown = 0
  let amount = 0
  const changes: number[] = []
  for (const stock of stocks) {
    if (stock.limit === 'up') limitUp += 1
    if (stock.limit === 'down') limitDown += 1
    amount += stock.amount ?? 0
    const change = stock.change
    if (change === null) continue
    changes.push(change)
    if (Math.abs(change) < FLAT_BELOW) flat += 1
    else if (change > 0) up += 1
    else down += 1
  }
  return { count: stocks.length, up, flat, down, limitUp, limitDown, median: median(changes), amount }
}

/** 一团的读数。 */
export type GroupStat = Breadth & { key: string }

/** 按分组归团并算每团的读数；团的次序不定（星系按大小排），调用方要排序自己排。 */
export function groupStats(
  stocks: readonly GalaxyStock[],
  grouping: GroupingId,
  quintiles: ReadonlyMap<string, CapQuintile>,
): GroupStat[] {
  const buckets = new Map<string, GalaxyStock[]>()
  for (const stock of stocks) {
    const key = groupKeyOf(stock, grouping, quintiles)
    if (key === null) continue
    const list = buckets.get(key) ?? []
    list.push(stock)
    buckets.set(key, list)
  }
  return [...buckets].map(([key, list]) => ({ key, ...breadthOf(list) }))
}

/** 图下的答案取前几：最强 / 最弱各三团、成交额前五只（对齐卡定的数）。 */
export const TOP_GROUPS = 3
export const TOP_STOCKS = 5

const byStrength = (a: GroupStat, b: GroupStat) =>
  b.median! - a.median! || b.limitUp - a.limitUp || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/**
 * 最强与最弱的几团：按中位涨跌幅排，同中位数涨停多的在前。没有中位数的团不排。
 * 团数不到 2 × n 时两边不重复：最弱只从没进最强的里取。
 */
export function strongestWeakest(
  stats: readonly GroupStat[],
  n: number = TOP_GROUPS,
): { strongest: GroupStat[]; weakest: GroupStat[] } {
  const ranked = stats.filter((stat) => stat.median !== null).sort(byStrength)
  const strongest = ranked.slice(0, Math.min(n, Math.ceil(ranked.length / 2)))
  const weakest = ranked.slice(strongest.length).reverse().slice(0, n)
  return { strongest, weakest }
}

/** 成交额最大的几只（钱集中在哪）。 */
export function topByAmount(stocks: readonly GalaxyStock[], n: number = TOP_STOCKS): GalaxyStock[] {
  return stocks
    .filter((stock) => stock.amount !== null)
    .sort((a, b) => b.amount! - a.amount! || (a.ref < b.ref ? -1 : 1))
    .slice(0, n)
}

/**
 * 涨停（或跌停）家数最多的几团，家数为 0 的不列；同家数按占这一团的比例、再按编号排。
 * 用在「涨跌档」分组下的图下答案：那时团本身就是涨跌档，按中位涨跌排出来的「最强三团」永远是涨停 / 大涨 / 小涨，是同义反复；
 * 换个维度问「涨停集中在哪个板块」才是图上看不出来的答案（调用方传交易所板块的分组读数）。
 */
export function mostLimits(stats: readonly GroupStat[], side: 'up' | 'down', n: number = TOP_GROUPS): GroupStat[] {
  const hits = (stat: GroupStat) => (side === 'up' ? stat.limitUp : stat.limitDown)
  return stats
    .filter((stat) => hits(stat) > 0)
    .sort(
      (a, b) =>
        hits(b) - hits(a) || hits(b) / b.count - hits(a) / a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    )
    .slice(0, n)
}
