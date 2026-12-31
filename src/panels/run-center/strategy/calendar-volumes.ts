// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import { zonedClock } from '../../../time/clock'
import { formatDate } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone'
import { statsOf, type PricedFill } from './execution-cost'
import { byKey, volumeMetric, volumeParts } from './market-breakdown'

export type CalendarStep = 'day' | 'month'

// 上游已按账户、实例、币种与基准分节。只画有回报的日期，不能把没有历史的月份当成零成交。
export function calendarVolumes(
  rows: readonly PricedFill[],
  step: CalendarStep,
  zone: DisplayZone,
  venues: string[],
  unknown: string,
  metric = volumeMetric(rows),
) {
  const clock = zonedClock(zone)
  const dated = rows.filter((r) => r.fill.time != null && Number.isFinite(r.fill.time))
  const groups = byKey(dated, (r) => formatDate(r.fill.time!, zone).slice(0, step === 'month' ? 7 : 10)).sort(
    ([a], [b]) => a.localeCompare(b),
  )
  let previous: { end: number; cost: string | null; volume: number } | undefined
  return groups.map(([date, items], index) => {
    const { year, month, day } = clock.parts(items[0].fill.time!)
    const start = clock.midnight(year, month, step === 'day' ? day : 1)
    const end = step === 'day' ? clock.midnight(year, month, day + 1) : clock.midnight(year, month + 1, 1)
    const stats = statsOf(items)
    const cost = items[0].basis !== 'none' && stats.feesComplete ? stats.costBps : null
    const count = metric.value(items)
    const last = previous?.end === start ? previous : null
    const volumeChange = last && last.volume > 0 ? (count / last.volume - 1) * 100 : null
    const costChange = last?.cost != null && cost != null ? dec(cost).minus(last.cost).toFixed(2) : null
    previous = { end, cost, volume: count }
    return {
      key: date,
      start,
      end,
      count,
      cost,
      costChange,
      volumeChange,
      fills: stats.count,
      orders: stats.orders,
      label: index % Math.ceil(groups.length / 5) === 0 ? date.slice(step === 'month' ? 2 : 5) : '',
      tone: 'accent' as const,
      segments: volumeParts(items, venues, unknown, metric),
    }
  })
}
