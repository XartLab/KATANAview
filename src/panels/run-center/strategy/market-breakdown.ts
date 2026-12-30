// SPDX-License-Identifier: AGPL-3.0-only
import { dec, ZERO } from '@katanaview/ledger'
import { statsOf, type PricedFill } from './execution-cost'
import { venueOf } from './execution-monitor'

export function turnover(rows: readonly PricedFill[]) {
  return rows.reduce(
    (sum, { fill }) =>
      fill.spec && fill.spec.kind !== 'inverse'
        ? sum.plus(dec(fill.qty).times(fill.spec.contractSize).times(fill.price))
        : sum,
    ZERO,
  )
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

export function marketBreakdown(rows: readonly PricedFill[], unknown: string, venues: string[]) {
  const detail = (group: PricedFill[]) =>
    group[0]?.basis === 'none' ? undefined : dec(statsOf(group).bps).toFixed(2) + ' bp'
  return byKey(rows, (r) => venueOf(r.fill.instrument)).map(([venue, group]) => ({
    label: venue || unknown,
    color: marketColor(venues.indexOf(venue)),
    id: JSON.stringify([venue]),
    detail: detail(group),
    children: byKey(group, (r) => r.fill.instrument).map(([symbol, trades]) => ({
      id: JSON.stringify([venue, symbol]),
      label: symbol,
      color: marketColor(venues.indexOf(venue)),
      value: turnover(trades).toNumber(),
      detail: detail(trades),
    })),
  }))
}
export function ackDistribution(rows: readonly { venue: string; ack: number | null }[]) {
  return byKey(rows, (r) => r.venue).map(([venue, orders]) => ({
    id: venue,
    label: venue,
    samples: orders.flatMap((r) => (r.ack === null ? [] : [r.ack])),
  }))
}

// 显示等距的 UTC 时间段。无成交的时段也占一格，避免压掉等待时间。
export function volumeBins(rows: readonly PricedFill[], venues: string[], unknown: string) {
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
    const stamp = new Date(at).toISOString().replace('T', ' ')
    const parts = byKey(group, (r) => venueOf(r.fill.instrument)).map(([venue, items]) => ({
      label: venue || unknown,
      color: marketColor(venues.indexOf(venue)),
      value: turnover(items).toNumber(),
    }))
    const time = step >= 86400000 ? stamp.slice(5, 10) : stamp.slice(11, step < 60000 ? 19 : 16)
    return {
      key: String(at),
      label: i % Math.ceil(count / 5) === 0 ? time : '',
      title: [stamp.slice(0, 19) + ' UTC', ...parts.map((p) => p.label + ' ' + p.value)].join(' · '),
      count: turnover(group).toNumber(),
      tone: 'accent' as const,
      segments: parts,
    }
  })
}
