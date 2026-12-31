// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, Trade, TradeCoverage } from '@katanaview/chart'
import { canon, dec, parseDec, ZERO, type Dec } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { isTradingDay, localClock } from '@katanaview/market/rules'
import { loadTradeWindow } from '../../kit/trade-window'
import { costReport, type CostFill } from './execution-cost'
import { done, type ExecutionRow } from './execution-monitor'
import { orderKey } from './selection'

export const formatExecutionValue = (price: string | null) =>
  price
    ? dec(price)
        .toPrecision(10)
        .replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1')
    : '—'

type LimitChange = { time: number; limit: string }
export type WindowSpec = {
  instrument: string
  start: number
  end: number
  side: 'buy' | 'sell'
  limit: string | null
  changes?: LimitChange[]
  follow?: true
}

// 台账 orderSteps 按回报时刻记下旧值与新值。只接受能从最终限价完整倒推的记录。
function limitsOf(order: ExecutionRow['order'], start: number, end: number) {
  let limit = order.orderType === 'LIMIT' ? order.price : null
  const events = order.amendments ?? []
  const versions = order.executionPlan?.versions
  // 版本中的限价是已生效的整单约束。拒绝错序、跳过的修订和与当前委托不符的末版。
  if (!events.length && versions?.some((v) => v.limit != null)) {
    const first = versions[0]
    if (!limit || !first.limit || first.effectiveAt > start) return null
    const changes: LimitChange[] = []
    let prior = first
    for (const revision of versions) {
      if (
        !revision.limit ||
        !parseDec(revision.limit)?.gt(0) ||
        !Number.isSafeInteger(revision.effectiveAt) ||
        revision.effectiveAt > end
      )
        return null
      if (revision !== first) {
        if (revision.version !== prior.version + 1 || revision.effectiveAt <= Math.max(start, prior.effectiveAt))
          return null
        if (!dec(revision.limit).eq(prior.limit!)) changes.push({ time: revision.effectiveAt, limit: revision.limit })
      }
      prior = revision
    }
    if (!dec(prior.limit!).eq(limit) || (order.planVersion != null && prior.version !== order.planVersion)) return null
    return changes.length ? { limit: first.limit, changes } : { limit }
  }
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
  const clock = o.executionPlan?.asOf ?? asOf
  const end = done(o)
    ? (o.endTime ?? o.tsLast)
    : clock == null
      ? (root.last ?? o.submittedAt)
      : Math.max(root.last ?? 0, clock)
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
    ...(!done(o) && !done(selection.order) ? { follow: true as const } : {}),
    ...limits,
  }
}

function sameBook(a: Trade['after'], b: Trade['after']) {
  return a?.bid === b?.bid && a?.ask === b?.ask && a?.bidSize === b?.bidSize && a?.askSize === b?.askSize
}

function isEligible(side: WindowSpec['side'], limit: Dec | null, price: number | string) {
  return !limit || (side === 'buy' ? limit.gte(price) : limit.lte(price))
}

function eligibleAt(w: Pick<WindowSpec, 'side' | 'limit' | 'changes'>, time: number, price: string) {
  let limit = w.limit
  for (const change of w.changes ?? []) {
    if (change.time === time) return null
    if (change.time > time) break
    limit = change.limit
  }
  return isEligible(w.side, parseDec(limit), price)
}

/** 逐笔是否满足母单限价，与档案是否完整是两件事。 */
function observedPrints(w: WindowSpec, prints: readonly Trade[]) {
  const seen = new Map<string, Trade>()
  const conflicts = new Set<string>()
  let invalid = 0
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
    const prior = seen.get(id)
    if (prior) {
      if (
        prior.time !== time ||
        prior.price !== price ||
        prior.amount !== amount ||
        prior.side !== print.side ||
        !sameBook(prior.before, print.before) ||
        !sameBook(prior.after, print.after)
      )
        conflicts.add(id)
      continue
    }
    seen.set(id, print)
  }
  // 相同页边界可重复；同号不同值不能随便保留第一笔作为真实成交。
  invalid += conflicts.size
  const sorted = [...seen.values()].filter((p) => !conflicts.has(p.id))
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
    const eligible = tied ? null : isEligible(w.side, limit, print.price)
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
  const total = observed.tape.reduce((n, { print }) => n.plus(String(print.amount)), ZERO)
  const eligible = observed.trades.reduce((n, print) => n.plus(String(print.amount)), ZERO)
  return {
    ...observed,
    window: w,
    coverage,
    verified,
    bench: verified ? averages(w, observed) : null,
    volume: { total: canon(total), eligible: canon(eligible) },
  }
}

