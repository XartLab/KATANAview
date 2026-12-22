// SPDX-License-Identifier: AGPL-3.0-only
import { zonedParts, zonedWallToTime } from '@katanaview/chart'
import { MACRO_CALENDAR } from '@katanaview/market/wire/macro'
import type { DatasetProvider } from '../connections/sources/sources'
import { type DisplayZone } from '../time/zone'

// 经济日历的取数窗口（#1202）。数据集 macro.calendar 的 back / days 是 UTC 日，服务也只按 UTC 日取、不知道显示时区；
// 而表是按显示时区分日的。上海（UTC+8）的首日 00:00–08:00 属于前一个 UTC 日，纽约（UTC-4/-5）的末日晚上属于后一个 UTC 日，
// 照原样取就会漏。做法放在离显示时区最近的这一层（前端）：请求的范围按显示时区算（今天 = 显示时区的今天，往前 back 天起取 days 个日历日），
// 向外取到盖住它的整数个 UTC 日（两头至多各多一天），再按范围裁回来。服务与数据集的参数含义不变，只是 back / days 的上限各放宽 1 与 2。

const DAY = 86_400_000

const whole = (value: unknown, fallback: number): number | null => {
  if (value === undefined || value === '') return fallback
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isInteger(number) ? number : null
}

type CalendarWindow = {
  /** 实际问服务的参数：盖住请求范围的整数个 UTC 日。 */
  fetch: Record<string, unknown>
  /** 请求的范围，显示时区的日历日边界：[from, to)，UTC 毫秒。 */
  from: number
  to: number
}

/** 参数认不得时是 null：原样交给服务去报错，不替它判断。 */
function calendarWindow(params: Record<string, unknown>, zone: DisplayZone, now: number): CalendarWindow | null {
  const back = whole(params.back, 0)
  const days = whole(params.days, 7)
  if (back === null || days === null || back < 0 || days < 1) return null
  const today = zonedParts(now, zone)
  const wall = { year: today.year, month: today.month, day: today.day - back }
  const from = zonedWallToTime(wall, zone)
  const to = zonedWallToTime({ ...wall, day: wall.day + days }, zone)
  const first = Math.floor(from / DAY)
  return {
    fetch: { ...params, back: Math.floor(now / DAY) - first, days: Math.ceil(to / DAY) - first },
    from,
    to,
  }
}

/** 给 macro.calendar 的提供者套上「多取一天、再裁回」；别的数据集原样。 */
export function withCalendarWindow(
  dataset: string,
  provider: DatasetProvider,
  zone: () => DisplayZone,
  now: () => number,
): DatasetProvider {
  if (dataset !== MACRO_CALENDAR.id) return provider
  return {
    ...provider,
    query: async (id, params, signal) => {
      const window = calendarWindow(params, zone(), now())
      if (!window) return provider.query(id, params, signal)
      const table = await provider.query(id, window.fetch, signal)
      return {
        ...table,
        rows: table.rows.filter(
          (row) => typeof row.time === 'number' && row.time >= window.from && row.time < window.to,
        ),
      }
    },
  }
}
