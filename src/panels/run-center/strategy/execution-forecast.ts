// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO, type Dec } from '@katanaview/ledger'
import type { EnginePreTrade } from '@katanaview/market/wire/engine'
import { costReport, feeGap, type CostFill } from './execution-cost'
import type { ExecutionRow } from './execution-monitor'
import type { ScenarioRates } from './execution-scenarios'
import { orderJourney } from './order-journey'
import { fillKey, orderKey } from './selection'
import type { BoardOrder, BoardFill, StrategyInstance } from './types'

type Account = Pick<
  StrategyInstance,
  'account' | 'id' | 'orders' | 'fills' | 'costSpecs' | 'instrumentTerms' | 'rawQuantitySymbols' | 'fillsTruncated'
>
type Part = keyof ScenarioRates | 'total'
type Term = NonNullable<CostFill['spec']>
const components: Part[] = ['fee', 'spread', 'timing', 'impact', 'total']
const positive = (s: unknown) => {
  const n = parseDec(s)
  return n?.gt(0) ? n : null
}

function distinctForecast(a: EnginePreTrade, b: EnginePreTrade) {
  return (Object.keys(a) as (keyof EnginePreTrade)[]).some((key) => a[key] !== b[key])
}

// 核对每版实际可分配的数量。修订版的 totalQty 包括已发的旧片，不能把它再次计入试算。
function matchesPlan(parent: BoardOrder, orders: BoardOrder[], p: EnginePreTrade) {
  const plan = parent.executionPlan
  if (!plan) return positive(parent.quantity)?.eq(p.qty)
  const snapshots = plan.versions.filter((v) => v.version === p.version)
  if (plan.account !== p.account || plan.id !== parent.planId || snapshots.length !== 1) return false
  const snapshot = snapshots[0]
  if (p.at > snapshot.effectiveAt || (plan.asOf != null && snapshot.effectiveAt > plan.asOf)) return false
  const slices = new Map(snapshot.slices.map((slice) => [slice.clientOrderId, slice.qty]))
  if (
    slices.size !== snapshot.slices.length ||
    orders.some(
      (o) => o !== parent && o.planVersion === p.version && !positive(slices.get(o.clientOrderId))?.eq(o.quantity),
    )
  )
    return false
  const prior = orders.filter((o) => o !== parent && o.planVersion != null && o.planVersion < p.version)
  const sent = prior.reduce((n, order) => n.plus(order.quantity), ZERO)
  return positive(snapshot.totalQty)?.minus(sent).eq(p.qty)
}

function validPrediction(p: EnginePreTrade, parent: BoardOrder, account: string, spec: Term, orders: BoardOrder[]) {
  return (
    p.account === account &&
    p.parentClientId === parent.clientOrderId &&
    p.instrument === parent.instrumentId &&
    p.side === parent.orderSide &&
    p.currency === spec.quote &&
    positive(p.mid) &&
    positive(p.qty) &&
    positive(p.limit) &&
    positive(parent.executionPlan?.versions.find((v) => v.version === p.version)?.limit ?? parent.price)?.eq(p.limit) &&
    (!parent.executionPlan?.versions.some((v) => v.limit != null) ||
      positive(parent.price)?.eq(parent.executionPlan.versions.at(-1)?.limit ?? 0)) &&
    matchesPlan(parent, orders, p)
  )
}

// 数量来自 analysis-engine 转换过的基础数量。冻结中价是唯一基准，不接受历史行情查询回填。
function compare(p: EnginePreTrade, fills: BoardFill[], spec: Term) {
  const rates: Record<keyof ScenarioRates, number> = {
    fee: p.feeBp,
    spread: p.spreadBp,
    timing: p.waitBp,
    impact: p.impactBp,
  }
  const amounts = new Map(components.map((k) => [k, { qty: ZERO, cash: ZERO }]))
  function add(k: Part, qty: string, value: Dec | null) {
    if (value == null) return
    const row = amounts.get(k)!
    amounts.set(k, { qty: row.qty.plus(qty), cash: row.cash.plus(value) })
  }
  const byKey = new Map(fills.map((f) => [fillKey(f), f]))
  const priced = costReport(
    fills.map((f): CostFill => ({
      key: fillKey(f),
      order: orderKey(f),
      instrument: p.instrument,
      side: p.side === 'BUY' ? 'buy' : 'sell',
      time: f.tsEvent,
      qty: f.lastQty,
      price: f.lastPx,
      spec,
      bench: { price: p.mid, basis: 'mid', time: p.at, dataTime: null },
      fees:
        f.commission != null && parseDec(f.commission) && f.commissionCurrency
          ? [{ kind: 'commission', amount: f.commission, currency: f.commissionCurrency }]
          : null,
    })),
  )
  // 与 interval-cost 的口径一致。两侧中价可分别缺失，不拿缺损的分项相加猜总损耗。
  for (const section of priced.sections)
    for (const row of section.rows) {
      const { key, qty, price } = row.fill
      const f = byKey.get(key)!
      const before = positive(f.beforeMid)
      const after = positive(f.afterMid)
      const units = dec(qty).times(p.side === 'BUY' ? 1 : -1)
      add('timing', qty, before && before.minus(p.mid).times(units))
      add('impact', qty, before && after && after.minus(before).times(units))
      add('spread', qty, after && dec(price).minus(after).times(units))
      if (!feeGap(row) && f.commissionCurrency === spec.quote) {
        add('fee', qty, dec(row.fee))
        add('total', qty, dec(row.slippage).plus(row.fee))
      }
    }
  const total = Object.values(rates).reduce((n, v) => n.plus(String(v)), ZERO)
  const parts = components.map((key) => {
    const { qty, cash } = amounts.get(key)!
    const bp = key === 'total' ? total : dec(String(rates[key]))
    const unit = bp.times(p.mid).shiftedBy(-4)
    const expected = unit.times(qty)
    return {
      key,
      bp: canon(bp),
      qty: canon(qty),
      projected: canon(unit.times(p.qty)),
      expected: qty.gt(0) ? canon(expected) : null,
      actual: qty.gt(0) ? canon(cash) : null,
      delta: qty.gt(0) ? canon(cash.minus(expected)) : null,
    }
  })
  return { forecast: p, parts, fills: fills.length, quantity: canon(fills.reduce((n, f) => n.plus(f.lastQty), ZERO)) }
}

