// SPDX-License-Identifier: AGPL-3.0-only
import {
  pnlCurrency,
  type InstrumentSpec,
  periodRange,
  resultOf,
  ZERO,
  dec,
  type Clock,
  type JournalRow,
  type Dec,
  type Trade,
  type Ledger,
  type Order,
  type BookLeaf,
  type PositionRow,
} from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { ownerKey, ownerText, ownersByOrder, readIntentStrategies, UNKNOWN_OWNER } from './attribution'
import type { Owner } from './attribution'
import type { Account, Cashflow } from '@katanaview/ledger'
import { readAccounts } from './ledger-view'
import { t } from '@lingui/core/macro'
import type { NewsRow } from '../kit/news/news-data'

const money = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
})
const unsigned = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const todayAmount = (value: number, signed = true) => (signed ? money : unsigned).format(value)

export function todayWindow(now: number, clock: Clock) {
  const { from, to } = periodRange({ period: 'today', from: '', to: '' }, now, clock)
  const { year, month, day } = clock.parts(now)
  return {
    start: from!,
    yesterday: clock.midnight(year, month, day - 1),
    includes: (time: number) => time >= from! && time < to! && time <= now,
  }
}
export type Dimension = 'strategy' | 'instrument' | 'venue'
export function readToday(ledger: Ledger) {
  const accounts = readAccounts(ledger).filter((a) => a.archivedAt === null)
  const ids = new Set(accounts.map((a) => a.id))
  const orders = ledger.queryAll({ kind: 'orders' }) as Order[]
  const intentStrategy = readIntentStrategies(ledger)
  const owners = ownersByOrder(orders, intentStrategy)
  const trades = (ledger.queryAll({ kind: 'trades' }) as Trade[])
    .filter((r) => ids.has(r.accountId) && r.kind === 'fill')
    .sort((a, b) => a.time - b.time || a.seq - b.seq)
  const byId = new Map(trades.map((r) => [r.id, r]))
  const owner = (id: string) => owners.get(byId.get(id)?.orderId ?? '') ?? UNKNOWN_OWNER
  const funding = (ledger.queryAll({ kind: 'cashflows' }) as Cashflow[]).filter(
    (f) => ids.has(f.accountId) && f.kind === 'funding',
  )
  return {
    accounts,
    trades,
    owner,
    owners,
    orders: orders.filter((r) => ids.has(r.accountId)),
    intentStrategy,
    rows: ledger.journalRows(),
    funding,
  }
}
export type TodayData = {
  accounts: Account[]
  owners: ReadonlyMap<string, Owner>
  orders: readonly Order[]
  intentStrategy: ReadonlyMap<string, string | null>
  funding: Cashflow[]
  trades: Trade[]
  owner: (id: string) => Owner
  rows: readonly JournalRow[]
}
export type TodayWindow = { start: number; yesterday: number; includes: (time: number) => boolean }
export function atTime<T extends { time: number }>(items: readonly T[], time: number) {
  let lo = 0,
    hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].time <= time) lo = mid + 1
    else hi = mid
  }
  return items[lo - 1] as T | undefined
}
export function scopeKey(dim: Dimension, instrument: string, strategy: string) {
  if (dim === 'strategy') return strategy
  return dim === 'instrument' ? instrument : (parseSymbolRef(instrument).venue?.id ?? t`未知交易所`)
}
const groupId = (source: Account['source'], estimated: boolean, currency: string) =>
  JSON.stringify([source, estimated, currency])
