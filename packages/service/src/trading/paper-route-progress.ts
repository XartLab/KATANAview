// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import type { PaperRouteEvent, PaperRouteProgress, PaperRouteQuote } from '@katanaview/market/wire/trading'

// 以同一母单下的场所回报序号重放。缺序、同号不同内容、已撤单迟来新成交均停止改派，不能按到达顺序相加。
export function replayRoute(parent: string, target: string, received: PaperRouteEvent[]): PaperRouteProgress | null {
  const events = new Map<number, PaperRouteEvent>()
  let latest = 0,
    duplicates = 0,
    reordered = 0
  for (const e of received) {
    const previous = events.get(e.seq)
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(e)) return null
      duplicates++
      continue
    }
    if (e.seq < latest) reordered++
    latest = Math.max(e.seq, latest)
    events.set(e.seq, e)
  }
  const ordered = [...events.values()].sort((a, b) => a.seq - b.seq)
  let working: PaperRouteEvent | undefined
  const submissions = new Set<string>()
  const orders = new Set<string>()
  let filled = ZERO
  if (!parseDec(target)?.gt(0) || !ordered.length || ordered[0]!.attempt !== parent) return null
  for (const [i, e] of ordered.entries()) {
    const qty = parseDec(e.qty)
    if (e.seq !== i + 1 || !qty?.gt(0) || !e.attempt || !e.account) return null
    const left = dec(target).minus(filled)
    if (qty.gt(left)) return null
    if (e.kind === 'submit') {
      if (working || submissions.has(e.attempt) || !qty.eq(left)) return null
      submissions.add(e.attempt)
      working = e
    } else {
      if (e.attempt !== working?.attempt || e.account !== working.account) return null
      if (e.kind === 'fill') {
        if (!e.orders?.length) return null
        for (const id of e.orders) {
          if (!id || orders.has(id)) return null
          orders.add(id)
        }
        filled = filled.plus(qty)
        if (qty.eq(left)) working = undefined
      } else {
        if (!qty.eq(left) || (e.kind === 'reject' && !qty.eq(working.qty))) return null
        working = undefined
      }
    }
  }
  return {
    parent,
    target,
    filled: canon(filled),
    remaining: canon(dec(target).minus(filled)),
    state: working ? 'working' : filled.eq(target) ? 'closed' : 'retry',
    events: ordered,
    duplicates,
    reordered,
  }
}

// 部成演练只适用于单一场所。切割已冻结的报价档位，按步长保留尚待撤销的部分，不能用下一档的价格追溯重算。
export function splitRoute(quote: PaperRouteQuote, step: string, minimum: string) {
  const half = dec(quote.qty).dividedToIntegerBy(dec(step).times(2)).times(step)
  if (!half.gt(0) || quote.conversion || quote.unfilled !== '0' || new Set(quote.legs.map((l) => l.account)).size !== 1)
    return null
  const done: PaperRouteQuote['legs'] = [],
    open: PaperRouteQuote['legs'] = []
  let left = half
  const rate = quote.venues.find((v) => v.account === quote.legs[0]?.account)?.feeRate
  if (rate == null) return null
  for (const leg of quote.legs) {
    const amount = dec(leg.qty)
    const first = left.lt(amount) ? left : amount
    const second = amount.minus(first)
    if ((first.gt(0) && first.lt(minimum)) || (second.gt(0) && second.lt(minimum))) return null
    if (first.gt(0)) done.push({ ...leg, qty: canon(first), fee: canon(first.times(leg.price).times(rate)) })
    if (second.gt(0)) open.push({ ...leg, qty: canon(second), fee: canon(second.times(leg.price).times(rate)) })
    left = left.minus(first)
  }
  function portion(legs: PaperRouteQuote['legs'], id: string): PaperRouteQuote {
    const qty = legs.reduce((sum, l) => sum.plus(l.qty), ZERO)
    const fees = legs.reduce((sum, l) => sum.plus(l.fee), ZERO)
    const gross = legs.reduce((sum, l) => sum.plus(dec(l.qty).times(l.price)), ZERO)
    const total = quote.side === 'buy' ? gross.plus(fees) : gross.minus(fees)
    const { comparison: _comparison, ...base } = quote
    return {
      ...base,
      id,
      legs,
      qty: canon(qty),
      fees: canon(fees),
      total: canon(total),
      average: canon(total.div(qty)),
      venues: quote.venues.map((v) => ({ ...v, routed: v.account === legs[0]?.account ? canon(qty) : '0' })),
    }
  }
  return { settled: portion(done, quote.id), next: portion(open, crypto.randomUUID()) }
}
