// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, ZERO, type Cashflow, type NavSeries, type Dec } from '@katanaview/ledger'
import { ownerKey } from '../../ledger-tables/attribution'
import type { AttributionInputs } from './portfolio-performance'

// 共享账户中另一策略平掉的批次不能单独重放为新空仓。只要有一边不属于该策略就停止拆分。
export function ambiguousPairing(current: AttributionInputs, strategy: string, until: number) {
  if (!strategy) return false
  const selected = 'strategy:' + strategy
  return current.journal.some((j) => {
    if (j.closeTime > until) return false
    const open = j.openId ? ownerKey(current.owner(j.openId)) : null
    const close = ownerKey(current.owner(j.closeId))
    return (open === selected || close === selected) && (open !== close || j.estimated)
  })
}

// 收盘重建基于实际成交 FIFO 重放。交易盈亏来自定版日线，资金费、分红、利息等取当时账户流水。
// 不套用当前汇率，也不把外部存取款算成利润。无开仓前本金时只展示损益金额。
export function reconstructedPeriods(
  series: NavSeries,
  cashflows: readonly Cashflow[],
  currency: string,
  start: number,
  since: number,
) {
  const flows = cashflows.filter((f) => f.deletedAt === null && f.time > start).sort((a, b) => a.time - b.time)
  let index = 0,
    other = ZERO,
    external = ZERO,
    foreign = false
  const points = series.points
    .filter((p) => p.settled)
    .map((p, i) => {
      while (index < flows.length && flows[index].time <= p.time) {
        const f = flows[index++]
        const value = parseDec(f.amount)
        if (!value || f.currency !== currency) {
          foreign = true
          continue
        }
        if (f.kind === 'deposit' || f.kind === 'withdraw') external = external.plus(value)
        else other = other.plus(value)
      }
      const known = p.nav && p.stale.length === 0 && p.missing.length === 0 && !foreign
      return { point: p, index: i, net: known ? p.nav!.plus(other) : null, external, other, foreign }
    })
  const rows = points.flatMap((r, i) => {
    const p = r.point
    if (p.time < since) return []
    const prev = points[i - 1]
    // 第一笔交易早于所选窗口、又没有更早的收盘点时，不能把此前累计值当成本期收益。
    const anchored = prev !== undefined || start >= since
    const previous = prev ? prev.net : ZERO
    const previousFloating = prev ? prev.point.unrealized : ZERO
    return [
      {
        ...r,
        from: prev?.point.time ?? start,
        to: p.time,
        anchored,
        profit: anchored && previous && r.net ? r.net.minus(previous) : null,
        realized: anchored ? p.realized.minus(prev?.point.realized ?? ZERO) : null,
        floating: anchored && previousFloating && p.unrealized ? p.unrealized.minus(previousFloating) : null,
        fees: anchored ? p.fees.minus(prev?.point.fees ?? ZERO).negated() : null,
        adjustments: anchored && !r.foreign ? r.other.minus(prev?.other ?? ZERO) : null,
        deposits: anchored && !r.foreign ? r.external.minus(prev?.external ?? ZERO) : null,
      },
    ]
  })
  let cumulative: Dec | null = ZERO,
    peak = ZERO
  return rows.map((r, i) => {
    if (i === 0 && !r.anchored) return { ...r, total: ZERO, drawdown: ZERO }
    cumulative = cumulative && r.profit ? cumulative.plus(r.profit) : null
    if (cumulative?.gt(peak)) peak = cumulative
    return { ...r, total: cumulative, drawdown: cumulative?.minus(peak) ?? null }
  })
}
