// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, Trade, TradeCoverage } from '@katanaview/chart'
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import { loadTradeWindow } from '../../kit/trade-window'
import type { CostFill } from './execution-cost'
import { done, type ExecutionRow } from './execution-monitor'
import { orderKey } from './selection'

type LimitChange = { time: number; limit: string }
export type WindowSpec = {
  instrument: string
  start: number
  end: number
  side: 'buy' | 'sell'
  limit: string | null
  changes?: LimitChange[]
}

// 台账 orderSteps 按回报时刻记下旧值与新值。只接受能从最终限价完整倒推的记录。
function limitsOf(order: ExecutionRow['order'], start: number, end: number) {
  let limit = order.orderType === 'LIMIT' ? order.price : null
  const events = order.amendments ?? []
  if (order.amended && !events.length) return null
  const changes: LimitChange[] = []
  let until = end + 1
  for (let i = events.length - 1; i >= 0; i--) {
    const { time, note } = events[i]
    if (!Number.isSafeInteger(time) || time <= start || time >= until || typeof note !== 'string') return null
    until = time
    let priced = false
    for (const field of note.split(/;\s*/)) {
      const match = /^(qty|price) (\S+) → (\S+)$/.exec(field)
      if (!match || !parseDec(match[2])?.gt(0) || !parseDec(match[3])?.gt(0)) return null
      if (match[1] === 'qty') continue
      if (priced || !limit || !dec(limit).eq(match[3])) return null
      priced = true
      changes.push({ time, limit })
      limit = match[2]
    }
  }
  return changes.length ? { limit, changes: changes.reverse() } : { limit }
}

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
  if (o.parentClientId || o.parentLedgerId || o.submittedAt == null) return null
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
  const limits = limitsOf(o, o.submittedAt, end)
  if (!limits) return null
  return {
    instrument: o.instrumentId,
    start: o.submittedAt,
    end,
    side: o.orderSide === 'BUY' ? 'buy' : 'sell',
    ...limits,
  }
}

/** 逐笔是否满足母单限价，与档案是否完整是两件事。 */
function observedPrints(w: WindowSpec, prints: readonly Trade[]) {
  const seen = new Set<string>()
  let invalid = 0
  const sorted: Trade[] = []
  for (const print of prints) {
    const { time, id, amount, price } = print
    if (time < w.start || time > w.end) continue
    if (
      !id ||
      !Number.isSafeInteger(time) ||
      !Number.isFinite(price) ||
      !Number.isFinite(amount) ||
      price <= 0 ||
      amount <= 0
    ) {
      invalid++
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)
    sorted.push(print)
  }
  sorted.sort((a, b) => a.time - b.time)
  const changes = w.changes ?? []
  let i = 0,
    limit = parseDec(w.limit),
    ambiguous = 0
  const tape = sorted.map((print) => {
    while (i < changes.length && changes[i].time < print.time) limit = dec(changes[i++].limit)
    const next = changes[i]
    // 两种回报在同一毫秒，无法从本机存档判断它们的先后。
    const tied = next?.time === print.time
    if (tied) ambiguous++
    const eligible = tied ? null : !limit || (w.side === 'buy' ? limit.gte(print.price) : limit.lte(print.price))
    return { print, eligible, limit: limit?.toString() ?? null, until: next?.time ?? w.end }
  })
  const trades = tape.filter((item) => item.eligible).map((item) => item.print)
  return { tape, trades, count: trades.length, excluded: tape.length - trades.length - ambiguous, invalid, ambiguous }
}

function averages(w: WindowSpec, { tape, trades, excluded, ambiguous }: ReturnType<typeof observedPrints>) {
  if (ambiguous || !trades.length || w.end < w.start || (w.limit !== null && !parseDec(w.limit)?.gt(0))) return null
  let value = ZERO,
    size = ZERO,
    timed = ZERO,
    duration = 0,
    i = 0
  for (const { print: p, eligible, until } of tape) {
    if (!eligible) continue
    const px = dec(String(p.price))
    size = size.plus(p.amount)
    value = value.plus(px.times(p.amount))
    const span = Math.min(trades[++i]?.time ?? w.end, until) - p.time
    duration += span
    timed = timed.plus(px.times(span))
  }
  return {
    count: trades.length,
    excluded,
    vwap: canon(value.div(size)),
    twap: duration > 0 ? canon(timed.div(duration)) : null,
    from: trades[0].time,
  }
}

export function printsInWindow(w: WindowSpec, prints: readonly Trade[]) {
  return averages(w, observedPrints(w, prints))
}

