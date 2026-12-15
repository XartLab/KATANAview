// SPDX-License-Identifier: AGPL-3.0-only
import type { OhlcvSchemaName } from '@katanaview/market/wire/standard/records'
import { gapFetchOf } from '../data-check/warehouse-check.ts'
import { calendarOfInstrument, expectedDays, type Calendar } from '../warehouse/calendar.ts'
import type { FetchOutcome, FetchResult, RecordedOutcome } from '../warehouse/fetch-outcome.ts'
import { findGaps } from '../warehouse/gaps.ts'
import type { Interval, ListedSeries, Warehouse } from '../warehouse/warehouse.ts'
import type { Derived } from './ops.ts'

// 数据状态（#2377）：本地仓库里每个序列一行——来源、覆盖区间、缺口、最近一次取数。读的就是 `pnpm data:check` 读的那几样
// （warehouse.coverage、findGaps、fetchOutcomes，缺口的上次取数用 gapFetchOf），命令行与界面同一份逻辑，不另算一套（决策记录 0046）。
// 只读：不写仓库、不拿锁；「重新取」在 route.ts，走回补用的 refetchRange。
// 范围只有仓库里真有的序列（内置的 A 股、币安、OKX）：按配置接的源的 K 线不进仓库（决策记录 0044、0045），没有覆盖与缺口可说，
// 界面那一边只列它们声明了什么（用 /data-sources 已有的清单），不在这里编数。

/** 一个序列「最近取数记录」最多列几条：issue #2377 定的「最近 20 次」。仓库每个分区只留最近一次（0045 第 11 条），所以实际是各分区最近一次，不足 20 条就是全部。 */
export const OUTCOME_LIMIT = 20

const NS_PER_MS = 1_000_000n
const ms = (ns: bigint) => Number(ns / NS_PER_MS)

export type OutcomeStatus = {
  at: number
  source: string
  result: FetchResult
  /** 取的区间 [from, to)，毫秒。 */
  from: number
  to: number
  rows?: number
  reason?: string
}

export type GapFetchStatus =
  | { kind: 'hit'; outcome: OutcomeStatus }
  | { kind: 'other-segment'; outcome: OutcomeStatus }
  | { kind: 'none' }

export type GapStatus = {
  /** 缺口 [from, to)，毫秒（UTC 日的边界）。 */
  from: number
  to: number
  /** 缺几个交易日（按交易日历，不是日历天）。 */
  days: number
  /** 缺的交易日按 UTC 月分开数（YYYY-MM → 天数，升序，合计等于 days）：界面的分布条按它画。 */
  months: { month: string; days: number }[]
  /** tail：在已存的最后一段之后；middle：夹在已存的两段中间。 */
  position: 'tail' | 'middle'
  lastFetch: GapFetchStatus
}

/** 灯：ok 好；warn 有缺口；danger 最近一次取数失败（失败压过缺口）。 */
export type DatasetLight = 'ok' | 'warn' | 'danger'

export type DatasetStatus = {
  id: string
  schema: OhlcvSchemaName
  instrument: string
  source: string | null
  calendar: Calendar
  /** 已闭合的覆盖：最早与最晚的边界（毫秒）、几段；一段都没有是 null。 */
  coverage: { from: number; to: number; segments: number } | null
  /** 存了几行（闭合帧的行数合计，读索引帧，不解压）：「清除」前写明删多少（#2860）。 */
  rows: number
  /** 由它算出来的派生数据（编号）；空的不给「重算」（#2860）。 */
  derived: string[]
  gapCount: number
  /** 缺口合计缺几个交易日。 */
  gapDays: number
  gaps: GapStatus[]
  /** 各分区最近一次取数里最晚的那条；一条都没有是 null。 */
  lastFetch: OutcomeStatus | null
  /** 最近的取数记录（新的在前，最多 OUTCOME_LIMIT 条）与总数。 */
  outcomes: OutcomeStatus[]
  outcomesTotal: number
  light: DatasetLight
}

export type DataStatus = {
  /** 读的这一刻（毫秒）。 */
  at: number
  datasets: DatasetStatus[]
}

