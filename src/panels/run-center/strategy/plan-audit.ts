// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import type { EngineExecutionPlan } from '@katanaview/market/wire/engine'
import { done, type ExecutionRow } from './execution-monitor'
import type { BoardFill, StrategyInstance } from './types'
import { fillKey } from './selection'

type Revision = EngineExecutionPlan['versions'][number]
type Owner = Pick<StrategyInstance, 'account' | 'id' | 'fills'>
export type PlanStatus = 'pause' | 'limit' | 'missing' | 'deviation' | 'conflict' | 'complete' | 'running' | 'waiting'
type Receipt = { fill: BoardFill; duplicate: boolean; reordered: boolean; conflict: boolean }
const stamp = (n: number | null | undefined): n is number => n != null && Number.isSafeInteger(n) && n >= 0

function valid(version: Revision) {
  const ids = new Set<string>(),
    numbers = new Set<number>()
  let total = ZERO
  for (const slice of version.slices) {
    const qty = parseDec(slice.qty)
    if (
      !qty?.gt(0) ||
      ids.has(slice.clientOrderId) ||
      numbers.has(slice.no) ||
      slice.start >= slice.end ||
      slice.start < version.start ||
      slice.end > version.end
    )
      return false
    ids.add(slice.clientOrderId)
    numbers.add(slice.no)
    total = total.plus(qty)
  }
  return total.gt(0) && total.eq(version.totalQty)
}

// 乱序由接收时间判定。重发的接收时间可以不同，但同一成交号的经济内容不能变。
function receipts(fills: BoardFill[]) {
  const byId = new Map<string, Receipt>()
  let latest = -Infinity
  return fills
    .sort(
      (a, b) =>
        (a.receivedAt ?? a.tsEvent ?? Infinity) - (b.receivedAt ?? b.tsEvent ?? Infinity) ||
        (a.tsEvent ?? Infinity) - (b.tsEvent ?? Infinity),
    )
    .map((fill) => {
      const id = fillKey(fill)
      const previous = byId.get(id)
      let conflict = false
      if (previous) {
        const before = previous.fill
        if (
          before.tsEvent !== fill.tsEvent ||
          before.planVersion !== fill.planVersion ||
          before.venueOrderId !== fill.venueOrderId ||
          !parseDec(before.lastQty)?.eq(fill.lastQty) ||
          !parseDec(before.lastPx)?.eq(fill.lastPx)
        ) {
          previous.conflict = true
          conflict = true
        }
      }
      const timed = stamp(fill.receivedAt) && stamp(fill.tsEvent)
      const reordered = !previous && timed && fill.tsEvent! < latest
      if (!previous && timed) latest = Math.max(latest, fill.tsEvent!)
      const result = { fill, duplicate: !!previous, reordered, conflict }
      if (!previous) byId.set(id, result)
      return result
    })
}

