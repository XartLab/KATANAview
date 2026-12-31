// SPDX-License-Identifier: AGPL-3.0-only
import {
  accountPerformance,
  canon,
  dec,
  parseDec,
  ZERO,
  type AccountSnapshot,
  type Cashflow,
  type FeeKind,
  type JournalRow,
  type Ledger,
  type Order,
  type Trade,
} from '@katanaview/ledger'
import { correlation, volatility } from '../../../analysis/calc'
import {
  lotOwners,
  ownerKey,
  ownersByOrder,
  readIntentStrategies,
  UNKNOWN_OWNER,
  type Owner,
} from '../../ledger-tables/attribution'
import { byKey } from './market-breakdown'

export type AccountHistory = { snapshots: AccountSnapshot[]; cashflows: Cashflow[] }

// 同一时刻若有多次修订，以当前版本为准，避免时间加权收益重复计入零时长跳变。
export function observedSnapshots(history: AccountHistory, since: number, until: number, account?: string) {
  const ordered = history.snapshots
    .filter(
      (s) =>
        (account === undefined || s.accountId === account) &&
        s.deletedAt === null &&
        s.time >= since &&
        s.time <= until,
    )
    .sort((a, b) => a.time - b.time || a.rev - b.rev)
  return ordered.filter((s, i) => ordered[i + 1]?.time !== s.time)
}

export function readHistory(ledger: Ledger, account: string): AccountHistory {
  return {
    snapshots: ledger.queryAll({ kind: 'accountSnapshots', account }) as AccountSnapshot[],
    cashflows: ledger.queryAll({ kind: 'cashflows', account }) as Cashflow[],
  }
}

export function readAttribution(ledger: Ledger, account: string) {
  const trades = ledger.queryAll({ kind: 'trades', account }) as Trade[]
  const orders = ledger.queryAll({ kind: 'orders', account }) as Order[]
  return {
    ...readHistory(ledger, account),
    trades,
    owner: lotOwners(trades, ownersByOrder(orders, readIntentStrategies(ledger))),
    journal: ledger.journalRows().filter((row) => row.accountId === account),
  }
}

export type AttributionInputs = AccountHistory & {
  trades: Pick<Trade, 'accountId' | 'kind' | 'id' | 'instrument' | 'fees' | 'time' | 'deletedAt'>[]
  journal: Pick<
    JournalRow,
    'accountId' | 'instrument' | 'closeTime' | 'openId' | 'closeId' | 'pnl' | 'pnlCurrency' | 'estimated'
  >[]
  owner: (id: string) => Owner
}
export type PeriodEntry = {
  kind: Cashflow['kind'] | 'close' | 'fee'
  fee?: FeeKind
  openId?: string | null
  id: string
  currency: string
  amount: string | null
  time: number
  instrument: string | null
  owner: Owner
}
const external = (row: PeriodEntry) => row.kind === 'deposit' || row.kind === 'withdraw'
const trading = (row: PeriodEntry) => row.kind === 'close' || row.kind === 'fee'
function sum(rows: PeriodEntry[]) {
  let total = ZERO
  for (const row of rows) {
    const amount = parseDec(row.amount)
    if (!amount) return null
    total = total.plus(amount)
  }
  return canon(total)
}

export function summarizeEntries(unit: string, rows: PeriodEntry[]) {
  const externalFlows = rows.filter(external)
  const other = rows.filter((e) => !external(e) && !trading(e))
  return {
    unit,
    rows,
    external: sum(externalFlows),
    other: sum(other),
    trading: sum(rows.filter(trading)),
    fees: sum(rows.filter((r) => r.kind === 'fee')),
    gross: sum(rows.filter((r) => r.kind === 'close')),
  }
}

