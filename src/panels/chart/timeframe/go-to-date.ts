// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { DEFAULT_TIME_FORMAT, formatCrosshairTime, zonedParts, zonedWallToTime } from '@katanaview/chart'
import { bucketEnd, bucketRule } from '@katanaview/market/resample'
import { frameLabel, frameMs, parseFrame } from '@katanaview/market/frames'
import { translateText } from '../../../i18n/translate-message'
import { intlLocale } from '../../../i18n/intl-locale'
import type { DisplayZone } from '../../../time/zone'

// 「转到日期」「自定义区间」和底部区间快捷键的纯逻辑（#194）：区间 → 周期的对应、日期与时刻的解读、落不到柱上时的取舍。
// 不碰图表和 DOM，单测在 go-to-date.test.ts；怎么把结果用到图上在 go-to.ts。
// 参照 TradingView（只参考行为，不抄代码），2026-10-10 读自它的帮助中心、博客与图表库文档：
// - 底部「Go to」：Date 页选日期，Custom range 页选 From / To（blog/en/customizable-date-range-charts-26355）。
// - 底部的区间快捷键 1D 5D 1M 3M 6M YTD 1Y 5Y All：点了同时改可见范围与周期（support/solutions/43000746464）。
//   区间 → 周期照这九个按钮悬停提示的原文（2026-10-10 读自 tradingview.com）：
//   1D「1 day in 1 minute intervals」、5D「5 days in 5 minutes intervals」、1M「1 month in 30 minutes intervals」、
//   3M「3 months in 1 hour intervals」、6M「6 months in 2 hours intervals」、YTD「Year to day in 1 day intervals」、
//   1Y「1 year in 1 day intervals」、5Y「5 years in 1 week intervals」、All「All data in 1 month intervals」。
//   对应表只有下面的 RANGE_PRESETS 一张。

const DAY = 86_400_000

export type RangeId = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '5Y' | 'All'
/** 区间往回算多远：天数、月数，YTD 是今年 1 月 1 日起，All 是全部历史。 */
type Back = { days: number } | { months: number } | 'ytd' | 'all'
export type RangePreset = { id: RangeId; timeframe: string; back: Back }

/** 底部区间快捷键：区间 → 周期（出处见文件开头）。 */
export const RANGE_PRESETS: readonly RangePreset[] = [
  { id: '1D', timeframe: 'M1', back: { days: 1 } },
  { id: '5D', timeframe: 'M5', back: { days: 5 } },
  { id: '1M', timeframe: 'M30', back: { months: 1 } },
  { id: '3M', timeframe: 'H1', back: { months: 3 } },
  { id: '6M', timeframe: 'H2', back: { months: 6 } },
  { id: 'YTD', timeframe: 'D', back: 'ytd' },
  { id: '1Y', timeframe: 'D', back: { months: 12 } },
  { id: '5Y', timeframe: 'W', back: { months: 60 } },
  { id: 'All', timeframe: 'MN', back: 'all' },
]

/** 周期写给人看的样子，跟在区间后面做按钮的提示：D 日线、W 周线、MN 月线，其余是「30 分钟线」「1 小时线」。 */
export const intervalName = (timeframe: string): string =>
  timeframe === 'D'
    ? t`日线`
    : timeframe === 'W'
      ? t`周线`
      : timeframe === 'MN'
        ? t`月线`
        : t`${translateText(frameLabel(timeframe))}线`

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number; ms: number }

/** 某个时刻在 zone 里的年月日时分秒（month 从 0 起）。 */
function partsOf(time: number, zone: DisplayZone): Parts {
  const p = zonedParts(time, zone)
  return {
    year: p.year,
    month: p.month,
    day: p.day,
    hour: p.hour,
    minute: p.minute,
    second: p.second,
    ms: p.millisecond,
  }
}

/**
 * zone 里的年月日时分秒 → 时刻；日、时这些超出范围的会自动进位（Date 的规矩）。
 * 夏令时：秋天出现两次的钟点取第一次；春天被跳过的钟点（02:30）顺延到拨快之后（03:30）。换算在图表包的 zonedWallToTime。
 */
