// SPDX-License-Identifier: AGPL-3.0-only
import {
  AUCTION_TIERS,
  scoreAuction,
  type AuctionBase,
  type AuctionIdle,
  type AuctionInput,
  type AuctionRules,
  type AuctionScored,
  type AuctionTier,
} from '@katanaview/market/cn-auction-score'
import { hasTurnover } from '@katanaview/market/cn-auction'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { previousTradingDay } from '@katanaview/market/rules'
import type { Problem } from '../i18n/problem'
import { isUnavailable } from './format'
import { tableData, type TableRow } from './table-rows'

// 「竞价评分」件（AuctionScore，#2762）的模型：把 cn.auction 与 cn.auctionBase 两张表对上、打分、按最低分与档位筛，算各档家数。纯函数。
// 分数与规则的口径在市场包 cn-auction-score.ts（写死在 #2762）；这里只管两张表怎么接、界面怎么筛。

const BEIJING = 8 * 3_600_000
/** 交易日（北京时间）。 */
export const beijingDay = (time: number): string => new Date(time + BEIJING).toISOString().slice(0, 10)

export type AuctionView = 'tiers' | 'score'

/** 另存的规则：名字与规则。最多 SAVED_MAX 条（一格里列得下、选得过来；超出时最早的那条挤掉，界面写明）。 */
export type AuctionSavedRule = { name: string; rules: unknown }
export const SAVED_MAX = 12
/** 规则名最长几个字：设置菜单一行放得下（照工作区名的长度，src/workspace 的命名框）。 */
export const SAVED_NAME_MAX = 24

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 面板参数里的另存规则（JSON 文字）；坏的项丢掉（不迁移）。 */
export function parseSaved(value: unknown): AuctionSavedRule[] {
  if (typeof value !== 'string' || value.trim() === '') return []
  let raw: unknown
  try {
    raw = JSON.parse(value)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (item): item is AuctionSavedRule =>
        isRecord(item) && typeof item.name === 'string' && item.name.trim() !== '' && isRecord(item.rules),
    )
    .map((item) => ({ name: item.name.trim().slice(0, SAVED_NAME_MAX), rules: item.rules }))
    .slice(-SAVED_MAX)
}

/** 另存一条：同名的换掉，放到最后；超出上限挤掉最早的。 */
export function withSaved(saved: readonly AuctionSavedRule[], name: string, rules: AuctionRules): AuctionSavedRule[] {
  const clean = name.trim().slice(0, SAVED_NAME_MAX)
  if (clean === '') return [...saved]
  return [...saved.filter((item) => item.name !== clean), { name: clean, rules }].slice(-SAVED_MAX)
}