// 快照是记账后的权益，所以首点的出入金不能再扣一次。成交费只扣实际发生在窗口内的，不能再扣日志配对分摊的开仓费。
export function periodAttribution(input: AttributionInputs, account: string, since: number, until: number) {
  const snapshots = observedSnapshots(input, since, until, account)
  const first = snapshots[0],
    last = snapshots.at(-1)
  const bounded = !!first && !!last && last.time > first.time
  const from = bounded ? first.time : since
  const to = bounded ? last.time : until
  const inside = (t: number) => (bounded ? t > from : t >= from) && t <= to
  const currency = bounded && snapshots.every((s) => s.currency === first.currency) ? first.currency : null
  const cashflows = input.cashflows.filter((f) => f.accountId === account && f.deletedAt === null && inside(f.time))
  const entries: PeriodEntry[] = []
  for (const flow of cashflows) {
    const { kind, id, time, instrument, amount, currency } = flow
    entries.push({ kind, id, time, instrument, amount, currency, owner: UNKNOWN_OWNER })
  }
  let estimates = 0
  for (const row of input.journal) {
    if (row.accountId !== account || !inside(row.closeTime)) continue
    if (row.estimated) {
      estimates++
      continue
    }
    const opened = row.openId ? input.owner(row.openId) : UNKNOWN_OWNER
    const closed = input.owner(row.closeId)
    // 共享账户的不同策略互相平仓时，不能把这笔盈亏全算给其中一方。
    const owner = ownerKey(opened) === ownerKey(closed) ? opened : UNKNOWN_OWNER
    entries.push({
      kind: 'close',
      id: row.closeId,
      openId: row.openId,
      time: row.closeTime,
      instrument: row.instrument,
      currency: row.pnlCurrency,
      amount: row.pnl,
      owner,
    })
  }
  for (const trade of input.trades) {
    if (trade.accountId !== account || trade.deletedAt !== null || trade.kind !== 'fill' || !inside(trade.time))
      continue
    for (const fee of trade.fees) {
      entries.push({
        kind: 'fee',
        fee: fee.kind,
        id: trade.id,
        time: trade.time,
        instrument: trade.instrument,
        currency: fee.currency,
        amount: parseDec(fee.amount) ? canon(dec(fee.amount).negated()) : null,
        owner: input.owner(trade.id),
      })
    }
  }
  const groups = byKey(entries, (e) => e.currency)
  if (currency && !groups.some(([key]) => key === currency)) groups.push([currency, []])
  const sections = groups.map(([unit, rows]) => summarizeEntries(unit, rows))
  const performance = accountPerformance({ snapshots, cashflows, from, to })
  const comparable = sections.find((s) => s.unit === currency)
  const change =
    currency && parseDec(first.equity) && parseDec(last!.equity) ? dec(last!.equity).minus(first.equity) : null
  const floating =
    currency && parseDec(first.unrealized) && parseDec(last!.unrealized)
      ? dec(last!.unrealized!).minus(first.unrealized!)
      : null
  const foreign = !!currency && entries.some((e) => e.currency !== currency && !parseDec(e.amount)?.isZero())
  const pnl =
    change && comparable?.external != null && !performance.reasons.includes('flowCurrency')
      ? change.minus(comparable.external)
      : null
  // 只给有明确策略编号的已入账记录认领贡献。其他现金收支与持有期间的估值变化不摊给策略。
  const strategyEntries = comparable?.rows.filter(
    (entry) => !external(entry) && entry.owner.kind === 'strategy' && entry.owner.name,
  )
  const assigned = strategyEntries ? parseDec(sum(strategyEntries)) : null
  const booked =
    comparable?.trading != null && comparable.other != null && !foreign && !estimates
      ? dec(comparable.trading).plus(comparable.other)
      : null
  const unassigned = booked && assigned ? booked.minus(assigned) : null
  const reconstructed = booked && floating ? booked.plus(floating) : null
  const residual = pnl && reconstructed ? pnl.minus(reconstructed) : null
  const opening = currency ? first : null
  const closing = currency ? last! : null
  const startWallet = parseDec(opening?.wallet)
  const endWallet = parseDec(closing?.wallet)
  const walletChange = startWallet && endWallet ? endWallet.minus(startWallet) : null
  // 钱包端只对已记账现金，权益端单独核对估值。缺快照时不能用权益倒推钱包再把差额写成零。
  const walletGap =
    walletChange &&
    comparable?.external != null &&
    comparable.trading !== null &&
    comparable.other !== null &&
    !foreign &&
    !estimates
      ? walletChange.minus(comparable.external).minus(comparable.trading).minus(comparable.other)
      : null
  const markGap = change && walletChange && floating ? change.minus(walletChange).minus(floating) : null
  return {
    from,
    to,
    bounded,
    currency,
    performance,
    change,
    floating,
    pnl,
    residual,
    assigned,
    unassigned,
    reconstructed,
    foreign,
    estimates,
    sections,
    opening,
    closing,
    walletChange,
    walletGap,
    markGap,
  }
}