function timeOf(p: Parts, zone: DisplayZone): number {
  return zonedWallToTime(
    { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second, millisecond: p.ms },
    zone,
  )
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()

/** time 往回数几天、几个月（按 zone 的日历，月末对不上的取那个月最后一天：3 月 31 日往回 1 个月是 2 月 28 日）。 */
function back(time: number, zone: DisplayZone, by: { days?: number; months?: number }): number {
  const p = partsOf(time, zone)
  const total = p.year * 12 + p.month - (by.months ?? 0)
  const year = Math.floor(total / 12)
  const month = ((total % 12) + 12) % 12
  const day = Math.min(p.day, daysInMonth(year, month)) - (by.days ?? 0)
  return timeOf({ ...p, year, month, day }, zone)
}

/**
 * 区间快捷键要看的这一段的起点：以最新一根（last，开盘时间）为终点往回算；All 没有起点（null，要补到数据源没有为止）。
 * 1D、5D 往回数整天，1M 到 5Y 数日历月，YTD 是 last 所在年份 1 月 1 日 0 点；都按 zone 的日历算。
 */
export function rangeStart(preset: RangePreset, last: number, zone: DisplayZone): number | null {
  const by = preset.back
  if (by === 'all') return null
  if (by === 'ytd')
    return timeOf({ ...partsOf(last, zone), month: 0, day: 1, hour: 0, minute: 0, second: 0, ms: 0 }, zone)
  return back(last, zone, by)
}

const pad = (value: number) => String(value).padStart(2, '0')

/** 输入框里的日期（YYYY-MM-DD）→ 年月日；不是一个真有的日子（2 月 30 日、13 月）返回 null。 */
function parseDate(date: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  return month >= 0 && month < 12 && day >= 1 && day <= daysInMonth(year, month) ? { year, month, day } : null
}

/** 输入框里的时刻（HH:mm，也认 HH:mm:ss；空是 00:00）→ 时、分、秒；不合法返回 null。 */
function parseClock(time: string): { hour: number; minute: number; second: number } | null {
  if (time === '') return { hour: 0, minute: 0, second: 0 }
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time)
  if (!match) return null
  const [hour, minute, second] = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)]
  return hour < 24 && minute < 60 && second < 60 ? { hour, minute, second } : null
}

/**
 * 「日期 + 时刻」按 zone 解读成时刻（毫秒）。时刻可以空（当天 0 点）。不合法返回 null。
 * 夏令时跳过去的那个钟点（例 02:30）顺延到拨快之后，不报错（见 timeOf）。
 */
export function parseDateTime(date: string, time: string, zone: DisplayZone): number | null {
  const day = parseDate(date)
  const clock = parseClock(time)
  return day && clock ? timeOf({ ...day, ...clock, ms: 0 }, zone) : null
}

/** 某一天（YYYY-MM-DD）按 zone 的起点与最后一毫秒；自定义区间的「止」是当天结束。不合法返回 null。 */
export function dayBounds(date: string, zone: DisplayZone): { start: number; end: number } | null {
  const day = parseDate(date)
  if (!day) return null
  const midnight = { ...day, hour: 0, minute: 0, second: 0, ms: 0 }
  return { start: timeOf(midnight, zone), end: timeOf({ ...midnight, day: day.day + 1 }, zone) - 1 }
}

