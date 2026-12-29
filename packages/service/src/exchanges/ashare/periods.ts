// SPDX-License-Identifier: AGPL-3.0-only
// 周期与时间：图表的周期 id（市场包 frames.ts 的写法）对上游的周期，上游的时间标签换成柱的开盘时间（毫秒 epoch）。
// - 日线：交易日的 UTC 0 点（#193 的约定，柱属于哪一天由交易所当地日期定）；周线归到那一周的周一、月线归到那个月的 1 号（同 resample.ts 的桶）。
// - 分钟线：上游标的是北京时间、柱的结束时刻（09:35 那根是 09:30–09:35，A 股行情软件的惯例；2026-10-23 真接口核对：
//   腾讯 m5 当天第一根 0935 的开盘就是当天开盘价，午间 1130 之后直接 1305，最后一根 1500；东方财富 klt=5 第一根也是 09:35），
//   开盘时间 = 结束 − 周期。北京时间没有夏令时，固定 UTC+8。
// 只给 A 股交易时段里的柱：上游本来就只出交易时段的，不补空柱，也不用 withResample 合（A 股的 60 分钟是 09:30–10:30、10:30–11:30、13:00–14:00、14:00–15:00，
// 不按整点切，从 1 分钟按整点合会合错）。

import { isTradingDay } from '@katanaview/market/rules'

const DAY = 86_400_000
const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
const MONDAY = 4 * DAY // 1970-01-05 是周一，离 epoch 4 天

export type Period =
  | { kind: 'daily'; unit: 'day' | 'week' | 'month' }
  | { kind: 'minute'; minutes: 1 | 5 | 15 | 30 | 60 }

const PERIODS: Readonly<Record<string, Period>> = {
  M1: { kind: 'minute', minutes: 1 },
  M5: { kind: 'minute', minutes: 5 },
  M15: { kind: 'minute', minutes: 15 },
  M30: { kind: 'minute', minutes: 30 },
  H1: { kind: 'minute', minutes: 60 },
  D: { kind: 'daily', unit: 'day' },
  W: { kind: 'daily', unit: 'week' },
  MN: { kind: 'daily', unit: 'month' },
}

/** 原生给的周期（能力声明里列的就是这些）。 */
export const NATIVE_INTERVALS = Object.keys(PERIODS)

export const periodOf = (interval: string): Period | null => PERIODS[interval] ?? null

/** 'YYYY-MM-DD' → 那一天的 UTC 0 点。 */
export const dayTime = (date: string): number => Date.parse(`${date}T00:00:00Z`)

/** 毫秒 → 'YYYY-MM-DD'（UTC）。 */
export const isoDate = (time: number): string => new Date(time).toISOString().slice(0, 10)

/** 这一刻在北京是哪天（'YYYY-MM-DD'）。 */
export const beijingDate = (time: number): string => isoDate(time + BEIJING)

/** 日、周、月线：上游的日期（那根柱的最后一个交易日）→ 柱的开盘时间。 */
export function dailyBarTime(unit: 'day' | 'week' | 'month', date: string): number {
  const day = dayTime(date)
  if (unit === 'day') return day
  if (unit === 'week') return Math.floor((day - MONDAY) / (7 * DAY)) * 7 * DAY + MONDAY
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, 1)
}

/** 分钟线：北京时间的结束时刻（YYYY-MM-DD HH:MM）→ 柱的开盘时间。 */
export function minuteBarTime(minutes: number, local: string): number {
  const at = Date.parse(`${local.slice(0, 10)}T${local.slice(11, 16)}:00Z`) - BEIJING
  return at - minutes * MINUTE
}

/** 现在是不是交易日的 09:15–15:05（北京时间）：决定实时轮询的快慢，不是交易规则（时段规则在市场包 rules-cn.ts）。 */
export function marketHours(time: number): boolean {
  const local = new Date(time + BEIJING)
  const clock = local.getUTCHours() * 60 + local.getUTCMinutes()
  return isTradingDay(isoDate(time + BEIJING), 'cn') && clock >= 9 * 60 + 15 && clock <= 15 * 60 + 5
}

/** 连续竞价、开盘头两分钟之后：这时热门票的价格时刻应该一直在走，才能拿来判断一家是不是停住了（午休与收盘后各家的时刻本来就不一样）。 */
export function tradingFlow(time: number): boolean {
  const local = new Date(time + BEIJING)
  const clock = local.getUTCHours() * 60 + local.getUTCMinutes()
  const within = (from: number, to: number) => clock >= from && clock < to
  return (
    isTradingDay(isoDate(time + BEIJING), 'cn') &&
    (within(9 * 60 + 32, 11 * 60 + 30) || within(13 * 60 + 2, 14 * 60 + 57))
  )
}
