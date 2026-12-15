// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, localClock, previousTradingDay } from './rules'
import { SH_SZ_RULES } from './rules-cn'

// 数据集操作的纯逻辑（#2860，TSP X14 数据页 / X06 令牌桶限流）：立即同步的增量区间、扩展历史的跨度与切段、令牌桶与限频计数的快照。
// 不带 Node 与 DOM，以后搬 Rust 照 dataset-ops.golden.json 对数。服务里怎么用见 packages/service/src/data-status/ops.ts。
// 口径参考 tick-stock-panel（shy3130/tick-stock-panel，MIT，读取提交 4f4cc5d，2026-12-15 读），按我们的仓库架构重写，不拷代码：
// - 增量：backend/app/services/kline_sync.py 的 sync_and_persist_minute 只取本机最后一根之后（last_dt 起）；收盘定版线照
//   backend/app/api/kline.py 的收盘判据（北京时间 >= 15:30）与 services/quote_service.py 的 _FINAL_DEADLINE close_final 15:30。
//   我们的仓库按 UTC 日记覆盖（决策记录 0045），所以增量的两端都落在 UTC 日边界上；A 股的日 K 开在当地交易日的 UTC 零点，同一天。
// - 扩展历史：backend/app/services/extend_history.py 的 compute_offset（天 / 月按 30 天 / 年按 365 天）与「新起点 = 最早日期 − 跨度」。
// - 令牌桶：backend/app/tickflow/scheduler.py 的 _Bucket.consume（每分钟 capacity 个、匀速补、不预扣，返回要等的秒数）。
//   我们换成毫秒，状态是值（不改入参），方便在服务里只在一个地方持有。

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

/** A 股收盘定版线（北京时间）：TSP 的收盘判据与 close_final 的截止都是 15:30（盘后固定价交易 15:30 才结束，量额此前还会变）。 */
export const CN_FINAL_CLOCK = '15:30'

export type OpsCalendar = 'cn' | '24x7'