/** 时刻 → 输入框的日期（YYYY-MM-DD）与时刻（HH:mm），按 zone。 */
export function toInputs(time: number, zone: DisplayZone): { date: string; time: string } {
  const p = partsOf(time, zone)
  return {
    date: `${String(p.year).padStart(4, '0')}-${pad(p.month + 1)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
  }
}

/** 这个周期是不是日线以上（十字线只写日期）。 */
export const isDaily = (frame: string | null) => {
  const parsed = frame === null ? null : parseFrame(frame)
  return parsed !== null && (parsed.unit === 'MN' || (frameMs(parsed) ?? 0) >= DAY)
}

/**
 * 每根柱占到哪一刻（不含）：时间柱按周期的桶（日内的桶最多到当天结束，月、季、年按 UTC 日历，跟数据源的桶一样）；非时间柱一根接着一根，到下一根开盘，最后一根还在形成，没有终点。
 * 时间柱之间有空隙（休市、数据缺口）时，空隙里的时刻不属于任何一根。
 */
export function barEnds(times: readonly number[], frame: string | null): (index: number) => number {
  const parsed = frame === null ? null : parseFrame(frame)
  if (parsed) {
    const rule = bucketRule(parsed)
    return (index) => bucketEnd(times[index], rule)
  }
  return (index) => (index + 1 < times.length ? times[index + 1] : Infinity)
}

/** 落在哪一根：inside 落在这一根的时间里；gap 在两根之间的空隙里；before 早于第一根；after 晚于最后一根（还没有这根）。 */
export type Landing = { index: number; kind: 'inside' | 'gap' | 'before' | 'after' }

/**
 * target 落到哪根柱：在某根的时间里就是那根；在空隙里取离得近的一根（一样近取前一根）；早于第一根取第一根，晚于最后一根取最后一根。
 * times 升序（同一时间可以有几根，非时间柱），endOf 给每根柱的终点。没有柱返回 null。
 */
export function locate(times: readonly number[], target: number, endOf: (index: number) => number): Landing | null {
  if (times.length === 0) return null
  // 开盘时间 ≤ target 的最后一根。
  let low = 0
  let high = times.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (times[mid] <= target) low = mid + 1
    else high = mid
  }
  const at = low - 1
  if (at < 0) return { index: 0, kind: 'before' }
  if (target < endOf(at)) return { index: at, kind: 'inside' }
  if (at === times.length - 1) return { index: at, kind: 'after' }
  const behind = target - endOf(at)
  const ahead = times[at + 1] - target
  return { index: ahead < behind ? at + 1 : at, kind: 'gap' }
}

/** 第一根开盘时间 ≥ from 的序号（都比 from 早时是 times.length）。 */
export function firstFrom(times: readonly number[], from: number): number {
  let low = 0
  let high = times.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (times[mid] < from) low = mid + 1
    else high = mid
  }
  return low
}

/** 最后一根开盘时间 ≤ to 的序号（都比 to 晚时是 -1）。 */
export function lastUpTo(times: readonly number[], to: number): number {
  return firstFrom(times, to + 1) - 1
}

/** 把第 index 根放在视野正中，保持现在看得见的根数（逻辑序号，给 setVisibleLogicalRange）。 */
export function centeredOn(index: number, visible: { from: number; to: number }): { from: number; to: number } {
  const half = (visible.to - visible.from) / 2
  return { from: index - half, to: index + half }
}

/** 柱距已到下限时，优先舍弃定位区间两侧的留白。整笔仍放不下就保住进场。 */
export function fitFocus(entry: number, exit: number, visible: { from: number; to: number }) {
  const fits = exit - entry + 1 <= visible.to - visible.from
  return centeredOn(fits ? (entry + exit) / 2 : entry, visible)
}

/**
 * 换周期后把图的左边缘放回原来的时刻（设置「换周期时图表靠左」）：新周期的柱里，开盘时间 ≤ time 的最后一根（新柱比旧柱粗时 time
 * 落在它里面）放在左边缘，没有这么早的取第一根；保持现在看得见的根数。逻辑序号，给 setVisibleLogicalRange。
 */
export function pinnedLeft(
  times: readonly number[],
  time: number,
  visible: { from: number; to: number },
): { from: number; to: number } {
  const from = Math.max(0, lastUpTo(times, time)) - 0.5
  return { from, to: from + (visible.to - visible.from) }
}

/** 时刻怎么写给人看：同十字线的写法（周几 日期 时:分），按图表的时区。 */
export const showTime = (time: number, zone: DisplayZone, frame: string | null) =>
  formatCrosshairTime(time, zone, isDaily(frame), false, DEFAULT_TIME_FORMAT, intlLocale())

/** 落到的那一根不是正好的，说明为什么、落在哪；正好落在一根里（inside）不说。 */
export function landingNote(
  landing: Landing,
  target: number,
  landed: number,
  zone: DisplayZone,
  frame: string | null,
): string | null {
  const at = showTime(target, zone, frame)
  const to = showTime(landed, zone, frame)
  switch (landing.kind) {
    case 'inside':
      return null
    case 'before':
      return t`${at} 早于第一根柱，已落到最早的一根（${to}）`
    case 'after':
      return t`${at} 还没有柱，已落到最新的一根（${to}）`
    case 'gap':
      return t`${at} 没有柱（休市或数据缺口），已落到最近的一根（${to}）`
  }
}

/** 看一笔交易时，开仓前、平仓后各留这么多根（至少）；一笔很短也不会缩成一两根柱。 */
export const FOCUS_MIN_BARS = 20

/**
 * 「摆到某一段」（面板动作 showRange）要看的区间：从 from 到 to 左右各留一半的跨度、至少 FOCUS_MIN_BARS 根柱，
 * 开仓前到平仓后一段，照 TradingView 点交易列表里的一笔时图上滚到那一笔、前后留出上下文。intervalMs 是这张图一根柱的毫秒数（非时间柱是 0 或没有）。
 */
export function focusWindow(from: number, to: number, intervalMs: number | null): { from: number; to: number } {
  const span = Math.max(0, to - from)
  const bars = intervalMs !== null && Number.isFinite(intervalMs) && intervalMs > 0 ? FOCUS_MIN_BARS * intervalMs : 0
  const pad = Math.max(span / 2, bars)
  return { from: from - pad, to: to + pad }
}