/** 对照上次回报后实际生效的母单及子单限价。不据此推断排队位置或本单应当成交的数量。 */
export function tradesSinceReport(
  snapshot: ReturnType<typeof intervalSnapshot>,
  row: ExecutionRow,
  rows: readonly ExecutionRow[] = [row],
) {
  const { window: w, tape, verified } = snapshot
  const after = row.last
  if (
    !w.follow ||
    !verified ||
    after === null ||
    after < w.start ||
    after >= w.end ||
    done(row.order) ||
    row.order.instrumentId !== w.instrument ||
    !parseDec(row.remaining)?.gt(0) ||
    row.problem === 'cancel'
  )
    return null
  const extra: Pick<WindowSpec, 'side' | 'limit' | 'changes'>[] = []
  if (row.order.parentClientId || row.order.parentLedgerId) {
    const parents = new Map(rows.flatMap((parent) => parent.children.map((child) => [child, parent] as const)))
    const seen = new Set<ExecutionRow>()
    let child = row
    while (child.order.parentClientId || child.order.parentLedgerId) {
      const parent = parents.get(child.order)
      const order = child.order
      const start = order.submittedAt
      if (
        !parent ||
        seen.has(child) ||
        done(parent.order) ||
        parent.problem === 'cancel' ||
        parent.problem === 'conflict' ||
        start == null ||
        !Number.isSafeInteger(start) ||
        start < w.start ||
        start > after
      )
        return null
      if (order.orderType !== 'MARKET' && !(order.orderType === 'LIMIT' && parseDec(order.price)?.gt(0))) return null
      const terms = limitsOf(order, start, w.end)
      if (!terms) return null
      extra.push({ ...terms, side: w.side })
      seen.add(child)
      child = parent
    }
  }
  let total = 0,
    eligible = 0
  for (const item of tape) {
    if (item.print.time <= after) continue
    total++
    if (!item.eligible) continue
    const matches = extra.map((term) => eligibleAt(term, item.print.time, String(item.print.price)))
    if (matches.includes(null)) return null
    if (!matches.includes(false)) eligible++
  }
  return { total, eligible }
}

/** 先查覆盖，以免读取中途刚补齐的档案误作本次逐笔已完整。覆盖接口不可用也保留实际成交。 */
export async function readIntervalPage(feed: Datafeed, w: WindowSpec, signal: AbortSignal) {
  const { instrument: symbol, start, end } = w
  let coverage: TradeCoverage | null = null
  try {
    coverage = (await feed.getTradeCoverage?.({ symbol, start, end, signal })) ?? null
  } catch (error) {
    if (signal.aborted) throw error
  }
  signal.throwIfAborted()
  const trades = await loadTradeWindow(feed, symbol, start, end, signal)
  return trades && { trades, coverage }
}

