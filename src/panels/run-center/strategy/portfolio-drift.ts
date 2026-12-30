// SPDX-License-Identifier: AGPL-3.0-only
import { D, parseDec, ZERO } from '@katanaview/ledger'
import type { TargetPortfolio } from '../../kit/order/targets'
import type { RebalanceRow } from '../../ledger-tables/rebalance'

// 只解释再平衡台已经求出的权重。沿用同一实际市值基数，不把在途重新归一到 100%，也不把现金补成一条持仓。
type Source = Pick<
  RebalanceRow,
  'instrument' | 'state' | 'inTarget' | 'actualWeight' | 'projectedWeight' | 'targetWeight'
>
type Missing = Exclude<Source['state'], 'ok'> | 'noTarget' | 'noBase' | 'noWeight'

export function portfolioDrift<T extends Source>(rows: readonly T[], base: string | null) {
  const valuation = parseDec(base)
  const excluded: { row: T; reason: Missing }[] = []
  const entries: { row: T; actual: number; projected: number; improvement: number; adjustment: string }[] = []
  let before = ZERO
  let after = ZERO
  let increase = ZERO
  let decrease = ZERO
  let covered = ZERO
  for (const row of rows) {
    const { state, actualWeight, projectedWeight, targetWeight } = row
    if (state !== 'ok') {
      excluded.push({ row, reason: state })
      continue
    }
    if (!row.inTarget) {
      excluded.push({ row, reason: 'noTarget' })
      continue
    }
    if (!valuation?.gt(0)) {
      excluded.push({ row, reason: 'noBase' })
      continue
    }
    if (
      actualWeight === null ||
      projectedWeight === null ||
      targetWeight === null ||
      ![actualWeight, projectedWeight, targetWeight].every(Number.isFinite)
    ) {
      excluded.push({ row, reason: 'noWeight' })
      continue
    }
    // 超配为正、低配为负。比较绝对值的变化，避免把从超配跨到更大低配的挂单计为改善。
    const actual = new D(actualWeight).minus(targetWeight)
    const projected = new D(projectedWeight).minus(targetWeight)
    const adjustment = projected.negated().times(valuation)
    before = before.plus(actual.abs())
    after = after.plus(projected.abs())
    covered = covered.plus(actualWeight)
    if (adjustment.gt(0)) increase = increase.plus(adjustment)
    if (adjustment.lt(0)) decrease = decrease.minus(adjustment)
    entries.push({
      row,
      actual: actual.toNumber(),
      projected: projected.toNumber(),
      improvement: actual.abs().minus(projected.abs()).toNumber(),
      adjustment: adjustment.toFixed(),
    })
  }
  entries.sort(
    (a, b) =>
      Math.abs(b.projected) - Math.abs(a.projected) ||
      Math.abs(b.actual) - Math.abs(a.actual) ||
      a.row.instrument.localeCompare(b.row.instrument),
  )
  return {
    // 两边不能相抵。单项对总绝对偏离的占比只在仍有偏离时有定义。
    entries: entries.map((item) => ({
      ...item,
      share: after.isZero() ? null : new D(item.projected).abs().div(after).toNumber(),
    })),
    excluded,
    totals: entries.length
      ? {
          before: before.toNumber(),
          after: after.toNumber(),
          improvement: before.minus(after).toNumber(),
          increase: increase.toFixed(),
          decrease: decrease.toFixed(),
          covered: covered.toNumber(),
        }
      : null,
  }
}

// 试算只扣已分到账户的数量。买入无人分配、卖出可卖受限、整手取整、阈值内不动时，余量仍须保留。
export function remainingQuantity(
  delta: string | null,
  trade: { side: 'buy' | 'sell'; allocations: readonly { qty: string }[] } | null,
): string | null {
  let remaining = parseDec(delta)
  if (!remaining) return null
  if (trade) {
    for (const allocation of trade.allocations) {
      const qty = parseDec(allocation.qty)
      if (!qty || qty.lt(0)) return null
      remaining = trade.side === 'buy' ? remaining.minus(qty) : remaining.plus(qty)
    }
  }
  return remaining.toFixed()
}

// 另一份计划只有账户集合、计价币均相同并且存在可比品种时才能用作参考。数量计划没有独立参考权重。
export function comparablePortfolios(
  target: TargetPortfolio,
  plans: readonly TargetPortfolio[],
  rows: readonly Pick<Source, 'instrument' | 'state'>[],
) {
  const eligible = new Set(rows.filter((row) => row.state === 'ok').map((row) => row.instrument))
  const scope = new Set(target.accountIds)
  if (!scope.size || scope.size !== target.accountIds.length) return []
  return plans.filter(
    (plan) =>
      plan.id !== target.id &&
      plan.mode === 'weights' &&
      plan.currency === target.currency &&
      plan.accountIds.length === scope.size &&
      plan.accountIds.every((id) => scope.has(id)) &&
      new Set(plan.accountIds).size === scope.size &&
      plan.items.some((item) => eligible.has(item.instrument)),
  )
}
