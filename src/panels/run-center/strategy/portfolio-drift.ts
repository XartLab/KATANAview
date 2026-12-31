// SPDX-License-Identifier: AGPL-3.0-only
import { D, parseDec, ZERO, type Dec } from '@katanaview/ledger'
import type { TargetPortfolio } from '../../kit/order/targets'
import type { RebalanceRow, RebalanceTrade, TradeAllocation } from '../../ledger-tables/rebalance'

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

// 试算明细以实际分到账户的子项为准。afterWeight 按整张建议单成交算，没有扣掉还在等选账户的部分。
type TrialRow = Pick<RebalanceRow, 'instrument' | 'delta' | 'targetWeight' | 'noTrade'> & {
  trade:
    | (Pick<RebalanceTrade, 'side' | 'qty' | 'value' | 'capped' | 'rounded' | 'limit'> & {
        allocations: readonly Pick<TradeAllocation, 'accountId' | 'qty'>[]
      })
    | null
}
export type GapReason = 'within' | 'lot' | 'sellable' | 'unassigned' | 'precision' | 'up' | 'down' | 'unknown'
type TrialEntry<T extends TrialRow> = { row: T; projected: number; adjustment: string }

function allocatedResult({ row, adjustment }: TrialEntry<TrialRow>, valuation: Dec, accounts: Set<string>) {
  const { trade, noTrade, targetWeight } = row
  const delta = parseDec(row.delta)
  const remaining = parseDec(remainingQuantity(row.delta, trade))
  const needed = parseDec(adjustment)
  if (!delta || !remaining || !needed || targetWeight === null || !Number.isFinite(targetWeight)) return null
  const assigned = delta.minus(remaining)
  const reasons: GapReason[] = []
  const quantities: Partial<Record<GapReason, string>> = {}
  const note = (reason: GapReason, qty: Dec) => {
    reasons.push(reason)
    quantities[reason] = qty.abs().toFixed()
  }
  let amount = remaining.isZero() ? ZERO : needed
  let assignedValue = ZERO
  if (trade) {
    const qty = parseDec(trade.qty)
    const value = parseDec(trade.value)
    if (
      !qty?.gt(0) ||
      !value?.gt(0) ||
      noTrade ||
      qty.gt(delta.abs()) ||
      assigned.abs().gt(qty) ||
      (trade.side === 'buy') !== delta.gt(0) ||
      trade.allocations.some((part) => !accounts.has(part.accountId)) ||
      new Set(trade.allocations.map((part) => part.accountId)).size !== trade.allocations.length
    )
      return null
    // 用求解器的成交额与数量折算，保留品种乘数。不能只用价格乘数量。
    assignedValue = assigned.times(value).div(qty)
    amount = remaining.times(value).div(qty)
    // unallocated 在有最低申报量时也包含整手尾差，不能全归为未分账户。
    if (assigned.abs().lt(qty)) note('unassigned', qty.minus(assigned.abs()))
    if (qty.lt(delta.abs())) {
      note(trade.capped ? 'sellable' : trade.rounded ? 'lot' : 'precision', delta.abs().minus(qty))
    }
    if (trade.limit && !assigned.isZero()) note(trade.limit, assigned)
  } else if (!remaining.isZero()) {
    if (noTrade === 'within') note('within', remaining)
    else if (noTrade === 'lessThanLot') note('lot', remaining)
    else if (noTrade === 'noAvail') note('sellable', remaining)
    else return null
  }
  const drift = amount.negated().div(valuation)
  return {
    assigned: assigned.toFixed(),
    assignedValue,
    remaining: remaining.toFixed(),
    amount,
    drift: drift.toNumber(),
    weight: new D(targetWeight).plus(drift).toNumber(),
    reasons,
    quantities,
  }
}

// entries 由 portfolioDrift 对同一账户集合和计价币筛出。切换原因只筛明细，不改合计和占比分母。
export function rebalanceGaps<T extends TrialRow>(
  entries: readonly TrialEntry<T>[],
  base: string | null,
  accountIds: readonly string[],
) {
  const valuation = parseDec(base)
  const accounts = new Set(accountIds)
  let increase = ZERO
  let decrease = ZERO
  let buys = ZERO
  let sells = ZERO
  let unknown = 0
  const items = entries.map((entry) => {
    const outcome = valuation?.gt(0) ? allocatedResult(entry, valuation, accounts) : null
    if (outcome) {
      const { amount, assignedValue } = outcome
      if (amount.gt(0)) increase = increase.plus(amount)
      if (amount.lt(0)) decrease = decrease.minus(amount)
      if (assignedValue.gt(0)) buys = buys.plus(assignedValue)
      if (assignedValue.lt(0)) sells = sells.minus(assignedValue)
    } else unknown++
    const reasons: GapReason[] = outcome?.reasons ?? ['unknown']
    return { ...entry, outcome, reasons, open: !!outcome && outcome.remaining !== '0' }
  })
  items.sort((a, b) => {
    if (!a.outcome || !b.outcome) return a.outcome ? -1 : b.outcome ? 1 : 0
    return b.outcome.amount.abs().comparedTo(a.outcome.amount.abs()) || Math.abs(b.projected) - Math.abs(a.projected)
  })
  const total = increase.plus(decrease)
  const verified = !!entries.length && !unknown && valuation?.gt(0)
  return {
    unknown,
    open: items.filter((item) => item.open).length,
    items: items.map((item) => ({
      ...item,
      share: verified && item.outcome && !total.isZero() ? item.outcome.amount.abs().div(total).toNumber() : null,
    })),
    totals:
      verified && valuation
        ? {
            drift: total.div(valuation).toNumber(),
            increase: increase.toFixed(),
            decrease: decrease.toFixed(),
            buys: buys.toFixed(),
            sells: sells.toFixed(),
          }
        : null,
  }
}