export async function readInterval(feed: Datafeed, w: WindowSpec, signal: AbortSignal) {
  const page = await readIntervalPage(feed, w, signal)
  return page && intervalSnapshot(w, page.trades, page.coverage)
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

export type FillParts = {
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
  const before = quoteMid(print.before),
    after = quoteMid(print.after)
  const arrival =
    (bench?.basis === 'mid' || bench?.basis === 'order_book') &&
    bench.time <= print.time &&
    parseDec(bench.price)?.gt(0)
      ? bench.price
      : null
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

/** 统一用计价币金额、单边交易成本口径。到达滑点 = 等待 + 后续中价变化 + 实现价差。
 * 观察时刻必须有同源中价，原成交须已核实编号和两侧盘口；其他币种的费用不代换。 */
export function realizedSpread(fill: CostFill, parts: FillParts, point: Markout) {
  const { spec, fees } = fill
  if (
    point.issue !== null ||
    point.mid === null ||
    fill.time == null ||
    point.at <= fill.time ||
    !spec ||
    spec.kind === 'inverse' ||
    parts.impact == null ||
    parts.spread == null
  )
    return null
  const units = dec(fill.qty)
    .times(spec.contractSize)
    .times(fill.side === 'buy' ? 1 : -1)
  const realized = dec(fill.price).minus(point.mid).times(units)
  const drift = dec(parts.impact).plus(parts.spread).minus(realized)
  const comparable = fees && fees.every((item) => item.currency === spec.quote || parseDec(item.amount)?.isZero())
  const net = comparable ? fees.reduce((total, item) => total.plus(item.amount), realized) : null
  return { currency: spec.quote, realized: canon(realized), drift: canon(drift), net: net ? canon(net) : null }
}

/** 同一观察时点口径，整单覆盖才报总额。净额用成交名义金额加权，不平均逐笔基点。 */
export function spreadTotals(entries: readonly { fill: CostFill; parts: FillParts; point: Markout | null }[]) {
  let covered = 0,
    feeCovered = 0,
    gross = ZERO,
    drift = ZERO,
    net = ZERO,
    notional = ZERO
  const currencies = new Set<string>()
  for (const { fill, parts, point } of entries) {
    const spread = point && realizedSpread(fill, parts, point)
    if (!spread || !fill.spec) continue
    currencies.add(spread.currency)
    covered++
    gross = gross.plus(spread.realized)
    drift = drift.plus(spread.drift)
    notional = notional.plus(dec(fill.qty).times(fill.spec.contractSize).times(fill.price))
    if (spread.net !== null) {
      feeCovered++
      net = net.plus(spread.net)
    }
  }
  const complete = currencies.size === 1 && covered === entries.length && notional.gt(0)
  const feeComplete = complete && feeCovered === covered
  return {
    covered,
    feeCovered,
    total: entries.length,
    currency: complete ? [...currencies][0] : null,
    realized: complete ? canon(gross) : null,
    drift: complete ? canon(drift) : null,
    net: feeComplete ? canon(net) : null,
    netBp: feeComplete ? canon(net.times(10000).div(notional)) : null,
  }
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
  const spec = fills[0].spec
  if (
    !spec?.quote ||
    spec.kind === 'inverse' ||
    !parseDec(spec.contractSize)?.gt(0) ||
    fills.some(
      ({ spec: s }) =>
        !s || s.kind !== spec.kind || s.quote !== spec.quote || !parseDec(s.contractSize)?.eq(spec.contractSize),
    )
  )
    return 'spec'
  return null
}

type Snapshot = ReturnType<typeof intervalSnapshot>

type ParticipationIssue =
  | 'coverage'
  | 'quantity'
  | 'empty'
  | 'window'
  | 'spec'
  | 'identity'
  | 'limit'
  | 'ambiguous'
  | 'noMarket'
  | 'noEligible'
  | 'exceeds'

type Participation = {
  issue: ParticipationIssue | null
  own: string | null
  totalPct: string | null
  eligiblePct: string | null
}

// 同一母单可跨多张子单成交，不能用子单的多报补另一张的漏报。只核对所选分支的叶订单。
function verifyOwners(
  rows: readonly ExecutionRow[],
  selected: ExecutionRow,
  fills: readonly CostFill[],
  w: WindowSpec,
) {
  const keys = leafKeys(rows, selected)
  const leaves = new Map(rows.filter((row) => keys.has(row.key)).map((row) => [row.key, row]))
  const seen = new Set<string>()
  const tradeIds = new Set<string>()
  const amounts = new Map<string, Dec>()
  const childTerms = new Map<string, NonNullable<ReturnType<typeof limitsOf>>>()
  for (const fill of fills) {
    const leaf = leaves.get(fill.order)
    if (
      !leaf ||
      leaf.children.length ||
      !fill.key ||
      seen.has(fill.key) ||
      (fill.tradeId && tradeIds.has(fill.tradeId)) ||
      (fill.ledgerOrderId && leaf.order.ledgerId && fill.ledgerOrderId !== leaf.order.ledgerId)
    )
      return 'identity'
    const { submittedAt, endTime } = leaf.order
    if ((submittedAt != null && fill.time! < submittedAt) || (endTime != null && fill.time! > endTime)) return 'window'
    // 分母遵循母单限价，但自身回报还必须满足实际执行的子单条款。
    const o = leaf.order
    if (o.parentClientId || o.parentLedgerId) {
      if (
        o.instrumentId !== w.instrument ||
        o.orderSide !== (w.side === 'buy' ? 'BUY' : 'SELL') ||
        submittedAt == null ||
        !Number.isSafeInteger(submittedAt)
      )
        return 'window'
      let terms = childTerms.get(leaf.key)
      if (!terms) {
        if (o.orderType !== 'MARKET' && !(o.orderType === 'LIMIT' && parseDec(o.price)?.gt(0))) return 'limit'
        const limits = limitsOf(o, submittedAt, endTime ?? w.end)
        if (!limits) return 'ambiguous'
        terms = limits
        childTerms.set(leaf.key, terms)
      }
      const within = eligibleAt({ side: w.side, ...terms }, fill.time!, fill.price)
      if (within === null) return 'ambiguous'
      if (!within) return 'limit'
    }
    seen.add(fill.key)
    if (fill.tradeId) tradeIds.add(fill.tradeId)
    amounts.set(leaf.key, (amounts.get(leaf.key) ?? ZERO).plus(fill.qty))
  }
  for (const key of keys) {
    const quantity = leaves.get(key)?.filled
    if (quantity == null || !(amounts.get(key) ?? ZERO).eq(quantity)) return 'quantity'
  }
  return null
}

export function orderMismatch(
  w: WindowSpec,
  rows: readonly ExecutionRow[],
  selected: ExecutionRow,
  fills: readonly CostFill[],
) {
  const issue = intervalMismatch(w, fills, selected.filled) ?? verifyOwners(rows, selected, fills, w)
  if (issue) return issue
  for (const fill of fills) {
    const eligible = eligibleAt(w, fill.time!, fill.price)
    if (eligible === null) return 'ambiguous'
    if (!eligible) return 'limit'
  }
  return null
}

// 供已核对数量、方向及规格的单笔委托使用。不能把可取价的部分成交冒充整单成本。
export function orderCost(fills: readonly CostFill[]) {
  const { usable, sections } = costReport(fills)
  if (usable !== fills.length || sections.length !== 1) return null
  const { basis, currency, stats, rows } = sections[0]
  const qty = rows.reduce((n, { fill }) => n.plus(fill.qty), ZERO)
  const weighted = (get: (f: CostFill) => string) =>
    canon(rows.reduce((sum, { fill }) => sum.plus(dec(fill.qty).times(get(fill))), ZERO).div(qty))
  return { basis, currency, stats, average: weighted((f) => f.price), benchmark: weighted((f) => f.bench!.price) }
}

export type ExecutionSample = {
  row: ExecutionRow
  window: WindowSpec | null
  fills: CostFill[]
  issue: ReturnType<typeof orderMismatch> | 'incomplete' | 'running' | 'invalid'
}

// 每组只读同一实例的原始成交；筛选只改变可见行，不能把一张母单的部分子单当成全单。
export function executionList(rows: ExecutionRow[], shown: ExecutionRow[], fills: CostFill[]) {
  const visible = new Set(shown)
  const byOrder = new Map(rows.map((r) => [r.order, r]))
  const byKey = new Map<string, CostFill[]>()
  for (const fill of fills) {
    const list = byKey.get(fill.order)
    if (list) list.push(fill)
    else byKey.set(fill.order, [fill])
  }
  const nested = new Set(rows.flatMap((r) => r.children))
  const visited = new Set<ExecutionRow>()
  const groups: {
    priority: number
    items: { row: ExecutionRow; depth: number; cost: ReturnType<typeof orderCost>; sample: ExecutionSample | null }[]
  }[] = []
  const rank = (r: ExecutionRow) => (r.problem ? (done(r.order) ? 2 : 0) : done(r.order) ? 3 : 1)
  // 冲突环没有根，最后仍须列出每条原始回报。
  for (const root of [...rows.filter((r) => !nested.has(r.order)), ...rows]) {
    if (visited.has(root)) continue
    const nodes: { row: ExecutionRow; depth: number }[] = []
    const todo = [{ row: root, depth: 0 }]
    while (todo.length) {
      const item = todo.pop()!
      if (visited.has(item.row)) continue
      visited.add(item.row)
      nodes.push(item)
      for (const child of [...item.row.children].reverse()) {
        const row = byOrder.get(child)
        if (row) todo.push({ row, depth: item.depth + 1 })
      }
    }
    const active = nodes.filter((x) => visible.has(x.row))
    if (!active.length) continue
    const family = nodes.map((x) => x.row)
    const w = orderWindow(family, root)
    // 每个母单只有一个汇总样本。筛选只命中子单时，保留该子单明细，不能把它算成独立策略单。
    const items = active.map(({ row, depth }, index) => {
      const scope = row.children.length ? family : [row]
      const trades = row.children.length
        ? [...leafKeys(family, row)].flatMap((k) => byKey.get(k) ?? [])
        : (byKey.get(row.key) ?? [])
      const issue = w ? orderMismatch(w, scope, row, trades) : 'invalid'
      const cost = !issue ? orderCost(trades) : null
      const sample: ExecutionSample | null = index
        ? null
        : {
            row,
            window: w,
            fills: trades,
            issue: row !== root ? 'incomplete' : family.some((r) => !done(r.order)) ? 'running' : issue,
          }
      return { row, depth: Math.max(0, depth - active[0].depth), cost, sample }
    })
    groups.push({ priority: Math.min(...items.map(({ row }) => rank(row))), items })
  }
  return groups.sort((a, b) => a.priority - b.priority).flatMap((g) => g.items)
}

/**
 * Talos 的执行期参与率以全市场成交量为分母，另列仅满足母单限价的口径。
 * 本地只读同场所同品种。行情 Trade.amount 已按标的数量归一，台账 fill.qty 可能是合约张数。
 * 镜像引擎在 costFillsOf 中已折成基础数量、contractSize 为 1，不能重复乘目录乘数。
 */
export function volumeParticipation(
  snapshot: Snapshot,
  fills: readonly CostFill[],
  rows: readonly ExecutionRow[],
  selected: ExecutionRow,
  rawQuantity = false,
): Participation {
  const unavailable = (issue: ParticipationIssue, own: string | null = null): Participation => ({
    issue,
    own,
    totalPct: null,
    eligiblePct: null,
  })
  const w = snapshot.window
  if (snapshot.ambiguous) return unavailable('ambiguous')
  if (!snapshot.verified) return unavailable('coverage')
  const mismatch = orderMismatch(w, rows, selected, fills)
  if (mismatch) return unavailable(mismatch)
  const spec = fills[0].spec!
  // 期货逐笔未声明张数还是标的量，不能直接除以市场基础量。
  if (rawQuantity || spec.kind === 'future') return unavailable('spec')
  const own = dec(selected.filled!).times(spec.contractSize)
  const total = dec(snapshot.volume.total)
  const eligible = dec(snapshot.volume.eligible)
  if (!total.gt(0)) return unavailable('noMarket', canon(own))
  if (!eligible.gt(0)) return unavailable('noEligible', canon(own))
  if (own.gt(eligible) || own.gt(total)) return unavailable('exceeds', canon(own))
  return {
    issue: null,
    own: canon(own),
    totalPct: canon(own.times(100).div(total)),
    eligiblePct: canon(own.times(100).div(eligible)),
  }
}

function sessionIssue(instrument: string, time: number, target: number) {
  const { venue } = parseSymbolRef(instrument)
  if (!venue || !Number.isFinite(new Date(target).getTime())) return 'session'
  const start = localClock(time, venue.timeZone)
  const end = localClock(target, venue.timeZone)
  if (start.date !== end.date) return 'day'
  const rules = venue.rules
  if (!rules) return venue.classes.includes('crypto') && venue.timeZone === 'UTC' ? null : 'session'
  if (!isTradingDay(start.date, rules.calendar)) return 'closed'
  const continuous = rules.sessions.some(
    (span) => span.phase === 'continuous' && span.from <= start.clock && end.clock < span.to,
  )
  return continuous ? null : 'closed'
}

// 只补越过委托结束时刻的观察。查下一笔最多追加一分钟，不能用更晚的成交冒充指定毫秒的行情。
export function markoutWindow(
  snapshot: Snapshot,
  fills: readonly CostFill[],
  horizon: number | null,
  asOf: number | undefined,
): WindowSpec | null {
  if (!snapshot.verified) return null
  const { window: w, tape } = snapshot
  const last = tape.at(-1)?.print.time ?? w.start
  let start = Infinity,
    end = w.end
  for (const { time } of fills) {
    if (time == null || time < w.start || time > w.end || (horizon == null && time < last)) continue
    const until = horizon == null ? Math.min(w.end + 60_000, asOf ?? w.end) : time + horizon
    if (!Number.isSafeInteger(until) || until <= w.end || (asOf != null && until > asOf)) continue
    start = Math.min(start, time)
    end = Math.max(end, until)
  }
  return end === w.end ? null : { instrument: w.instrument, side: w.side, limit: null, start, end }
}

export type MarkoutBook = {
  instrument: string
  time: number
  quote: NonNullable<Trade['after']>
}

/** 只读同一行情源、同一品种、目标毫秒的最优一档。不可把独立模拟行情拼到持久存档上。 */
export async function readMarkoutBook(
  feed: Datafeed,
  instrument: string,
  time: number,
  signal: AbortSignal,
): Promise<MarkoutBook | null> {
  return readExecutionBook(feed, instrument, time, signal, 1)
}
export async function readExecutionBook(
  feed: Datafeed,
  instrument: string,
  time: number,
  signal: AbortSignal,
  depth = 5,
) {
  if (!feed.getDepthHistory) return null
  const books = await feed.getDepthHistory({
    symbol: instrument,
    start: time,
    end: time,
    step: 1,
    depth,
    signal,
  })
  signal.throwIfAborted()
  if (books.length !== 1 || books[0].time !== time) return null
  const { bids, asks } = books[0]
  const valid = (levels: typeof bids, side: 1 | -1) =>
    levels.length > 0 &&
    levels.length <= depth &&
    levels.every(
      ({ price, amount }, i) =>
        Number.isFinite(price) &&
        price > 0 &&
        Number.isFinite(amount) &&
        amount > 0 &&
        (i === 0 || side * (price - levels[i - 1].price) > 0),
    )
  if (!valid(bids, -1) || !valid(asks, 1)) return null
  const quote = { bid: bids[0].price, bidSize: bids[0].amount, ask: asks[0].price, askSize: asks[0].amount }
  const midPrice = quoteMid(quote)
  return midPrice ? { instrument, time, quote, bids, asks, mid: canon(midPrice) } : null
}

export type ExecutionBook = NonNullable<Awaited<ReturnType<typeof readExecutionBook>>>

export type LimitObservation =
  | {
      kind: 'blocked'
      time: number
      moment: 'start' | 'before' | 'after'
      side: WindowSpec['side']
      price: string
      limit: string
    }
  | { kind: 'sampled' | 'unknown' | 'market' }

// 只认同源对手报价。成交价超出限价不等于当时买一或卖一不可成交；离散快照也不能证明全程可成交。
export function observeLimit(
  snapshot: ReturnType<typeof intervalSnapshot>,
  book: ExecutionBook | null,
): LimitObservation {
  const { window: w, tape, verified } = snapshot
  if (w.limit === null) return { kind: 'market' }
  if (!verified || w.start >= w.end) return { kind: 'unknown' }
  let observed = false
  const check = (
    quote: Trade['before'],
    time: number,
    limit: string | null,
    moment: 'start' | 'before' | 'after',
  ): LimitObservation | null => {
    if (!quote || !limit || !quoteMid(quote)) return null
    const cap = parseDec(limit)
    if (!cap?.gt(0)) return null
    observed = true
    const price = String(w.side === 'buy' ? quote.ask : quote.bid)
    return isEligible(w.side, cap, price) ? null : { kind: 'blocked', time, side: w.side, moment, price, limit }
  }
  if (book?.instrument === w.instrument && book.time === w.start) {
    const atStart = check(book.quote, w.start, w.limit, 'start')
    if (atStart) return atStart
  }
  // 端点外的报价不属于母单执行期。改价同毫秒的逐笔已在快照核对时排除。
  for (const { print, limit } of tape) {
    const blocked =
      (print.time > w.start && check(print.before, print.time, limit, 'before')) ||
      (print.time < w.end && check(print.after, print.time, limit, 'after'))
    if (blocked) return blocked
  }
  return { kind: observed ? 'sampled' : 'unknown' }
}

// 只比较已成数量的成交价和提交当时对手方挂单，不推算缺档、排队、费率和可保证成交量。
export function compareDepth(
  book: ExecutionBook,
  w: WindowSpec,
  rows: readonly ExecutionRow[],
  selected: ExecutionRow,
  fills: readonly CostFill[],
  rawQuantity = false,
) {
  const { order } = selected
  const issue = orderMismatch(w, rows, selected, fills)
  if (issue) return { issue } as const
  const spec = fills[0].spec!
  if (rawQuantity || spec.kind === 'future') return { issue: 'spec' } as const
  if (
    book.instrument !== w.instrument ||
    book.instrument !== order.instrumentId ||
    book.time !== order.submittedAt ||
    book.time < w.start ||
    book.time > w.end ||
    fills.some((f) => f.time! <= book.time)
  )
    return { issue: 'time' } as const
  const terms = limitsOf(order, book.time, order.endTime ?? w.end)
  if (!terms) return { issue: 'ambiguous' } as const
  const limit = parseDec(terms.limit)
  const buy = w.side === 'buy'
  const qty = dec(selected.filled!).times(spec.contractSize)
  let remaining = qty,
    amount = ZERO,
    count = 0,
    limited = false
  for (const { price, amount: size } of buy ? book.asks : book.bids) {
    const eligible = eligibleAt(w, book.time, String(price))
    if (eligible === null) return { issue: 'ambiguous' } as const
    if (!eligible || !isEligible(w.side, limit, price)) {
      limited = true
      break
    }
    const offered = dec(String(size))
    const take = offered.lt(remaining) ? offered : remaining
    amount = amount.plus(take.times(String(price)))
    remaining = remaining.minus(take)
    count++
    if (remaining.isZero()) break
  }
  const actual = fills.reduce((total, f) => total.plus(dec(f.qty).times(f.price)), ZERO).times(spec.contractSize)
  return {
    issue: null,
    currency: spec.quote,
    quantity: canon(qty),
    covered: canon(qty.minus(remaining)),
    count,
    limited,
    buy,
    average: canon(actual.div(qty)),
    price: remaining.isZero() ? canon(amount.div(qty)) : null,
    difference: remaining.isZero() ? canon(buy ? actual.minus(amount) : amount.minus(actual)) : null,
  }
}

// 下单时的历史盘口是独立比较口径。不可替换原始到达价，也不与同毫秒成交猜先后。
export function priceFromBook(fills: CostFill[], book: ExecutionBook | null | undefined) {
  if (
    !book ||
    !fills.length ||
    fills.some((f) => f.bench || f.instrument !== book.instrument || f.time == null || f.time <= book.time)
  )
    return fills
  const bench: CostFill['bench'] = { basis: 'order_book', price: book.mid, time: book.time, dataTime: book.time }
  return fills.map((f) => ({ ...f, bench }))
}

function quoteMid(q: Trade['after']) {
  return q && Number.isFinite(q.bidSize) && Number.isFinite(q.askSize) && q.bidSize > 0 && q.askSize > 0 ? mid(q) : null
}

type MarkoutIssue = 'fill' | 'coverage' | 'pending' | 'short' | 'book' | 'day' | 'closed' | 'session' | 'ambiguous'
type Markout =
  | { issue: MarkoutIssue }
  | {
      issue: null
      at: number
      elapsed: number
      printId: string | null
      tradePrice: string | null
      tradeBp: string | null
      mid: string | null
      bp: string | null
      depth: boolean
    }

// 市场逐笔按时间升序。只取严格晚于自己成交的下一毫秒，或手动指定的确切时刻。
// 同毫秒多笔无法核实撮合顺序时不猜最后一笔，也不把未来逐笔回填到目标时刻。
export function fillMarkout(
  fill: CostFill,
  snapshot: Snapshot,
  horizon: number | null,
  now?: number,
  book?: MarkoutBook | null,
): Markout {
  const { window: w, tape } = snapshot
  const time = fill.time
  const price = parseDec(fill.price)
  if (
    time == null ||
    !Number.isSafeInteger(time) ||
    time < w.start ||
    !Number.isFinite(new Date(time).getTime()) ||
    fill.instrument !== w.instrument ||
    fill.side !== w.side ||
    !price?.gt(0) ||
    !parseDec(fill.qty)?.gt(0)
  ) {
    return { issue: 'fill' }
  }
  if (horizon !== null && (!Number.isSafeInteger(horizon) || horizon <= 0 || !Number.isSafeInteger(time + horizon))) {
    return { issue: 'short' }
  }
  const requested = horizon === null ? null : time + horizon
  if (requested !== null && now != null && requested > now) return { issue: 'pending' }
  if (time > w.end) return { issue: 'short' }
  const from = requested ?? time + 1
  let lo = 0,
    hi = tape.length
  while (lo < hi) {
    const index = (lo + hi) >>> 1
    if (tape[index].print.time < from) lo = index + 1
    else hi = index
  }
  const candidate = tape[lo]?.print
  const target = requested ?? candidate?.time
  if (target === undefined) return { issue: snapshot.verified ? 'short' : 'coverage' }
  if (now != null && target > now) return { issue: 'pending' }
  const session = sessionIssue(w.instrument, time, target)
  if (session) return { issue: session }
  if (target > w.end) return { issue: 'short' }
  if (!snapshot.verified) return { issue: 'coverage' }
  const print = candidate?.time === target ? candidate : undefined
  if (print && tape[lo + 1]?.print.time === target) return { issue: 'ambiguous' }
  const after = quoteMid(print?.after)
  const exact = book?.instrument === w.instrument && book.time === target ? quoteMid(book.quote) : null
  if (!print && !exact) return { issue: 'book' }
  const reference = after ?? exact
  const movement = (market: Dec) => {
    const move = fill.side === 'buy' ? market.minus(price) : price.minus(market)
    return canon(move.times(10_000).div(price))
  }
  return {
    issue: null,
    at: target,
    elapsed: target - time,
    printId: print?.id ?? null,
    tradePrice: print ? String(print.price) : null,
    tradeBp: print ? movement(dec(String(print.price))) : null,
    mid: reference ? canon(reference) : null,
    bp: reference ? movement(reference) : null,
    depth: !after && !!exact,
  }
}
