// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟信号两张表的行（#3043）：本机服务（真实源与模拟源一样）把取到的分钟 K 交给这里，读数与回放走 cn-minute-features.ts、
// cn-minute-replay.ts，这里只管「今天」「盘中走到哪一分钟」「区间里有哪些交易日」与拼行。列的说明见 wire/cn/minute-signals.ts。

import { isTradingDay } from './rules'
import {
  barOpenTime,
  completedBars,
  dayCoverage,
  FEATURE_UNIT,
  minuteFeatures,
  SESSION_CLOCKS,
  type MinuteDay,
  type MinuteFeature,
} from './cn-minute-features'
import { replayMinuteSignal, thresholdFromDisplay, type SymbolHistory } from './cn-minute-replay'
import type { CnMinuteReplayParams } from './wire/cn/minute-signals'
import type { DatasetRow } from './wire/dataset'

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000

/** now 在北京时间是哪天、几点几分（HH:MM）。 */
export function beijingClock(now: number): { date: string; clock: string } {
  const iso = new Date(now + BEIJING).toISOString()
  return { date: iso.slice(0, 10), clock: iso.slice(11, 16) }
}

/**
 * 盘中：今天是交易日、已经走完了至少一根（09:31 以后）、还没收完（15:00 那一根走完之前），upTo 是走完的最后一分钟（连续竞价的钟点）。
 * 不在盘中是 null（收盘后、休市日、开盘前：今天的柱要么齐了要么没有）。
 */
export function liveMinute(now: number): { today: string; upTo: string } | null {
  const { date } = beijingClock(now)
  if (!isTradingDay(date, 'cn')) return null
  const done = SESSION_CLOCKS.filter((clock) => barOpenTime(date, clock) + 60_000 <= now)
  if (done.length === 0 || done.length === SESSION_CLOCKS.length) return null
  return { today: date, upTo: done.at(-1)! }
}

/** start 到 end（含两头）里的 A 股交易日，不晚于 today（以后的日子还没有）。 */
export function tradingDatesIn(start: string, end: string, today: string): string[] {
  const out: string[] = []
  for (let time = Date.parse(`${start}T00:00:00Z`); time <= Date.parse(`${end}T00:00:00Z`); time += DAY) {
    const date = new Date(time).toISOString().slice(0, 10)
    if (date > today) break
    if (isTradingDay(date, 'cn')) out.push(date)
  }
  return out
}

/** 只留到 now 为止走完的柱（盘中最新那一根不算）。 */
export const settledDay = (day: MinuteDay, now: number): MinuteDay => ({
  ...day,
  bars: completedBars(day.date, day.bars, now),
})

/** 比例换成表里的百分数写法；放量比、价不换。null 照旧。 */
export function displayOf(feature: MinuteFeature, value: number | null): number | null {
  if (value === null) return null
  return FEATURE_UNIT[feature] === 'ratio' ? value * 100 : value
}

/** 一天的 issues 写成逗号分隔的文字（空是 null）。 */
const issuesText = (issues: readonly string[]) => (issues.length > 0 ? issues.join(',') : null)

/**
 * cn.minuteFeatures 的行：date 不给是最近一个有柱的交易日（days 里最晚的那天）；返回 null 是那天没有（不在能回看的范围里）。
 * asOf 是最后一根柱的收盘时刻（没有柱时是那天的开盘时刻）。
 */
export function minuteFeatureRows(
  symbol: string,
  name: string | null,
  days: readonly MinuteDay[],
  now: number,
  date?: string,
): { rows: DatasetRow[]; asOf: number; date: string } | null {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date))
  const picked = date === undefined ? sorted.at(-1) : sorted.find((day) => day.date === date)
  if (!picked) return null
  const day = settledDay(picked, now)
  const live = liveMinute(now)
  const coverage = dayCoverage(day, live && live.today === day.date ? live.upTo : null)
  const issues = issuesText(coverage.issues)
  const merged = minuteFeatures(day)
  const bars = new Map(day.bars.map((bar) => [bar.clock, bar]))
  const rows = merged.map((row): DatasetRow => {
    const bar = bars.get(row.clock)
    // 09:31 那一行是开盘竞价并进来的：量与额写并过的（竞价 + 09:31）。
    const auction = row.clock === '09:31' && day.bars[0]?.clock <= '09:30' ? day.bars[0] : null
    const volume = (bar?.volume ?? 0) + (auction?.volume ?? 0)
    const amount =
      bar?.amount == null || (auction && auction.amount === null) ? null : bar.amount + (auction?.amount ?? 0)
    return {
      symbol,
      name,
      date: day.date,
      time: barOpenTime(day.date, row.clock),
      clock: row.clock,
      price: row.price,
      vwap: row.vwap,
      pctVsPrevClose: displayOf('pctVsPrevClose', row.pctVsPrevClose),
      pctFromOpen: displayOf('pctFromOpen', row.pctFromOpen),
      volRatio1: row.volRatio1,
      volRatio3: row.volRatio3,
      volRatio5: row.volRatio5,
      dayHighDist: displayOf('dayHighDist', row.dayHighDist),
      dayLowDist: displayOf('dayLowDist', row.dayLowDist),
      open30HighDist: displayOf('open30HighDist', row.open30HighDist),
      open30LowDist: displayOf('open30LowDist', row.open30LowDist),
      limitUpDist: displayOf('limitUpDist', row.limitUpDist),
      limitDownDist: displayOf('limitDownDist', row.limitDownDist),
      volume,
      amount,
      prevClose: day.prevClose,
      limitUp: day.limitUp,
      limitDown: day.limitDown,
      issues,
      barsError: day.barsError ?? null,
      limitError: day.limitError ?? null,
    }
  })
  const last = rows.at(-1)
  const asOf = last ? (last.time as number) + 60_000 : barOpenTime(day.date, '09:31')
  return { rows, asOf, date: day.date }
}