type Series = {
  id: string
  source: JournalRow['accountSource']
  estimated: boolean
  currency: string
  net: Dec | null
  points: { time: number; value: number; id: string; change: number }[]
  closes: Set<string>
}
export function todaySeries(rows: readonly JournalRow[], keyOf: (row: JournalRow) => string) {
  const groups = new Map<string, Series & { totals: Map<string, Dec | null> }>()
  for (const row of [...rows].sort((a, b) => a.closeTime - b.closeTime)) {
    const id = groupId(row.accountSource, row.estimated, row.pnlCurrency)
    let group = groups.get(id)
    if (!group) {
      group = {
        id,
        source: row.accountSource,
        estimated: row.estimated,
        currency: row.pnlCurrency,
        net: ZERO,
        points: [],
        closes: new Set(),
        totals: new Map(),
      }
      groups.set(id, group)
    }
    const net = row.fees.some((f) => f.currency !== row.pnlCurrency && !dec(f.amount).isZero())
      ? null
      : (resultOf(row)?.net ?? null)
    const key = keyOf(row)
    const prev = group.totals.has(key) ? group.totals.get(key) : ZERO
    group.totals.set(key, prev && net ? prev.plus(net) : null)
    group.net = group.net && net ? group.net.plus(net) : null
    group.closes.add(row.closeId)
    if (group.net && net) {
      const last = group.points.at(-1)
      if (last?.id === row.closeId) {
        last.value = group.net.toNumber()
        last.change += net.toNumber()
      } else
        group.points.push({ time: row.closeTime, value: group.net.toNumber(), id: row.closeId, change: net.toNumber() })
    }
  }
  return [...groups.values()].map(({ totals, ...group }) => ({
    ...group,
    bars: [...totals]
      .flatMap(([key, v]) => (v === null ? [] : [{ key, value: v.toNumber() }]))
      .sort((a, b) => b.value - a.value),
  }))
}
export function priceReaction(ticks: readonly Pick<Trade, 'time' | 'price'>[], time: number) {
  const before = atTime(ticks, time),
    after = ticks.find((r) => r.time > time)
  return before && after && Number(before.price) > 0 ? (Number(after.price) / Number(before.price) - 1) * 100 : null
}
function summaries(
  data: TodayData,
  series: readonly Series[],
  specs: ReadonlyMap<string, InstrumentSpec>,
  held: readonly BookLeaf[],
  ambiguous: readonly BookLeaf[],
  fills: readonly Trade[],
  funding: readonly Cashflow[],
) {
  type Summary = Series & {
    fills: Trade[]
    held: BookLeaf[]
    ambiguous: boolean
    fees: Dec | null
    funding: Dec | null
  }
  const groups = new Map<string, Summary>()
  const add = (s: Series): Summary => {
    const group: Summary = { ...s, fills: [], held: [], ambiguous: false, fees: null, funding: null }
    groups.set(s.id, group)
    return group
  }
  const closes = new Map<string, Summary>()
  for (const s of series) {
    const group = add(s)
    for (const id of s.closes) closes.set(id, group)
  }
  const accounts = new Map(data.accounts.map((a) => [a.id, a]))
  const get = (accountId: string, currency: string) => {
    const account = accounts.get(accountId)
    if (!account) return
    const source = account.source
    const estimated = account.replay?.fidelity === 'bar'
    const id = groupId(source, estimated, currency)
    return groups.get(id) ?? add({ id, source, estimated, currency, net: null, points: [], closes: new Set() })
  }
  for (const leaf of held) get(leaf.account.id, leaf.currency)?.held.push(leaf)
  for (const leaf of ambiguous) {
    const group = get(leaf.account.id, leaf.currency)
    if (group) group.ambiguous = true
  }
  for (const fill of fills) {
    const spec = specs.get(fill.instrument)
    const group = closes.get(fill.id) ?? get(fill.accountId, spec ? pnlCurrency(spec) : t`未知币种`)
    group?.fills.push(fill)
    // 手续费可能用第三种币支付，不能沿用成交的盈亏币种。
    for (const fee of fill.fees ?? []) {
      const paid = get(fill.accountId, fee.currency)
      if (paid) paid.fees = (paid.fees ?? ZERO).plus(fee.amount)
    }
  }
  for (const flow of funding) {
    const group = get(flow.accountId, flow.currency)
    if (group) group.funding = (group.funding ?? ZERO).plus(flow.amount)
  }
  return [...groups.values()]
}
export function todayView(
  data: TodayData,
  window: TodayWindow,
  positions: readonly PositionRow[],
  leaves: readonly BookLeaf[],
  specs: ReadonlyMap<string, InstrumentSpec>,
  news: readonly NewsRow[],
  dim: Dimension,
  selected: string,
) {
  const labels = new Map<string, string>()
  const key = (instrument: string, id: string, owner = data.owner(id)) => {
    const k = scopeKey(dim, instrument, ownerKey(owner))
    labels.set(k, dim === 'strategy' ? (owner.kind === 'unknown' ? t`未归属` : ownerText(owner)) : k || t`未知交易所`)
    return k
  }
  const rowKey = (r: JournalRow) => key(r.instrument, r.closeId)
  const rows = data.rows.filter((r) => window.includes(r.closeTime))
  const groups = todaySeries(rows, rowKey)
  const series = selected
    ? todaySeries(
        rows.filter((r) => rowKey(r) === selected),
        rowKey,
      )
    : groups
  const fills = data.trades.filter(
    (r) => window.includes(r.time) && (!selected || key(r.instrument, r.id) === selected),
  )
  const ambiguous: BookLeaf[] = []
  // 仓位归谁只看剩下的批次是谁开的：最近一张策略委托可能还没成交，不能拿来当归属
  const ownerOf = (l: BookLeaf): Owner | null => {
    const lots = positions.find(
      (p) => p.accountId === l.account.id && p.instrument === l.instrument && p.leg === l.leg && p.mode === l.mode,
    )?.lots
    const owners = new Map(lots?.map((lot) => [ownerKey(data.owner(lot.id)), data.owner(lot.id)]))
    const [only] = owners.values()
    return owners.size === 1 && only!.kind !== 'unknown' ? only! : null
  }
  const held = leaves.flatMap((l) => {
    if (!l.held) return []
    const owner = ownerOf(l)
    if (selected && dim !== 'strategy' && scopeKey(dim, l.instrument, '') !== selected) return []
    if (selected && dim === 'strategy') {
      if (!owner) ambiguous.push(l)
      if (!owner || key(l.instrument, l.id, owner) !== selected) return []
    }
    return [{ ...l, strategy: owner ? ownerText(owner) : t`未归属` }]
  })
  const funding = data.funding.filter(
    (f) =>
      window.includes(f.time) &&
      (!selected ||
        (dim === 'instrument' ? f.instrument === selected : dim === 'venue' && f.instrument?.endsWith(`.${selected}`))),
  )
  const symbols = new Set([...held, ...fills].map((r) => r.instrument))
  const relevant = (r: NewsRow) => r.symbols.some((s) => symbols.has(s))
  const yesterday = todaySeries(
    data.rows.filter(
      (r) => r.closeTime >= window.yesterday && r.closeTime < window.start && (!selected || rowKey(r) === selected),
    ),
    rowKey,
  )
  const stories = news
    .filter((r) => window.includes(r.time) && (!selected || relevant(r)))
    .sort((a, b) => Number(relevant(b)) - Number(relevant(a)) || b.time - a.time)
  return {
    groups,
    series: summaries(data, series, specs, held, ambiguous, fills, funding),
    yesterday,
    labels,
    held,
    ambiguous: ambiguous.length > 0,
    fills,
    stories,
    symbols,
    start: window.start,
    dim,
    selected,
  }
}