// 每次改量是一份完整快照。查看旧版本时，只接纳切版前已收到的回报；最新版本保留早先有效的成交。
export function planAudit(
  parent: ExecutionRow,
  rows: readonly ExecutionRow[],
  owner: Owner | null,
  now: number | undefined,
  selection?: number,
) {
  const { order } = parent
  const plan = order.executionPlan
  if (!owner || !plan || order.strategyId !== owner.id || plan.id !== order.planId || plan.account !== owner.account)
    return null
  const clock = plan.asOf ?? now ?? parent.last
  if (!stamp(clock)) return null
  const versions = plan.versions.filter((v) => v.effectiveAt <= clock).sort((a, b) => a.effectiveAt - b.effectiveAt)
  const current = versions.at(-1)
  if (!current) return null
  if (
    versions.some(
      (v, i) =>
        !valid(v) || (i > 0 && (v.version <= versions[i - 1].version || v.effectiveAt <= versions[i - 1].effectiveAt)),
    )
  )
    return { invalid: true } as const
  const revision = versions.find((v) => v.version === selection) ?? current
  const index = versions.indexOf(revision)
  const previous = versions[index - 1]
  const until = versions[index + 1]?.effectiveAt
  const cutoff = until === undefined ? clock : until - 1
  const historical = revision !== current
  const controls = plan.events
    .filter((event) => event.at <= cutoff && event.at >= versions[0].effectiveAt)
    .sort((a, b) => a.at - b.at)
  const lastControl = controls.at(-1)
  const hold = lastControl && lastControl.kind !== 'resume' && (historical || !done(order)) ? lastControl : null
  const members = new Set(parent.children)
  const children = new Map(
    rows
      .filter((r) => members.has(r.order) && (r.order.submittedAt == null || r.order.submittedAt <= cutoff))
      .map((r) => [r.order.clientOrderId, r]),
  )
  const ids = new Set(revision.slices.map((s) => s.clientOrderId))
  const raw = receipts(
    owner.fills.filter(
      (f) =>
        f.strategyId === owner.id &&
        f.instrumentId === order.instrumentId &&
        f.orderSide === order.orderSide &&
        ids.has(f.clientOrderId) &&
        (f.receivedAt ?? f.tsEvent ?? Infinity) <= cutoff,
    ),
  )
  const byChild = new Map<string, Receipt[]>()
  for (const event of raw) {
    const key = event.fill.clientOrderId
    const list = byChild.get(key) ?? []
    list.push(event)
    byChild.set(key, list)
  }
  const items = [...revision.slices]
    .sort((a, b) => a.no - b.no)
    .map((slice) => {
      const child = children.get(slice.clientOrderId)
      const sent = child?.order
      const at = sent?.submittedAt
      const origin = versions.find((v) => v.version === sent?.planVersion)
      const original = origin?.slices.find((s) => s.clientOrderId === slice.clientOrderId && s.no === slice.no)
      const events = byChild.get(slice.clientOrderId) ?? []
      const expected = dec(slice.qty)
      const old = previous?.slices.find((s) => s.no === slice.no)
      let amount = ZERO
      let conflict =
        !!child?.conflict ||
        !!(
          sent &&
          (sent.planId !== plan.id ||
            sent.strategyId !== owner.id ||
            sent.instrumentId !== order.instrumentId ||
            sent.orderSide !== order.orderSide)
        )
      let missing = !!sent && (!stamp(at) || sent.planVersion == null)
      let deviation =
        !!sent &&
        sent.planVersion != null &&
        (!origin ||
          !original ||
          !parseDec(sent.quantity)?.eq(slice.qty) ||
          !dec(original.qty).eq(sent.quantity) ||
          (stamp(at) &&
            (at < origin.effectiveAt ||
              at < original.start ||
              at >= original.end ||
              versions.some((v) => v.version > origin.version && v.effectiveAt <= at))))
      for (const event of events) {
        const f = event.fill
        if (event.duplicate) continue
        if (
          !sent ||
          !stamp(at) ||
          !stamp(f.tsEvent) ||
          !stamp(f.receivedAt) ||
          f.planVersion == null ||
          sent.planVersion == null
        ) {
          missing = true
          continue
        }
        if (
          event.conflict ||
          !f.tradeId ||
          !parseDec(f.lastQty)?.gt(0) ||
          !parseDec(f.lastPx)?.gt(0) ||
          f.tsEvent < at ||
          f.receivedAt < f.tsEvent ||
          f.planVersion !== sent.planVersion ||
          (sent.venueOrderId && f.venueOrderId && sent.venueOrderId !== f.venueOrderId)
        ) {
          conflict = true
          event.conflict = true
          continue
        }
        amount = amount.plus(f.lastQty)
      }
      if (amount.gt(expected) || (sent && amount.gt(sent.quantity))) conflict = true
      if (!historical && child?.filled != null && !amount.eq(child.filled)) missing = true
      if (!historical && child && done(child.order) && !amount.eq(expected) && !missing) deviation = true
      const status: PlanStatus = conflict
        ? 'conflict'
        : deviation
          ? 'deviation'
          : missing
            ? 'missing'
            : amount.eq(expected)
              ? 'complete'
              : hold?.kind === 'pause'
                ? 'pause'
                : hold?.kind === 'limit'
                  ? 'limit'
                  : cutoff >= slice.end
                    ? 'missing'
                    : sent
                      ? 'running'
                      : 'waiting'
      return {
        slice,
        child,
        events,
        status,
        old: old?.qty,
        filled: conflict ? null : canon(amount),
        left: conflict ? null : canon(expected.minus(amount)),
        delay: stamp(at) ? at - slice.start : null,
      }
    })
  const filled = items.reduce((sum, item) => sum.plus(item.filled ?? '0'), ZERO)
  const target = dec(revision.totalQty)
  const invalidTotal = items.some((i) => i.status === 'conflict') || (!historical && !!parent.conflict)
  const deviation =
    items.some((i) => i.status === 'deviation') ||
    [...children.keys()].some((id) => !ids.has(id)) ||
    (!historical &&
      (!target.eq(order.quantity) || (order.planVersion != null && order.planVersion !== current.version)))
  const missing =
    items.some((i) => i.status === 'missing') || (!historical && parent.filled !== null && !filled.eq(parent.filled))
  const status: PlanStatus = invalidTotal
    ? 'conflict'
    : deviation
      ? 'deviation'
      : hold?.kind === 'pause'
        ? 'pause'
        : hold?.kind === 'limit'
          ? 'limit'
          : missing
            ? 'missing'
            : filled.eq(target)
              ? 'complete'
              : items.some((i) => i.child)
                ? 'running'
                : 'waiting'
  return {
    invalid: false,
    plan,
    versions,
    revision,
    until,
    controls,
    hold,
    items,
    raw,
    status,
    filled: invalidTotal ? null : canon(filled),
    left: invalidTotal ? null : canon(target.minus(filled)),
    rate: invalidTotal ? null : canon(filled.times(100).div(target)),
    duplicates: raw.filter((e) => e.duplicate).length + (historical ? 0 : (plan.duplicateCount ?? 0)),
    upstream: historical ? 0 : (plan.duplicateCount ?? 0),
    cutoff,
    reordered: raw.filter((e) => e.reordered).length,
  } as const
}
