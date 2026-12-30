// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import type { CostFill } from './execution-cost'
import { done, type ExecutionRow } from './execution-monitor'
import { orderKey } from './selection'

export type WindowSpec = { instrument: string; start: number; end: number; side: 'buy' | 'sell'; limit: string | null }

export function orderWindow(rows: readonly ExecutionRow[], selection: ExecutionRow, asOf?: number): WindowSpec | null {
  const parents = new Map(rows.flatMap((r) => r.children.map((c) => [c, r] as const)))
  let root = selection
  const seen = new Set<ExecutionRow>()
  for (;;) {
    if (seen.has(root) || root.problem === 'conflict') return null
    seen.add(root)
    const p = parents.get(root.order)
    if (!p) break
    root = p
  }
  const o = root.order
  if (o.parentClientId || o.parentLedgerId || o.amended || o.submittedAt == null) return null
  const end = done(o) ? (o.endTime ?? o.tsLast) : (asOf ?? root.last)
  if (
    end === null ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(o.submittedAt) ||
    end < o.submittedAt ||
    !['BUY', 'SELL'].includes(o.orderSide)
  )
    return null
  if (o.orderType !== 'MARKET' && !(o.orderType === 'LIMIT' && parseDec(o.price)?.gt(0))) return null
  return {
    instrument: o.instrumentId,
    start: o.submittedAt,
    end,
    side: o.orderSide === 'BUY' ? 'buy' : 'sell',
    limit: o.orderType === 'LIMIT' ? o.price : null,
  }
}

export function printsInWindow(w: WindowSpec, prints: readonly Trade[]) {
  const limit = parseDec(w.limit)
  if (w.end < w.start || (w.limit !== null && !limit?.gt(0))) return null
  const seen = new Set<string>()
  const trades = prints
    .filter((p) => {
      if (
        !Number.isSafeInteger(p.time) ||
        !p.id ||
        p.time < w.start ||
        p.time > w.end ||
        !Number.isFinite(p.price) ||
        !Number.isFinite(p.amount) ||
        p.price <= 0 ||
        p.amount <= 0 ||
        seen.has(p.id)
      )
        return false
      seen.add(p.id)
      return !limit || (w.side === 'buy' ? limit.gte(p.price) : limit.lte(p.price))
    })
    .sort((a, b) => a.time - b.time)
  if (!trades.length) return null
  let value = ZERO,
    size = ZERO,
    timed = ZERO
  for (const [i, p] of trades.entries()) {
    const px = dec(String(p.price))
    size = size.plus(p.amount)
    value = value.plus(px.times(p.amount))
    // 不回填第一笔之前的时间。同毫秒逐笔按撮合顺序保留最后一笔的持续时间。
    timed = timed.plus(px.times((trades[i + 1]?.time ?? w.end) - p.time))
  }
  const duration = w.end - trades[0].time
  return {
    count: trades.length,
    excluded: seen.size - trades.length,
    vwap: canon(value.div(size)),
    twap: duration > 0 ? canon(timed.div(duration)) : null,
    from: trades[0].time,
  }
}

export function leafKeys(rows: readonly ExecutionRow[], selected: ExecutionRow) {
  const queue = [selected],
    seen = new Set<ExecutionRow>(),
    keys = new Set<string>()
  const map = new Map(rows.map((r) => [r.order, r]))
  for (const r of queue) {
    if (seen.has(r)) continue
    seen.add(r)
    if (!r.children.length) keys.add(orderKey(r.order))
    for (const c of r.children) {
      const child = map.get(c)
      if (child) queue.push(child)
    }
  }
  return keys
}

// 同一成交的到达中价 → 成交前中价 → 成交后中价 → 成交价。
// 冲击是逐笔前后中价的变化，不声称证明因果。三项加总等于到达中价滑点。
export function costParts(fills: readonly CostFill[], prints: readonly Trade[]) {
  let wait = ZERO,
    impact = ZERO,
    spread = ZERO
  const byId = new Map(prints.map((p) => [p.id, p]))
  if (!fills.length || byId.size !== prints.length) return null
  for (const fill of fills) {
    const p = fill.tradeId ? byId.get(fill.tradeId) : undefined
    if (
      !p?.before ||
      !p.after ||
      p.time !== fill.time ||
      !dec(fill.price).eq(p.price) ||
      fill.bench?.basis !== 'mid' ||
      !fill.spec ||
      fill.spec.kind === 'inverse'
    )
      return null
    for (const q of [p.before, p.after]) if (!(Number.isFinite(q.ask) && q.ask >= q.bid && q.bid > 0)) return null
    const units = dec(fill.qty)
      .times(fill.spec.contractSize)
      .times(fill.side === 'buy' ? 1 : -1)
    const before = dec(String(p.before.bid)).plus(p.before.ask).div(2)
    const after = dec(String(p.after.bid)).plus(p.after.ask).div(2)
    wait = wait.plus(before.minus(fill.bench.price).times(units))
    impact = impact.plus(after.minus(before).times(units))
    spread = spread.plus(dec(fill.price).minus(after).times(units))
  }
  return { wait: canon(wait), impact: canon(impact), spread: canon(spread) }
}