type Gap = 'identity' | 'spec' | 'freeze' | 'missing' | 'receipt' | 'quantity' | 'truncated'
type Version = ReturnType<typeof compare>

// 母单只加各版本实际覆盖部分，整版金额会因调整计划而重叠。
export function parentForecast(versions: readonly Version[]) {
  const totals = versions.flatMap((v) => v.parts.filter((row) => row.key === 'total' && row.actual !== null))
  if (!totals.length) return null
  const qty = totals.reduce((n, row) => n.plus(row.qty), ZERO)
  const expected = totals.reduce((n, row) => n.plus(row.expected!), ZERO)
  const actual = totals.reduce((n, row) => n.plus(row.actual!), ZERO)
  return { qty: canon(qty), expected: canon(expected), actual: canon(actual), delta: canon(actual.minus(expected)) }
}

/** 从当前实例的整棵母单树取同版本成交。版本只对已发子单生效，母单的当前版本不能覆写早先的逐笔。 */
export function executionForecast(instance: Account, rows: readonly ExecutionRow[], current: ExecutionRow) {
  const journey = orderJourney(rows, current, instance.fills, true)
  const gaps = new Set<Gap>()
  const versions: Version[] = []
  const report = { gaps, versions, parent: journey?.root.order, filled: journey?.root.filled ?? null }
  if (
    !journey ||
    journey.root.conflict ||
    journey.root.order.strategyId !== instance.id ||
    !instance.orders.includes(current.order) ||
    !instance.orders.includes(journey.root.order)
  ) {
    gaps.add('identity')
    return report
  }
  const parent = journey.root.order
  const orders = journey.events.filter((e) => e.kind === 'order').map((e) => e.row.order)
  if (orders.some((o) => !instance.orders.includes(o))) {
    gaps.add('identity')
    return report
  }
  if (!orders.some((o) => o.preTrade)) {
    gaps.add('missing')
    return report
  }
  const terms = instance.instrumentTerms?.has(parent.instrumentId)
    ? instance.instrumentTerms.get(parent.instrumentId)
    : instance.costSpecs?.get(parent.instrumentId)
  if (
    !terms ||
    !terms.quote ||
    terms.kind === 'inverse' ||
    instance.rawQuantitySymbols?.includes(parent.instrumentId)
  ) {
    gaps.add('spec')
    return report
  }
  const spec = { kind: terms.kind, quote: terms.quote, contractSize: '1' }
  const predictions = new Map<number, EnginePreTrade>()
  const rejected = new Set<number>()
  for (const order of orders) {
    const p = order.preTrade
    if (!p) continue
    const known = predictions.get(p.version)
    if (
      !validPrediction(p, parent, instance.account, spec, orders) ||
      order.submittedAt == null ||
      p.at > order.submittedAt ||
      (order !== parent && order.planVersion !== p.version) ||
      (known && distinctForecast(known, p))
    ) {
      gaps.add('freeze')
      rejected.add(p.version)
    } else predictions.set(p.version, p)
  }
  const asOf = parent.executionPlan?.asOf
  const grouped = new Map<number, BoardFill[]>()
  const byOrder = new Map<BoardOrder, Dec>()
  for (const event of journey.events) {
    const f = event.fill
    if (!f) continue
    const order = event.row.order
    const p = f.planVersion == null ? undefined : predictions.get(f.planVersion)
    if (
      !p ||
      order.planVersion !== p.version ||
      order.submittedAt == null ||
      p.at > order.submittedAt ||
      event.time == null ||
      event.time < order.submittedAt ||
      (f.receivedAt != null && f.receivedAt < event.time) ||
      (asOf != null && (f.receivedAt ?? event.time) > asOf) ||
      !positive(f.lastQty) ||
      !positive(f.lastPx) ||
      (p.side === 'BUY' ? dec(f.lastPx).gt(p.limit) : dec(f.lastPx).lt(p.limit))
    ) {
      gaps.add('receipt')
      continue
    }
    byOrder.set(order, (byOrder.get(order) ?? ZERO).plus(f.lastQty))
    if (byOrder.get(order)!.gt(order.filledQty)) {
      gaps.add('quantity')
      rejected.add(p.version)
    }
    const matched = grouped.get(p.version) ?? []
    matched.push(f)
    grouped.set(p.version, matched)
  }
  for (const [version, p] of [...predictions].sort(([a], [b]) => a - b)) {
    if (rejected.has(version)) continue
    const group = compare(p, grouped.get(version) ?? [], spec)
    if (dec(group.quantity).gt(p.qty)) gaps.add('quantity')
    else versions.push(group)
  }
  if (!versions.length && !gaps.size) gaps.add('missing')
  if (instance.fillsTruncated) gaps.add('truncated')
  if (report.filled !== null && !versions.reduce((sum, v) => sum.plus(v.quantity), ZERO).eq(report.filled))
    gaps.add('receipt')
  return report
}
