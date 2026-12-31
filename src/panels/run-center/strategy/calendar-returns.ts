// SPDX-License-Identifier: AGPL-3.0-only
import { zonedParts } from '@katanaview/chart'
import { formatDate } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone-core'

type Period = { label: string; from: number; to: number; gain: number; benchmark: number | null }

// 收盘所在交易日承接隔夜损益。先复利到日，再对同一星期几的日收益做等权平均。
export function calendarReturns(times: number[], returnsBp: number[], index: (number | null)[], zone: DisplayZone) {
  const months = new Map<string, Period>()
  const days = new Map<string, Period>()
  for (const [i, bp] of returnsBp.entries()) {
    const from = times[i],
      to = times[i + 1]
    const date = formatDate(to, zone)
    const before = index[i],
      after = index[i + 1]
    for (const group of [days, months]) {
      const label = group === days ? date : date.slice(0, 7)
      const p = group.get(label) ?? { label, from, to, gain: 0, benchmark: 0 }
      p.to = to
      p.gain = (1 + p.gain) * (1 + bp / 10000) - 1
      p.benchmark =
        before == null || after == null || before <= -1 || p.benchmark === null
          ? null
          : ((1 + p.benchmark) * (1 + after)) / (1 + before) - 1
      group.set(label, p)
    }
  }
  const weekdays = Array.from({ length: 7 }, () => [] as Period[])
  for (const d of days.values()) weekdays[(zonedParts(d.to, zone).weekday + 6) % 7].push(d)
  return { months: [...months.values()], weekdays }
}
