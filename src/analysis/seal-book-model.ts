// SPDX-License-Identifier: AGPL-3.0-only
import {
  SEAL_EVENT_KINDS,
  SEAL_PENDING_REASONS,
  SEAL_STATUSES,
  type SealEventKind,
  type SealPendingReason,
  type SealSide,
  type SealStatus,
} from '@katanaview/market/wire/cn/seals'
import type { TableRow } from './table-rows'

// 封板盘口件（SealBook，#2768）的纯计算：cn.seals 的行 → 件要画的样子；计数、排序、整块降级的原因、事与走势的 JSON 文字。
// 判定在 data-engine（ashare/seal.rs）：这里只读服务给的结论，不重判。

export type SealEventView = { time: number; kind: SealEventKind; amount: number | null; before: number | null }

export type SealRowView = {
  symbol: string
  name: string
  side: SealSide
  streak: number | null
  firstSealedAt: number | null
  industry: string | null
  status: SealStatus
  reason: SealPendingReason | null
  limitPrice: number | null
  qty: number | null
  amount: number | null
  against: number | null
  depthAt: number | null
  lastEvent: SealEventKind | null
  lastEventAt: number | null
  opens: number
  drops: number
  eventCount: number
  events: SealEventView[]
  /** 封单额的分钟走势：[分钟时刻, 封单额]。 */
  trail: [number, number][]
  poolSealAmount: number | null
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : null

/** JSON 文字解析；坏的当没有（不让一格坏数据把整张表拖垮）。 */
function json(value: unknown): unknown[] {
  if (typeof value !== 'string' || value === '') return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function sealRowOf(row: TableRow): SealRowView | null {
  const symbol = str(row.symbol)
  const side = oneOf(['up', 'down'] as const, row.side)
  const status = oneOf(SEAL_STATUSES, row.status)
  if (!symbol || !side || !status) return null
  return {
    symbol,
    name: str(row.name) ?? symbol,
    side,
    streak: num(row.streak),
    firstSealedAt: num(row.firstSealedAt),
    industry: str(row.industry),
    status,
    reason: oneOf(SEAL_PENDING_REASONS, row.reason),
    limitPrice: num(row.limitPrice),
    qty: num(row.qty),
    amount: num(row.amount),
    against: num(row.against),
    depthAt: num(row.depthAt),
    lastEvent: oneOf(SEAL_EVENT_KINDS, row.lastEvent),
    lastEventAt: num(row.lastEventAt),
    opens: num(row.opens) ?? 0,
    drops: num(row.drops) ?? 0,
    eventCount: num(row.eventCount) ?? 0,
    events: json(row.events).flatMap((item): SealEventView[] => {
      if (!Array.isArray(item)) return []
      const time = num(item[0])
      const kind = oneOf(SEAL_EVENT_KINDS, item[1])
      return time === null || !kind ? [] : [{ time, kind, amount: num(item[2]), before: num(item[3]) }]
    }),
    trail: json(row.trail).flatMap((item): [number, number][] => {
      if (!Array.isArray(item)) return []
      const minute = num(item[0])
      const amount = num(item[1])
      return minute === null || amount === null ? [] : [[minute, amount]]
    }),
    poolSealAmount: num(row.poolSealAmount),
  }
}

export type SealCounts = { real: number; fake: number; pending: number; none: number; total: number }

export function sealCounts(rows: readonly SealRowView[]): SealCounts {
  const counts: SealCounts = { real: 0, fake: 0, pending: 0, none: 0, total: rows.length }
  for (const row of rows) counts[row.status] += 1
  return counts
}

/**
 * 整块降级的原因：这一侧的票全都待定、原因又是同一种「整张表」的（没有五档能力、历史日期、还没取到）时，件在列表上面写一句，
 * 不让每一行各写一遍。停牌是逐只的，不算整块。
 */
export function blockReason(rows: readonly SealRowView[]): Exclude<SealPendingReason, 'suspended'> | null {
  if (rows.length === 0) return null
  const first = rows[0]!.reason
  if (!first || first === 'suspended') return null
  return rows.every((row) => row.status === 'pending' && row.reason === first) ? first : null
}

export type SealSort = 'seal' | 'first' | 'streak' | 'event'
export type SealMetric = 'amount' | 'qty'

const STATUS_ORDER: Readonly<Record<SealStatus, number>> = { real: 0, fake: 1, none: 2, pending: 3 }

/**
 * 排序：seal 按封单（额或量，看 metric）从大到小，真封在前、假封、已离开板价、待定在后（同 TSP sortLadderStocks 的「状态 → 封单量」，
 * 但封单额用板价算）；first 按首封从早到晚；streak 按连板从高到低；event 按最近一件事从新到旧。缺值排后面，名字次序兜底。
 */
export function sortSeals(rows: readonly SealRowView[], sort: SealSort, metric: SealMetric): SealRowView[] {
  const value = (row: SealRowView) => (metric === 'amount' ? row.amount : row.qty)
  const nullsLast = (a: number | null, b: number | null, dir: 1 | -1) =>
    a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : (a - b) * dir
  return [...rows].sort((a, b) => {
    let order = 0
    if (sort === 'seal') order = STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || nullsLast(value(a), value(b), -1)
    else if (sort === 'first') order = nullsLast(a.firstSealedAt, b.firstSealedAt, 1)
    else if (sort === 'streak') order = nullsLast(a.streak, b.streak, -1)
    else order = nullsLast(a.lastEventAt, b.lastEventAt, -1)
    return order || a.symbol.localeCompare(b.symbol)
  })
}

/** 走势小图的点：横轴是交易分钟（0–240，午休压掉），纵轴按这一行自己的最大值归一到 0–1。 */
export function trailPoints(
  trail: readonly [number, number][],
  minuteOf: (time: number) => number,
): { m: number; v: number }[] {
  const max = Math.max(0, ...trail.map(([, amount]) => amount))
  return trail.map(([time, amount]) => ({ m: minuteOf(time), v: max > 0 ? amount / max : 0 }))
}
