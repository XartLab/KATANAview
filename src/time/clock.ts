// SPDX-License-Identifier: AGPL-3.0-only
import { zonedParts, zonedWallToTime } from '@katanaview/chart'
import type { Clock } from '@katanaview/ledger'
import { displayZone } from './current'
import type { DisplayZone } from './zone'

// 交易日志按「一天」「一小时」「星期几」分组时用的时钟，跟全局显示时区走（决策记录 0023）。
// 台账包只有本机时区与 UTC 两个固定时钟（它不依赖图表包，也不知道显示时区）；按时区的时钟在应用这一层造好再交给它。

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

/** 跟着全局显示时区的时钟：每次取都按当时的显示时区算（偏好在网关造好之后才读进来，之后还会改），交给网关的风控切「今天」。 */
export const displayClock: Clock = {
  parts: (time) => zonedClock(displayZone()).parts(time),
  midnight: (year, month, day) => zonedClock(displayZone()).midnight(year, month, day),
}
