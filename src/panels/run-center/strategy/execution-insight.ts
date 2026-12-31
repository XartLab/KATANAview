// SPDX-License-Identifier: AGPL-3.0-only
import { dec, ZERO } from '@katanaview/ledger'
import type { DisplayZone } from '../../../time/zone'
import { formatDateTime } from '../../../time/format'
import { statsOf, type PricedFill } from './execution-cost'
import { venueOf } from './execution-monitor'
import { byKey, turnover, volumeBins } from './market-breakdown'

export type InsightAmount = 'volume' | 'orders' | 'average' | 'cost' | 'fee' | 'slippage'
export type InsightGroup = 'venue' | 'symbol' | 'order'
export type ExecutionMetric = { id: Exclude<InsightAmount, 'fee'> | 'fees'; label: string; value: string }

/** 卡片、曲线、贡献项都用成交价算成交额，平均每单按去重后的订单数作分母。 */
export function executionTotals(rows: readonly PricedFill[]) {
  const stats = statsOf(rows)
  const volume = rows.length ? turnover(rows) : null
  const average = volume && stats.orders ? volume.div(stats.orders) : null
  return { ...stats, volume, average }
}

/** 分时图、归因与逐笔表共享同一批同币种成交。未记录时间就不画不完整的累计线。 */
export function costInsight(rows: readonly PricedFill[], kind: InsightAmount, zone: DisplayZone) {
  const total = executionTotals(rows)
  const available = total[kind] != null && (total.feesComplete || (kind !== 'fee' && kind !== 'cost'))
  const timed = rows.every(({ fill }) => Number.isFinite(fill.time))
  const bins = timed && available ? volumeBins(rows, [], '', zone) : []
  const groups = bins.map((b) =>
    rows.filter(({ fill }) => fill.time != null && fill.time >= b.start && fill.time < b.end),
  )
  const withFees = total.feesComplete && (kind === 'cost' || kind === 'slippage')
  const seen = new Set<string>()
  let sum = ZERO,
    fees = ZERO
  const points = bins.map((b, i) => {
    const group = groups[i]
    for (const row of group) seen.add(row.fill.order)
    if (kind === 'average' || kind === 'volume') sum = sum.plus(turnover(group)!)
    else if (kind !== 'orders') {
      const stats = statsOf(group)
      sum = sum.plus(stats[kind])
      fees = fees.plus(stats.fee)
    }
    const value = kind === 'orders' ? seen.size : kind === 'average' ? sum.div(seen.size).toNumber() : sum.toNumber()
    const stamp = formatDateTime(b.start, zone)
    return {
      label: stamp.slice(5, b.end - b.start < 60000 ? 19 : 16),
      value,
      reference: withFees ? fees.toNumber() : undefined,
      start: b.start,
      end: b.end,
      empty: !group.length,
    }
  })
  const pointByKey = new Map(groups.flatMap((group, i) => group.map((r) => [r.fill.key, i] as const)))
  function amount(row: PricedFill) {
    if (kind === 'volume' || kind === 'average') return turnover([row])!
    if (kind === 'orders') return ZERO
    return kind === 'cost' ? dec(row.slippage).plus(row.fee) : dec(row[kind])
  }
  function drivers(dimension: InsightGroup) {
    if (!available) return []
    return byKey(rows, ({ fill }) =>
      dimension === 'venue' ? venueOf(fill.instrument) : dimension === 'symbol' ? fill.instrument : fill.order,
    )
      .map(([key, records]) => {
        const largest = records.reduce((a, b) => (amount(a).abs().gte(amount(b).abs()) ? a : b))
        return { key, amount: dec(String(executionTotals(records)[kind])), point: pointByKey.get(largest.fill.key) }
      })
      .sort((a, b) => b.amount.abs().comparedTo(a.amount.abs()) ?? 0)
      .slice(0, 3)
  }
  return { points, total, drivers, withFees }
}
