import { dec, parseDec, ZERO, type AccountSummary, type BookLeaf, type Cashflow, type Dec } from '@katanaview/ledger'
import type { UsdRates } from '../../ledger-tables/book-overview'

// 在当前折价下重估累计损益。账户余额含本金，不用它替代已平收益。
export function consolidatedPnl(
  ids: readonly string[],
  summaries: ReadonlyMap<string, Pick<AccountSummary, 'closedPnl' | 'fees'>>,
  leaves: readonly Pick<BookLeaf, 'account' | 'instrument' | 'currency' | 'openPnl' | 'stoppedAt'>[],
  flows: readonly Pick<Cashflow, 'accountId' | 'currency' | 'amount' | 'kind' | 'deletedAt'>[],
  unit: string,
  ratesOf: (currencies: readonly string[]) => UsdRates,
) {
  const active = new Set(ids)
  const create = (id: string, currency: string) => ({
    id,
    currency,
    closed: ZERO,
    fees: ZERO,
    income: ZERO,
    open: ZERO as Dec | null,
  })
  const ledger = new Map<string, ReturnType<typeof create>>()
  function row(id: string, currency: string) {
    const key = JSON.stringify([id, currency])
    const group = ledger.get(key) ?? create(id, currency)
    ledger.set(key, group)
    return group
  }
  let unknown = 0
  for (const id of active) {
    const summary = summaries.get(id)
    if (!summary) {
      unknown++
      continue
    }
    for (const money of summary.closedPnl) {
      const g = row(id, money.currency)
      g.closed = g.closed.plus(money.amount)
    }
    for (const money of summary.fees) {
      const g = row(id, money.currency)
      g.fees = g.fees.plus(money.amount)
    }
  }
  for (const f of flows) {
    if (!active.has(f.accountId) || f.deletedAt !== null || f.kind === 'deposit' || f.kind === 'withdraw') continue
    const g = row(f.accountId, f.currency)
    g.income = g.income.plus(f.amount)
  }
  for (const leaf of leaves) {
    if (!active.has(leaf.account.id)) continue
    const g = row(leaf.account.id, leaf.currency)
    const pnl = parseDec(leaf.openPnl ?? '')
    g.open =
      g.open && pnl && leaf.stoppedAt === null && !leaf.account.stale && !leaf.account.mismatch.has(leaf.instrument)
        ? g.open.plus(pnl)
        : null
  }
  const entries = [...ledger.values()]
  const units = [...new Set(['USD', unit, ...entries.map((r) => r.currency)].filter(Boolean))]
  const rates = ratesOf(units)
  const usd = (ccy: string) => (ccy === 'USD' ? dec('1') : rates.get(ccy)?.usd)
  const base = usd(unit)
  const rows = entries.map((entry) => {
    const { currency, closed, fees, income, open } = entry
    const source = usd(currency)
    const fx = currency && currency === unit ? dec('1') : source?.gt(0) && base?.gt(0) ? source.div(base) : null
    const net = open ? closed.plus(income).plus(open).minus(fees) : null
    const value = net && fx ? net.times(fx) : null
    const convert = (n: Dec | null) => (n && fx ? n.times(fx) : null)
    const path =
      currency === unit ? [unit] : currency === 'USD' || unit === 'USD' ? [currency, unit] : [currency, 'USD', unit]
    const converted = { closed: convert(closed), open: convert(open), fees: convert(fees), income: convert(income) }
    if (value === null) unknown++
    return { ...entry, net, value, fx, converted, path }
  })
  const total = unknown || !rows.length ? null : rows.reduce((s, r) => s.plus(r.value!), ZERO)
  return { rows, total, unknown, units, rates }
}