export function intervalSnapshot(w: WindowSpec, prints: readonly Trade[], coverage: TradeCoverage | null) {
  const observed = observedPrints(w, prints)
  const verified =
    coverage?.rest === 'complete' &&
    Number.isSafeInteger(coverage.from) &&
    coverage.from <= w.start &&
    !coverage.lost &&
    coverage.gaps.length === 0 &&
    !observed.ambiguous &&
    !observed.invalid
  return { ...observed, coverage, verified, bench: verified ? averages(w, observed) : null }
}

/** 先查覆盖，以免读取中途刚补齐的档案误作本次逐笔已完整。覆盖接口不可用也保留实际成交。 */
export async function readInterval(feed: Datafeed, w: WindowSpec, signal: AbortSignal) {
  const { instrument: symbol, start, end } = w
  let coverage: TradeCoverage | null = null
  try {
    coverage = (await feed.getTradeCoverage?.({ symbol, start, end, signal })) ?? null
  } catch (error) {
    if (signal.aborted) throw error
  }
  signal.throwIfAborted()
  const trades = await loadTradeWindow(feed, symbol, start, end, signal)
  return trades && intervalSnapshot(w, trades, coverage)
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
function mid(q: Trade['before']) {
  return q && Number.isFinite(q.ask) && q.ask >= q.bid && q.bid > 0 ? dec(String(q.bid)).plus(q.ask).div(2) : null
}

type FillParts = {
  missing: 'spec' | 'print' | 'arrival' | 'book' | null
  wait?: string | null
  impact?: string | null
  spread?: string | null
}

function partOf(fill: CostFill, print: Trade | undefined): FillParts {
  const { spec, bench } = fill
  if (!spec || !spec.quote || spec.kind === 'inverse' || !parseDec(spec.contractSize)?.gt(0)) return { missing: 'spec' }
  if (!print || print.time !== fill.time || !parseDec(fill.price)?.eq(print.price) || !parseDec(fill.qty)?.gt(0))
    return { missing: 'print' }
  const units = dec(fill.qty)
    .times(spec.contractSize)
    .times(fill.side === 'buy' ? 1 : -1)
  const before = mid(print.before),
    after = mid(print.after)
  const arrival =
    bench?.basis === 'mid' && bench.time <= print.time && parseDec(bench.price)?.gt(0) ? bench.price : null
  return {
    missing: !before || !after ? 'book' : !arrival ? 'arrival' : null,
    wait: before && arrival ? canon(before.minus(arrival).times(units)) : null,
    impact: before && after ? canon(after.minus(before).times(units)) : null,
    spread: after ? canon(dec(fill.price).minus(after).times(units)) : null,
  }
}

// 只汇总三段都匹配的同币成交。其他逐笔保留可核实的独立项，不把缺失值算成零。
export function costBreakdown(fills: readonly CostFill[], prints: readonly Trade[]) {
  const byId = new Map<string, Trade | undefined>()
  for (const print of prints) byId.set(print.id, byId.has(print.id) ? undefined : print)
  const entries = fills.map((fill) => ({
    fill,
    parts: partOf(fill, fill.tradeId ? byId.get(fill.tradeId) : undefined),
  }))
  let wait = ZERO,
    impact = ZERO,
    spread = ZERO,
    matched = 0
  const currencies = new Set<string>()
  for (const { fill, parts } of entries) {
    if (parts.wait == null || parts.impact == null || parts.spread == null || !fill.spec) continue
    matched++
    currencies.add(fill.spec.quote)
    wait = wait.plus(parts.wait)
    impact = impact.plus(parts.impact)
    spread = spread.plus(parts.spread)
  }
  const totals = currencies.size === 1 ? { wait: canon(wait), impact: canon(impact), spread: canon(spread) } : null
  return { entries, matched, totals, currency: totals ? [...currencies][0] : null }
}

export function costParts(fills: readonly CostFill[], prints: readonly Trade[]) {
  const { matched, totals } = costBreakdown(fills, prints)
  return matched === fills.length ? totals : null
}

export function intervalMismatch(w: WindowSpec, fills: readonly CostFill[], filled: string | null) {
  if (
    filled == null ||
    !fills.every((f) => parseDec(f.qty)?.gt(0)) ||
    !fills.reduce((sum, f) => sum.plus(f.qty), ZERO).eq(filled)
  )
    return 'quantity'
  if (!fills.length) return 'empty'
  if (
    fills.some(
      (f) =>
        f.side !== w.side ||
        f.instrument !== w.instrument ||
        f.time == null ||
        f.time < w.start ||
        f.time > w.end ||
        !Number.isSafeInteger(f.time) ||
        !parseDec(f.price)?.gt(0),
    )
  )
    return 'window'
  if (fills.some((f) => !f.spec?.quote || f.spec.kind === 'inverse' || !parseDec(f.spec.contractSize)?.gt(0)))
    return 'spec'
  return null
}