function outcomeStatus(outcome: FetchOutcome): OutcomeStatus {
  return {
    at: outcome.at,
    source: outcome.source,
    result: outcome.result,
    from: ms(outcome.from),
    to: ms(outcome.to),
    ...(outcome.rows === undefined ? {} : { rows: outcome.rows }),
    ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
  }
}

/** 缺的日子（每天一个起点，纳秒，升序）按 UTC 月数一遍。 */
export function monthsOf(days: readonly bigint[]): { month: string; days: number }[] {
  const out: { month: string; days: number }[] = []
  for (const day of days) {
    const month = new Date(ms(day)).toISOString().slice(0, 7)
    const last = out[out.length - 1]
    if (last?.month === month) last.days++
    else out.push({ month, days: 1 })
  }
  return out
}

export const datasetId = (series: { schema: string; instrument: string }) => `${series.schema}|${series.instrument}`

export function lightOf(lastFetch: OutcomeStatus | null, gapCount: number): DatasetLight {
  if (lastFetch?.result === 'failed') return 'danger'
  return gapCount > 0 ? 'warn' : 'ok'
}

/** 序列的派生数据从哪问（没有就是都没有）。 */
export type DerivedOf = (series: ListedSeries) => readonly Derived[]

export async function datasetStatus(
  warehouse: Warehouse,
  series: ListedSeries,
  now: () => number,
  derivedOf?: DerivedOf,
): Promise<DatasetStatus> {
  const coverage = await warehouse.coverage(series)
  const frames = await warehouse.frames(series)
  const calendar = calendarOfInstrument(series.instrument)
  const found = await findGaps(warehouse, series, { now })
  const recorded: RecordedOutcome[] = await warehouse.fetchOutcomes(series)
  const last = coverage[coverage.length - 1]
  const gaps = found.map((gap: Interval): GapStatus => {
    const fetch = gapFetchOf(series, recorded, gap)
    const days = expectedDays(calendar, gap.from, gap.to)
    return {
      from: ms(gap.from),
      to: ms(gap.to),
      days: days.length,
      months: monthsOf(days),
      position: last && gap.to >= last.to ? 'tail' : 'middle',
      lastFetch: fetch.kind === 'none' ? fetch : { kind: fetch.kind, outcome: outcomeStatus(fetch.outcome) },
    }
  })
  const newestFirst = recorded.map((entry) => entry.outcome).sort((a, b) => b.at - a.at)
  const lastFetch = newestFirst[0] ? outcomeStatus(newestFirst[0]) : null
  return {
    id: datasetId(series),
    schema: series.schema,
    instrument: series.instrument,
    source: series.source ?? null,
    calendar,
    coverage: coverage.length > 0 ? { from: ms(coverage[0].from), to: ms(last.to), segments: coverage.length } : null,
    rows: frames.reduce((sum, frame) => sum + frame.rows, 0),
    derived: (derivedOf?.(series) ?? []).map((item) => item.kind),
    gapCount: gaps.length,
    gapDays: gaps.reduce((sum, gap) => sum + gap.days, 0),
    gaps,
    lastFetch,
    outcomes: newestFirst.slice(0, OUTCOME_LIMIT).map(outcomeStatus),
    outcomesTotal: newestFirst.length,
    light: lightOf(lastFetch, gaps.length),
  }
}

/** 仓库里每个序列的状态（序列按来源、品种、周期排）。 */
export async function readDataStatus(
  warehouse: Warehouse,
  now: () => number,
  derivedOf?: DerivedOf,
): Promise<DataStatus> {
  const listed = await warehouse.list()
  const datasets: DatasetStatus[] = []
  for (const series of listed) datasets.push(await datasetStatus(warehouse, series, now, derivedOf))
  datasets.sort(
    (a, b) =>
      (a.source ?? '').localeCompare(b.source ?? '') ||
      a.instrument.localeCompare(b.instrument) ||
      a.schema.localeCompare(b.schema),
  )
  return { at: now(), datasets }
}