// 同一组明细切换维度。外部出入金只计入权益变动，不能算作贡献。
export function contributionGroups(rows: PeriodEntry[], dimension: string) {
  return byKey(
    rows.filter((e) => !external(e)),
    (e) =>
      dimension === 'instrument'
        ? (e.instrument ?? '')
        : dimension === 'item'
          ? e.fee
            ? 'fee:' + e.fee
            : e.kind
          : ownerKey(e.owner),
  ).map(([key, items]) => ({ key, items, net: sum(items) }))
}

const DAY = 86400000

// 两账户取同一 UTC 日内最后一笔快照，必须两端时刻都一致且相隔一天。缺日不插值，不把权重差当收益。
function dailyReturns(history: AccountHistory, from: number, to: number, currency: string) {
  const snapshots = observedSnapshots(history, from, to)
  const ends = new Map(snapshots.map((s, i) => [Math.floor(s.time / DAY), i]))
  const changes = new Map<number, number>()
  for (const [day, right] of ends) {
    const left = ends.get(day - 1)
    if (left == null) continue
    const a = snapshots[left],
      b = snapshots[right]
    if (b.time - a.time !== DAY || a.currency !== currency || b.currency !== currency || !parseDec(a.equity)?.gt(0))
      continue
    const performance = accountPerformance({
      snapshots: snapshots.slice(left, right + 1),
      cashflows: history.cashflows,
    })
    if (performance.twr != null && Number.isFinite(Number(performance.twr)))
      changes.set(b.time, Number(performance.twr))
  }
  return changes
}

export function pairedPerformance(
  account: AccountHistory,
  reference: AccountHistory,
  from: number,
  to: number,
  currency: string,
) {
  const main = dailyReturns(account, from, to, currency)
  const other = dailyReturns(reference, from, to, currency)
  const pairs = [...main].flatMap(([time, value]) => {
    const benchmark = other.get(time)
    return benchmark == null ? [] : [{ time, value, benchmark, active: value - benchmark }]
  })
  const n = pairs.length
  const x = pairs.reduce((s, p) => s + p.benchmark, 0) / Math.max(1, n)
  const y = pairs.reduce((s, p) => s + p.value, 0) / Math.max(1, n)
  const xx = pairs.reduce((s, p) => s + (p.benchmark - x) ** 2, 0)
  const xy = pairs.reduce((s, p) => s + (p.benchmark - x) * (p.value - y), 0)
  const beta = n >= 2 && xx > 0 && pairs.some((p) => p.benchmark !== pairs[0].benchmark) ? xy / xx : null
  const alpha = beta === null ? null : y - beta * x
  const residual =
    beta === null || alpha === null ? null : volatility(pairs.map((p) => p.value - alpha - beta * p.benchmark))
  return {
    pairs,
    beta,
    alpha,
    residual,
    trackingError: volatility(pairs.map((p) => p.active)),
    correlation: correlation(
      pairs.map((p) => p.value),
      pairs.map((p) => p.benchmark),
    ),
    unmatched: new Set([...main.keys(), ...other.keys()]).size - pairs.length,
  }
}