const utcDay = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`)

/**
 * 到 now 这一刻为止最近一个已定版的交易日（'YYYY-MM-DD'），与「今天还没定版」的那一天。
 * A 股：今天是交易日且北京时间不到 15:30 → 定版的是上一个交易日，today 是今天（盘中或收盘到定版之间）；不是交易日 → 定版的是上一个交易日，today 是 null。
 * 7×24：定版的是「now − settleMs」所在 UTC 日的前一天（同仓库缺口检测 gaps.ts 的口径），today 是那个还没过完的 UTC 日。
 */
export function lastFinalDay(
  now: number,
  calendar: OpsCalendar,
  settleMs: number,
): { final: string; pending: string | null } {
  if (calendar === '24x7') {
    const open = utcDay(now - settleMs)
    return { final: isoDay(open - DAY_MS), pending: isoDay(open) }
  }
  const { date, clock } = localClock(now, SH_SZ_RULES.timeZone)
  if (!isTradingDay(date, SH_SZ_RULES.calendar))
    return { final: previousTradingDay(date, SH_SZ_RULES.calendar), pending: null }
  if (clock >= CN_FINAL_CLOCK) return { final: date, pending: null }
  return { final: previousTradingDay(date, SH_SZ_RULES.calendar), pending: date }
}

export type SyncWindow = {
  /** 要取的 [from, to)，毫秒，UTC 日边界；from >= to 时已经是最新的。 */
  from: number
  to: number
  /** 已定版的最后一天（'YYYY-MM-DD'）。 */
  final: string
  /** 还没定版、这次不取的那一天（A 股盘中「收盘后定版」）；没有是 null。 */
  pending: string | null
}

/**
 * 立即同步的增量区间：本机最后一根之后（已覆盖的末尾 coveredTo，UTC 日边界）到最近一个已定版的交易日（含）。
 * 今天没定版就不取今天：盘中的日 K 是快照，存进仓库就成了「已覆盖」，收盘后不会再补（体检里的「盘中快照」就是这么来的）。
 */
export function syncWindow(input: {
  coveredTo: number
  now: number
  calendar: OpsCalendar
  settleMs: number
}): SyncWindow {
  const { final, pending } = lastFinalDay(input.now, input.calendar, input.settleMs)
  const to = dayMs(final) + DAY_MS
  return { from: utcDay(input.coveredTo), to, final, pending }
}

/** 扩展历史的单位：照 TSP 数据页的「向前扩展历史」，只给月与年（天在 compute_offset 里有，界面上没有）。 */
export type ExtendUnit = 'month' | 'year'

/** 一次最多往前扩多少：TSP 数据页指数扩展的上限，年 10、月 36（frontend/src/pages/Data.tsx 的步进按钮）。 */
export const EXTEND_MAX: Readonly<Record<ExtendUnit, number>> = { month: 36, year: 10 }

/** TSP compute_offset：月按 30 天、年按 365 天（不按日历月），天就是天。 */
export function extendOffsetDays(value: number, unit: ExtendUnit | 'day'): number {
  return unit === 'day' ? value : unit === 'month' ? value * 30 : value * 365
}

/** 扩展历史的起点：已存的最早一天往前推 value 个 unit（UTC 日边界，毫秒）。 */
export function extendStart(earliest: number, value: number, unit: ExtendUnit | 'day'): number {
  return utcDay(earliest) - extendOffsetDays(value, unit) * DAY_MS
}

/** 输入合法吗：正整数、不超过上限。 */
export const validExtend = (value: number, unit: ExtendUnit) =>
  Number.isSafeInteger(value) && value >= 1 && value <= EXTEND_MAX[unit]

/**
 * 把 [from, to)（UTC 日边界）切成每段至多 chunkDays 天的段，从早到晚。
 * 块长是每次向来源要多少（同仓库回补 backfill.ts 的 CHUNK_DAYS），切段只是为了一次请求不拖太久、进度能一段一段报。
 */
export function splitRange(from: number, to: number, chunkDays: number): { from: number; to: number }[] {
  const step = Math.max(1, chunkDays) * DAY_MS
  const out: { from: number; to: number }[] = []
  for (let at = from; at < to; at += step) out.push({ from: at, to: Math.min(at + step, to) })
  return out
}

// —— 令牌桶 ——

export type Bucket = {
  /** 每分钟几个令牌（也是桶的容量）。 */
  rpm: number
  tokens: number
  /** 上次补令牌的时刻（毫秒）。 */
  refilledAt: number
}

export const fullBucket = (rpm: number, now: number): Bucket => ({ rpm, tokens: rpm, refilledAt: now })

/**
 * 要 n 个令牌（TSP _Bucket.consume）：先按经过的时间匀速补（60 秒补满 rpm 个），够就扣掉、等 0；
 * 不够不预扣，回还要等多久（毫秒）——等完再来要一次，免得占着令牌饿死别人。
 */
export function takeTokens(bucket: Bucket, now: number, n = 1): { bucket: Bucket; waitMs: number } {
  const perMs = bucket.rpm / MINUTE_MS
  const tokens = Math.min(bucket.rpm, bucket.tokens + Math.max(0, now - bucket.refilledAt) * perMs)
  if (tokens >= n) return { bucket: { ...bucket, tokens: tokens - n, refilledAt: now }, waitMs: 0 }
  return { bucket: { ...bucket, tokens, refilledAt: now }, waitMs: (n - tokens) / perMs }
}

/** 限频的只读计数（界面「限速排队」一列与它的悬停说明）。 */
export type RateSnapshot = {
  /** 读的这一刻（毫秒）。 */
  at: number
  /** 排着队、还没开始的数据集操作。 */
  queuedOps: number
  /** 正在跑的数据集操作（同一个来源同时只跑一个，所以是 0 或 1）。 */
  runningOps: number
  /** 在令牌桶前等令牌的请求。 */
  waitingRequests: number
  /** 近 1 分钟放出去的请求数，与每分钟上限。 */
  usedLastMinute: number
  rpm: number
  /** 连续失败后冷却到几点（毫秒）；没在冷却是 0。 */
  coolingUntil: number
}

/** 近 windowMs 里放出去的次数（时刻升序；严格晚于 now − windowMs 的算，同 exchanges/limiter.ts 的滑动窗口）。 */
export function usedInWindow(grants: readonly number[], now: number, windowMs = MINUTE_MS): number {
  const edge = now - windowMs
  let count = 0
  for (let i = grants.length - 1; i >= 0 && grants[i] > edge; i--) if (grants[i] <= now) count++
  return count
}

/** 排队合计：等着的操作加等令牌的请求（正在跑的那个不算排队）。 */
export const queuedOf = (rate: RateSnapshot) => rate.queuedOps + rate.waitingRequests

/** 冷却还剩多少毫秒（按快照那一刻算）。 */
export const coolingLeft = (rate: RateSnapshot) => Math.max(0, rate.coolingUntil - rate.at)