export type AuctionModel = {
  /** 竞价的交易日；竞价表取不到是 null。 */
  date: string | null
  /** 竞价表的数据时刻、基准表的数据时刻（D−1 收盘）。 */
  auctionAsOf: number | null
  baseAsOf: number | null
  /** 竞价表取不到的原因（整格写它）。 */
  reason: string | Problem | null
  /** 基准取不到的原因（照样打分，额比与接力两项缺）。 */
  baseReason: string | Problem | null
  /** 基准的日子对不上竞价那天的上一个交易日（同样当基准缺）。 */
  baseMismatch: boolean
  scored: AuctionScored[]
  idle: AuctionIdle[]
  /** 全市场有没有成交额：没有是撮合结果没到，scored 与 idle 都空着。 */
  matched: boolean
  /** 各档家数（含数据不足），不按最低分筛。 */
  counts: Record<AuctionTier, number>
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function inputOf(row: TableRow): AuctionInput | null {
  const symbol = text(row.symbol)
  if (!symbol) return null
  return {
    symbol,
    name: text(row.name),
    board: text(row.board),
    price: num(row.price),
    changePercent: num(row.changePercent),
    amount: num(row.amount),
    volume: num(row.volume),
    lateAmount: num(row.lateAmount),
    // cn.auction 的昨日连板与涨跌停判定（null 是取不到）；表里没有这两列时不带，评分按基准与竞价价算。
    ...(row.prevStreak === undefined ? {} : { prevStreak: num(row.prevStreak) }),
    ...(row.limit === undefined
      ? {}
      : { limit: row.limit === 'up' || row.limit === 'down' || row.limit === 'none' ? row.limit : null }),
  }
}

/** cn.auctionBase 的一行。listedOn 要带上：上市第 2–5 个交易日简称不一定带 C，规则表只能靠上市日判不设涨跌幅（#2765 审查）。 */
const baseOf = (row: TableRow): AuctionBase => ({
  prevClose: num(row.prevClose),
  prevAmount: num(row.prevAmount),
  avgAmount5: num(row.avgAmount5),
  prevStreak: num(row.prevStreak),
  listedOn: text(row.listedOn),
})

const asOfOf = (value: unknown): number | null =>
  isRecord(value) && !isUnavailable(value) ? num((value as { asOf?: unknown }).asOf) : null

/**
 * 两张表（query 的结果，比例已是小数）打分。基准的数据时刻要落在竞价那天的上一个交易日，对不上（不同的日子）就不用它，
 * 当成基准缺：额比与接力两项缺、原因写明，不拿别的日子的基准顶。
 */
export function auctionModel(auction: unknown, base: unknown, rules: AuctionRules): AuctionModel {
  const auctionTable = tableData(auction)
  const baseTable = tableData(base)
  const auctionAsOf = asOfOf(auction)
  const baseAsOf = asOfOf(base)
  const date = auctionAsOf === null ? null : beijingDay(auctionAsOf)
  // 全市场成交额都是 0 是撮合结果没到（上游 09:25 前不给）：这时不打分。单只没成交照常记无竞价成交。
  const matched = auctionTable.rows.some((row) => hasTurnover(row as DatasetRow))
  const counts = Object.fromEntries([...AUCTION_TIERS, 'thin'].map((tier) => [tier, 0])) as Record<AuctionTier, number>
  if (auctionTable.reason !== null || date === null)
    return {
      matched,
      date,
      auctionAsOf,
      baseAsOf,
      reason: auctionTable.reason,
      baseReason: null,
      baseMismatch: false,
      scored: [],
      idle: [],
      counts,
    }
  const mismatch = baseAsOf !== null && beijingDay(baseAsOf) !== previousTradingDay(date, 'cn')
  const bases = new Map<string, AuctionBase>(
    baseTable.reason !== null || mismatch
      ? []
      : baseTable.rows.flatMap((row) => (typeof row.symbol === 'string' ? [[row.symbol, baseOf(row)]] : [])),
  )
  const inputs = auctionTable.rows.map(inputOf).filter((row): row is AuctionInput => row !== null)
  const { scored, idle } = matched ? scoreAuction(inputs, bases, rules, date) : { scored: [], idle: [] }
  for (const row of scored) counts[row.tier] += 1
  return {
    matched,
    date,
    auctionAsOf,
    baseAsOf: mismatch ? null : baseAsOf,
    reason: null,
    baseReason: mismatch ? null : baseTable.reason,
    baseMismatch: mismatch,
    scored,
    idle,
    counts,
  }
}

export type AuctionFilter = { minScore: number; tier: AuctionTier | null }

/** 按最低分与档位筛：最低分大于 0 时没有分的（权重全 0）筛掉；档位选了就只留那一档。次序不变（按分从高到低）。 */
export function filterScored(rows: readonly AuctionScored[], { minScore, tier }: AuctionFilter): AuctionScored[] {
  return rows.filter(
    (row) => (tier === null || row.tier === tier) && (minScore <= 0 || (row.score !== null && row.score >= minScore)),
  )
}

/** 分组：四档在前（强到弱），数据不足最后；空的组不出。 */
export function groupScored(rows: readonly AuctionScored[]): { tier: AuctionTier; rows: AuctionScored[] }[] {
  return [...AUCTION_TIERS, 'thin' as const]
    .map((tier) => ({ tier, rows: rows.filter((row) => row.tier === tier) }))
    .filter((group) => group.rows.length > 0)
}

/** 读面板参数里的档位与视图；不认得的当没选。 */
export const tierParam = (value: unknown): AuctionTier | null =>
  [...AUCTION_TIERS, 'thin'].includes(value as AuctionTier) ? (value as AuctionTier) : null
export const viewParam = (value: unknown): AuctionView => (value === 'score' ? 'score' : 'tiers')
/** 最低分：0–100 的整数，读不出是 0。 */
export const minScoreParam = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? Math.min(100, Math.max(0, Math.round(parsed))) : 0
}
