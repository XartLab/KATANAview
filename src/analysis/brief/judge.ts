// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { isTradingDay } from '@katanaview/market/rules'
import type { DatasetCell, DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import type { Problem } from '../../i18n/problem'
import type { Compare } from './doc'
import type { FrozenCite, StoredCheck } from './resolve'

// 明日验证怎么判（规格 #1802）：目标交易日收盘定稿以后，取那天的表，逐条判对、错或无法核对；接受得晚的标「事后」，照判不计战绩。纯函数。

/**
 * 能事后核的数据集：带交易日参数、服务收盘后按日存档的那几张（服务的 A 股存档，#447：四个池、龙虎榜、涨停原因按日存；
 * 连板梯队与市场情绪由存档的四个池现算）。同一天什么时候取都一样，第二天以后补判结果不变。
 * 指数、板块、涨跌分布不带日期参数，现在判不了（数据需求交给补数据源的会话，见 #1802）。
 */
export const JUDGEABLE: ReadonlySet<string> = new Set([
  'cn.sentiment',
  'cn.ladder',
  'cn.limitUp',
  'cn.broken',
  'cn.limitDown',
  'cn.prevLimitUp',
  'cn.dragonTiger',
])

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
/** 北京时间 15:05：那天的数算定了（跟服务存档的口径一样，#447「收盘 15:00，留 5 分钟给上游落定」）。 */
const SETTLE_MINUTE = 15 * 60 + 5
/** 北京时间 09:15：开盘集合竞价开始（沪深交易规则，市场包 rules-cn.ts 的 open_auction，#454）。之后接受的条件已经看得到竞价。 */
const OPEN_AUCTION_MINUTE = 9 * 60 + 15

const beijing = (date: string, minute: number) => Date.parse(`${date}T00:00:00Z`) - BEIJING + minute * MINUTE

/** 'YYYY-MM-DD' 那天北京时间 15:05 的毫秒 epoch。 */
export const settledAt = (date: string): number => beijing(date, SETTLE_MINUTE)
/** 'YYYY-MM-DD' 那天北京时间 09:15 的毫秒 epoch。 */
export const openAuctionAt = (date: string): number => beijing(date, OPEN_AUCTION_MINUTE)

const DAY = 86_400_000
/** A 股交易日历上，date 之后的下一个交易日。 */
export function nextTradingDay(date: string): string {
  let time = Date.parse(`${date}T00:00:00Z`)
  do time += DAY
  while (!isTradingDay(new Date(time).toISOString().slice(0, 10), 'cn'))
  return new Date(time).toISOString().slice(0, 10)
}

/** 毫秒 epoch 落在北京时间的哪一天。 */
export const beijingDate = (time: number): string => new Date(time + BEIJING).toISOString().slice(0, 10)

/** 接受的时刻晚于目标日 09:15：事后补的，不计战绩。 */
export const isLate = (acceptedAt: number, target: string): boolean => acceptedAt > openAuctionAt(target)

/** 对、错、无法核对。还没判（没到时点、取数失败等下次再试）不是结果，不存。 */
export type Verdict = 'hit' | 'miss' | 'void'
export type CheckResult = {
  verdict: Verdict
  /** 实际的数（列条件），或那一行在不在（exists 条件，布尔）。 */
  actual: DatasetCell
  at: number
  reason?: Problem
  /** 判的依据：目标日那张表里的那一行（或整表），跟稿里的引用同一个形状，角标照样点得开。 */
  cite: FrozenCite | null
}

const compare = (actual: number, op: Compare, threshold: number): boolean => {
  switch (op) {
    case '>=':
      return actual >= threshold
    case '<=':
      return actual <= threshold
    case '>':
      return actual > threshold
    case '<':
      return actual < threshold
    case '==':
      return actual === threshold
    case '!=':
      return actual !== threshold
  }
}

/** 用目标日取到的表判一条。spec 是那个数据集的说明（找键字段、写角标）。 */
export function judgeCheck(
  check: StoredCheck,
  target: string,
  table: DatasetTable,
  spec: DatasetSpec,
  now: number,
): CheckResult {
  const { subject } = check
  const keyField = spec.fields.find((field) => field.role === 'key')?.name ?? null
  const base = {
    dataset: subject.dataset,
    name: spec.name,
    params: { date: target },
    key: subject.key ?? null,
    count: table.rows.length,
    asOf: table.asOf,
    availableAt: table.availableAt,
    provider: table.source.provider,
    official: !table.source.fallback && spec.origin.official,
    fallback: table.source.fallback ? table.source.difference : null,
    external: false,
    fields: spec.fields.map((field) => field.label),
    percent: spec.fields.filter((field) => field.unit === '%').map((field) => field.name),
  }
  const row =
    subject.key === undefined
      ? table.rows.length === 1
        ? table.rows[0]
        : null
      : keyField === null
        ? null
        : (table.rows.find((item) => item[keyField] !== null && String(item[keyField]) === subject.key) ?? null)
  if (subject.exists !== undefined) {
    const present = row !== null
    return {
      verdict: present === subject.exists ? 'hit' : 'miss',
      actual: present,
      at: now,
      cite: { ...base, row },
    }
  }
  if (row === null) {
    const key = subject.key ?? ''
    return {
      verdict: 'void',
      actual: null,
      at: now,
      reason: subject.key === undefined ? msg`那天的表不止一行，条件没写 key` : msg`那天没有 ${key} 这一行`,
      cite: { ...base, row: null },
    }
  }
  const actual = subject.column === undefined ? null : (row[subject.column] ?? null)
  if (typeof actual !== 'number' || check.op === null || check.threshold === null)
    return { verdict: 'void', actual, at: now, reason: msg`那一列不是数，比不了`, cite: { ...base, row } }
  return {
    verdict: compare(actual, check.op, check.threshold) ? 'hit' : 'miss',
    actual,
    at: now,
    cite: { ...base, row },
  }
}

/** 战绩：不算事后的、判出对错的那些里，对了几条。 */
export function score(checks: readonly { acceptedAt: number | null; target: string; result: CheckResult | null }[]): {
  hits: number
  total: number
} {
  let hits = 0
  let total = 0
  for (const check of checks) {
    if (check.acceptedAt === null || !check.result || check.result.verdict === 'void') continue
    if (isLate(check.acceptedAt, check.target)) continue
    total++
    if (check.result.verdict === 'hit') hits++
  }
  return { hits, total }
}
