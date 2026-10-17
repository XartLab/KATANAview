// 交易日志按「一天」「一小时」「星期几」分组时用的时钟：默认跟全局显示时区（displayClock），测试里传 UTC 的，结果不随运行机器的时区变。
import { zonedParts, zonedWallToTime } from '@katanaview/chart'
import { displayZone } from '../time/current'
import type { DisplayZone } from '../time/zone'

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

const clocks = new Map<string, Clock>()

/** 某个时区里的时钟（同一个时区同一个对象，useMemo 的依赖里放它是稳的）。夏令时由 Intl 管，不手写偏移。 */
export function zonedClock(zone: DisplayZone): Clock {
  let clock = clocks.get(zone)
  if (!clock) {
    clock = {
      parts(time) {
        const p = zonedParts(time, zone)
        return { year: p.year, month: p.month + 1, day: p.day, hour: p.hour, weekday: MONDAY_FIRST[p.weekday] }
      },
      midnight: (year, month, day) => zonedWallToTime({ year, month: month - 1, day }, zone),
    }
    clocks.set(zone, clock)
  }
  return clock
}

/** 现在全局显示时区的时钟：交易日志的「一天」「一小时」「星期几」跟着显示时区走（决策记录 0023）。 */
export const displayClock = (): Clock => zonedClock(displayZone())

export const utcClock: Clock = zonedClock('utc')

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
