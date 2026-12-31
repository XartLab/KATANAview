// SPDX-License-Identifier: AGPL-3.0-only
import { isCnVenue, venueById } from '@katanaview/market/catalog'
import { translateText } from '../../../i18n/translate-message'
import { formatDateTime } from '../../../time/format'
import { zoneOffsetLabel, type DisplayZone } from '../../../time/zone'
import { dec, parseDec, ZERO } from '@katanaview/ledger'
import type { BoardOrder } from './types'
import { statsOf, type PricedFill, type CostFill } from './execution-cost'
import { venueOf, type ExecutionRow } from './execution-monitor'

export function turnover(rows: readonly PricedFill[]) {
  let total = ZERO
  const currency = rows[0]?.fill.spec?.quote
  for (const { fill } of rows) {
    const { spec } = fill
    if (!spec?.quote || spec.quote !== currency || spec.kind === 'inverse' || !parseDec(spec.contractSize)?.gt(0))
      return null
    total = total.plus(dec(fill.qty).times(spec.contractSize).times(fill.price))
  }
  return total
}

// 同一张图的所有分组共用一种单位，规格不全时保留可核实的成交笔数。
export function volumeMetric(rows: readonly PricedFill[]) {
  const countOnly = turnover(rows) === null
  return {
    countOnly,
    value: (group: readonly PricedFill[]) => (countOnly ? group.length : turnover(group)!.toNumber()),
  }
}

export function byKey<T>(rows: readonly T[], key: (r: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    const group = groups.get(k) ?? []
    group.push(row)
    groups.set(k, group)
  }
  return [...groups]
}

// Talos p.13 同一场所的环、分时柱与可用率共用一色。色值来自 KatanaUI。
export function marketColor(index: number) {
  return 'var(--series-' + ([3, 1, 2, 6, 4, 5, 7][index % 7] ?? 3) + ')'
}

export function venueLabel(id: string, unknown: string) {
  return isCnVenue(id) ? translateText(venueById(id)?.name ?? id) : id || unknown
}

export function marketBreakdown(
  rows: readonly PricedFill[],
  unknown: string,
  venues: string[],
  metric = volumeMetric(rows),
) {
  const detail = (group: PricedFill[]) =>
    group[0]?.basis === 'none' ? undefined : dec(statsOf(group).bps).toFixed(2) + ' bp'
  return byKey(rows, (r) => venueOf(r.fill.instrument)).map(([venue, group]) => ({
    label: venueLabel(venue, unknown),
    color: marketColor(venues.indexOf(venue)),
    id: JSON.stringify([venue]),
    detail: detail(group),
    children: byKey(group, (r) => r.fill.instrument).map(([symbol, trades]) => ({
      id: JSON.stringify([venue, symbol]),
      label: symbol,
      color: marketColor(venues.indexOf(venue)),
      value: metric.value(trades),
      detail: detail(trades),
    })),
  }))
}

export function volumeParts(
  group: readonly PricedFill[],
  venues: string[],
  unknown: string,
  metric: ReturnType<typeof volumeMetric>,
) {
  return byKey(group, (r) => venueOf(r.fill.instrument)).map(([venue, items]) => ({
    label: venueLabel(venue, unknown),
    color: marketColor(venues.indexOf(venue)),
    value: metric.value(items),
  }))
}

// 按绝对时间等距分段，标签跟随工作台时区。无成交的时段也占一格，避免压掉等待时间。
export function volumeBins(
  rows: readonly PricedFill[],
  venues: string[],
  unknown: string,
  zone: DisplayZone = 'utc',
  metric = volumeMetric(rows),
) {
  const dated = rows.filter((r) => r.fill.time !== null && Number.isFinite(r.fill.time))
  if (!dated.length) return []
  const min = dated.reduce((v, r) => Math.min(v, r.fill.time!), Infinity)
  const max = dated.reduce((v, r) => Math.max(v, r.fill.time!), 0)
  const span = max - min
  const step =
    [1000, 5000, 10000, 30000, 60000, 300000, 900000, 3600000, 14400000, 86400000].find((n) => span <= n * 24) ??
    Math.ceil(span / (86400000 * 24)) * 86400000
  const first = Math.floor(min / step) * step
  const count = Math.floor((max - first) / step) + 1
  const bins = new Map(byKey(dated, (r) => String(Math.floor(r.fill.time! / step) * step)))
  return Array.from({ length: count }, (_, i) => {
    const at = first + i * step
    const group = bins.get(String(at)) ?? []
    const stamp = formatDateTime(at, zone)
    const parts = volumeParts(group, venues, unknown, metric)
    const time = step >= 86400000 ? stamp.slice(5, 10) : stamp.slice(11, step < 60000 ? 19 : 16)
    return {
      key: String(at),
      start: at,
      end: at + step,
      label: i % Math.ceil(count / 5) === 0 ? time : '',
      title: [stamp + ' ' + zoneOffsetLabel(zone, at), ...parts.map((p) => p.label + ' ' + p.value)].join(' · '),
      count: metric.value(group),
      tone: 'accent' as const,
      segments: parts,
    }
  })
}

// 成交时间按 [开始,结束) 刷选。时段内提交但未成交的订单同样计入，向上保留父单供追踪。
export function ordersInWindow(
  rows: ExecutionRow[],
  fills: readonly Pick<CostFill, 'order' | 'time'>[],
  [from, to]: readonly [number, number],
) {
  const inside = (at: number | null | undefined) => at != null && at >= from && at < to
  const selected = new Set(fills.filter((f) => inside(f.time)).map((f) => f.order))
  const parents = new Map<BoardOrder, ExecutionRow>()
  for (const row of rows) for (const child of row.children) parents.set(child, row)
  const keep = new Set<ExecutionRow>()
  for (const row of rows) {
    if (!inside(row.order.submittedAt) && !selected.has(row.key)) continue
    for (let r: ExecutionRow | undefined = row; r && !keep.has(r); r = parents.get(r.order)) keep.add(r)
  }
  return rows.filter((r) => keep.has(r))
}