/** cn.minuteReplay 的行（三种 kind，见 wire/cn/minute-signals.ts）。histories 的次序就是 symbol 行的次序。 */
export function minuteReplayRows(
  params: CnMinuteReplayParams,
  histories: readonly SymbolHistory[],
  now: number,
): DatasetRow[] {
  const live = liveMinute(now)
  const { date: today } = beijingClock(now)
  // 今天 09:31 那一根还没走完时今天还没有柱：不进区间（不然开盘前回放会把今天写成停牌，2026-12-24 接真实源时看到的）。
  const started = barOpenTime(today, '09:31') + 60_000 <= now
  const lastDate = started ? today : new Date(Date.parse(`${today}T00:00:00Z`) - DAY).toISOString().slice(0, 10)
  const dates = tradingDatesIn(params.start, params.end, lastDate)
  const condition = {
    feature: params.feature,
    op: params.op,
    threshold: thresholdFromDisplay(params.feature, params.threshold),
  }
  const settled = histories.map((history) => ({ ...history, days: history.days.map((day) => settledDay(day, now)) }))
  const result = replayMinuteSignal(condition, settled, dates, live)
  const common = { feature: params.feature, op: params.op, threshold: params.threshold }
  const blank = {
    date: null,
    clock: null,
    time: null,
    value: null,
    prev: null,
    status: null,
    issues: null,
    expected: null,
    present: null,
    missing: null,
    firstMissing: null,
    upTo: null,
    hits: null,
    closeOnlyHits: null,
    note: null,
    reason: null,
    earliest: null,
    error: null,
  }
  // 随行走进导出的 CSV：这一行的数靠什么算的。
  /* oxlint-disable katana-i18n/no-cjk-literal -- 数据行里的说明（导出 CSV 用），界面按 issues 与条件自己写译文 */
  const byName = params.feature === 'limitUpDist' || params.feature === 'limitDownDist'
  const noteOf = (closeOnly: boolean, extra: string | null = null) =>
    [closeOnly ? '只有每分钟收盘价' : null, byName ? '涨跌停按现在的名字算' : null, extra].filter(Boolean).join('；') ||
    null
  const trailer = (name: { symbol: string; closeOnlyHits: number }) =>
    noteOf(
      result.days.some((day) => day.symbol === name.symbol && day.closeOnly),
      name.closeOnlyHits > 0 ? `其中 ${name.closeOnlyHits} 次来自只有每分钟收盘价的日子` : null,
    )
  /* oxlint-enable katana-i18n/no-cjk-literal */
  const names = new Map(histories.map((history) => [history.symbol, history.name]))
  const rows: DatasetRow[] = []
  for (const trigger of result.triggers)
    rows.push({
      ...blank,
      ...common,
      kind: 'trigger',
      symbol: trigger.symbol,
      name: trigger.name,
      date: trigger.date,
      clock: trigger.clock,
      time: trigger.time,
      value: displayOf(params.feature, trigger.value),
      prev: displayOf(params.feature, trigger.prev),
      issues: trigger.closeOnly ? 'closeOnly' : null,
      note: noteOf(trigger.closeOnly),
    })
  for (const day of result.days)
    rows.push({
      ...blank,
      ...common,
      kind: 'day',
      symbol: day.symbol,
      name: names.get(day.symbol) ?? null,
      date: day.date,
      status: day.status,
      issues: day.coverage ? issuesText(day.coverage.issues) : null,
      expected: day.coverage?.expected ?? null,
      present: day.coverage?.present ?? null,
      missing: day.coverage?.missing ?? null,
      firstMissing: day.coverage?.firstMissing ?? null,
      upTo: day.upTo,
      hits: day.hits,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：导出 CSV 的数据说明
      note: noteOf(day.closeOnly, byName && day.error !== undefined ? `日 K 或一分钟 K 没取到：${day.error}` : null),
      error: day.error ?? null,
    })
  for (const [index, one] of result.symbols.entries()) {
    const days = settled[index].days.filter((day) => day.bars.length > 0).map((day) => day.date)
    rows.push({
      ...blank,
      ...common,
      kind: 'symbol',
      symbol: one.symbol,
      name: one.name,
      hits: one.hits,
      closeOnlyHits: one.closeOnlyHits,
      note: trailer(one),
      reason: one.reason,
      earliest: days.length > 0 ? days.sort()[0] : null,
      error: one.error ?? null,
    })
  }
  return rows
}
