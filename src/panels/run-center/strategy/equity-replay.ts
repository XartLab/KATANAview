// SPDX-License-Identifier: AGPL-3.0-only
import {
  ZERO,
  dec,
  parseDec,
  canon,
  pairFills,
  unrealizedPnl,
  type Dec,
  type Trade,
  type AccountSnapshot,
  type Account,
  type InstrumentSpec,
} from '@katanaview/ledger'
import { ownerKey, type Owner } from '../../ledger-tables/attribution'
import { covariance, factorRisk } from './portfolio-optimizer'
import type { PeriodEntry } from './portfolio-performance'

const group = (owner: Owner) => (owner.kind === 'strategy' && owner.name ? ownerKey(owner) : '')
const add = (map: Map<string, Dec>, key: string, amount: Dec) => map.set(key, (map.get(key) ?? ZERO).plus(amount))
type Prices = Map<string, Map<number, string>>
export type ReplaySource = {
  account: Pick<Account, 'id' | 'costMethod' | 'positionMode'>
  currency: string
  capital: string
  closing: boolean
  trades: Trade[]
  specs: ReadonlyMap<string, InstrumentSpec>
  owner: (id: string) => Owner
  entries: PeriodEntry[]
  prices: Prices
  from: number
  to: number
}

// Closing cash already includes the complete booked ledger, including fills after the last closed bar.
export function replayEquity({
  account,
  currency,
  capital,
  closing,
  trades,
  specs,
  owner,
  entries,
  prices,
  from,
  to,
}: ReplaySource) {
  const events = entries.filter((e) => e.currency === currency && e.time <= to).sort((a, b) => a.time - b.time)
  if (events.some((e) => !parseDec(e.amount))) return []
  let wallet = dec(capital)
  if (closing) for (const e of events) wallet = wallet.minus(e.amount!)
  const books = new Map<
    string,
    { symbol: string; leg: 'long' | 'short' | 'net'; rows: Trade[]; spec: InstrumentSpec }
  >()
  for (const trade of trades) {
    if (trade.deletedAt !== null || trade.accountId !== account.id || trade.time > to) continue
    const spec = specs.get(trade.instrument)
    const leg = account.positionMode === 'hedge' ? trade.positionSide : 'net'
    if (!spec || !leg || leg === 'both') return []
    const key = JSON.stringify([trade.instrument, leg])
    if (!books.has(key)) books.set(key, { symbol: trade.instrument, leg, rows: [], spec })
    books.get(key)!.rows.push(trade)
  }
  const times = [...new Set([...prices.values()].flatMap((m) => [...m.keys()]))]
    .filter((t) => t <= to && t >= from)
    .sort((a, b) => a - b)
  if (times.length && times[0] > from && trades.every((r) => r.time > from)) times.unshift(from)
  const booked = new Map<string, Dec>()
  let i = 0,
    external = ZERO
  const points = []
  const cache = new Map<string, { count: number; paired: ReturnType<typeof pairFills> }>()
  for (const time of times) {
    while (i < events.length && events[i].time <= time) {
      const e = events[i++],
        amount = dec(e.amount!)
      wallet = wallet.plus(amount)
      if (e.kind === 'deposit' || e.kind === 'withdraw') external = external.plus(amount)
      else add(booked, group(e.owner), amount)
    }
    const marks = new Map<string, Dec>()
    let floating = ZERO,
      missing = false
    for (const [id, book] of books) {
      const rows = book.rows.filter((x) => x.time <= time)
      if (!rows.length) continue
      if (cache.get(id)?.count !== rows.length)
        cache.set(id, { count: rows.length, paired: pairFills(rows, book.spec, account.costMethod, book.leg) })
      const { paired } = cache.get(id)!
      if (paired.matches.some((m) => m.flags.includes('missingOpen'))) return []
      const mark = prices.get(book.symbol)?.get(time)
      const sources = new Set(rows.map((r) => group(owner(r.id))))
      for (const lot of paired.position.lots) {
        if (!mark) {
          missing = true
          break
        }
        const pnl = unrealizedPnl({ ...paired.position, lots: [lot] }, book.spec, mark)
        if (!pnl || pnl.currency !== currency) return []
        const value = dec(pnl.amount)
        floating = floating.plus(value)

        add(marks, lot.id === 'average' ? (sources.size === 1 ? [...sources][0] : '') : group(owner(lot.id)), value)
      }
    }
    if (missing) continue
    const equity = wallet.plus(floating)
    const snapshot: AccountSnapshot = {
      accountId: account.id,
      id: 'derived-' + time,
      rev: 0,
      deletedAt: null,
      origin: 'ui',
      batchId: 'replay',
      currency,
      time,
      source: 'derived',
      reason: 'timer',
      equity: canon(equity),
      wallet: canon(wallet),
      unrealized: canon(floating),
    }
    const bySource = new Map(booked)
    for (const [key, value] of marks) add(bySource, key, value)
    points.push({ snapshot, bySource, marks, external, adjusted: equity.minus(external) })
  }
  return points
}

export function replayBreakdown(points: ReturnType<typeof replayEquity>, prices: Prices, second?: Prices) {
  const keys = [...new Set(points.flatMap((p) => [...p.bySource.keys()]))]
  const changes = keys.map((k) =>
    points.slice(1).map((p, i) => Number((p.bySource.get(k) ?? ZERO).minus(points[i].bySource.get(k) ?? ZERO))),
  )
  const factor = (basket: Prices) =>
    points.slice(1).map((p, i) => {
      let sum = 0
      for (const m of basket.values()) {
        const a = Number(m.get(points[i].snapshot.time)),
          b = Number(m.get(p.snapshot.time))
        if (!(a > 0 && b > 0)) return NaN
        sum += b / a - 1
      }
      return sum / basket.size
    })

  const proxy = factor(prices)
  const extra = second && factor(second)
  const valid = proxy.length >= 3 && proxy.every(Number.isFinite) && (!extra || extra.every(Number.isFinite))
  const series = [...changes, valid ? proxy : proxy.map(() => 0)]
  if (extra && valid) series.push(extra)
  const weights = series.map((_, i) => Number(i < keys.length))
  const basis = (index: number) => series.map((_, i) => Number(i === index))
  const risk =
    proxy.length >= 2
      ? factorRisk(
          series,
          covariance(series),
          weights,
          basis(keys.length),
          extra && valid ? basis(keys.length + 1) : undefined,
        )
      : null
  const rows = keys.map((key, i) => {
    const delta = (p: (typeof points)[number]) => p.bySource.get(key) ?? ZERO
    const net = delta(points.at(-1)!).minus(delta(points[0]))
    const floating = (points.at(-1)!.marks.get(key) ?? ZERO).minus(points[0].marks.get(key) ?? ZERO)
    return { key, net, floating, booked: net.minus(floating), part: risk?.parts[i] }
  })
  return { rows, risk }
}
