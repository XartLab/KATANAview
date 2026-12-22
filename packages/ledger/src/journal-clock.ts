// SPDX-License-Identifier: AGPL-3.0-only
// 交易日志按「一天」「一小时」「星期几」分组时用的时钟：默认是本机时区（跟现有面板一致），测试里传 UTC 的，结果不随运行机器的时区变。

import { at } from './at.ts'

export type ClockParts = {
  year: number
  /** 1 到 12。 */
  month: number
  day: number
  hour: number
  /** 0 = 星期一 … 6 = 星期日（ATAS 的按星期柱从 Monday 排起）。 */
  weekday: number
}

export type Clock = {
  parts: (time: number) => ClockParts
  /** 某一天零点的毫秒；month 是 1 到 12，日期溢出（2 月 31 日）按日历顺延。 */
  midnight: (year: number, month: number, day: number) => number
}

const MONDAY_FIRST = [6, 0, 1, 2, 3, 4, 5]

export const localClock: Clock = {
  parts(time) {
    const date = new Date(time)
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      weekday: at(MONDAY_FIRST, date.getDay()),
    }
  },
  midnight: (year, month, day) => new Date(year, month - 1, day).getTime(),
}

export const utcClock: Clock = {
  parts(time) {
    const date = new Date(time)
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      weekday: at(MONDAY_FIRST, date.getUTCDay()),
    }
  },
  midnight: (year, month, day) => Date.UTC(year, month - 1, day),
}

const pad = (value: number) => String(value).padStart(2, '0')

/** 'YYYY-MM-DD'。 */
export const dayKey = (parts: Pick<ClockParts, 'year' | 'month' | 'day'>): string =>
  `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`

export function parseDayKey(text: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const probe = new Date(Date.UTC(year, month - 1, day))
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
    ? { year, month, day }
    : null
}

export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate()
