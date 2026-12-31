// SPDX-License-Identifier: AGPL-3.0-only
import { dec, parseDec, ZERO, type Trade } from '@katanaview/ledger'
import { ownerKey, type Owner } from '../../ledger-tables/attribution'
import { byKey } from './market-breakdown'
import { bookedPeriods, type performancePeriods } from './portfolio-history'
import {
  summarizeEntries,
  type AttributionInputs,
  type periodAttribution,
  type PeriodEntry,
} from './portfolio-performance'

type Day = {
  name: string
  from: number
  to: number
  entries: PeriodEntry[]
  currency: string | null
  start: string | null
  end: string | null
  twr: string | null
  pnl: ReturnType<typeof parseDec>
  estimates: number
}

export function statementDays(
  periods: ReturnType<typeof performancePeriods>,
  input: AttributionInputs,
  account: string,
  since: number,
  until: number,
  label: (t: number) => string,
): Day[] {
  if (periods.length) return periods.map((p) => ({ ...p, entries: p.sections.flatMap((s) => s.rows) }))
  // 无成对快照时只取有入账的日期，不能把中间缺失的自然日假定成零收益。
  return byKey(bookedPeriods(input, account, since, until, label), (p) => p.name).map(([name, day]) => ({
    name,
    from: day[0].from,
    to: day[0].to,
    entries: day.flatMap((p) => p.rows),
    currency: null,
    start: null,
    end: null,
    twr: null,
    pnl: null,
    estimates: input.journal.filter((r) => r.accountId === account && r.estimated && label(r.closeTime) === name)
      .length,
  }))
}

export function statementSources(days: Day[], unit: string) {
  const sources = new Map<string, Owner>()
  for (const day of days)
    for (const entry of day.entries) {
      if (entry.currency !== unit || entry.kind === 'deposit' || entry.kind === 'withdraw') continue
      sources.set(ownerKey(entry.owner), entry.owner)
    }
  return [...sources]
}

// 窗口覆盖连续的观测期，跨节假日按实际首末时间展示。只对同一计价币的真实权益链计算账户收益率。
export function rollingStatements(days: Day[], unit: string, source: string, requested: number) {
  const span = Math.max(1, Math.trunc(requested))
  const daily = days.map((day) => {
    const entries = day.entries.filter((e) => e.currency === unit)
    const rows = entries.filter(
      (e) => e.kind !== 'deposit' && e.kind !== 'withdraw' && (!source || ownerKey(e.owner) === source),
    )
    const section = summarizeEntries(unit, rows)
    const net = section.trading !== null && section.other !== null ? dec(section.trading).plus(section.other) : null
    return {
      day,
      net,
      rows,
      reported: entries.length > 0,
      external: summarizeEntries(unit, entries).external,
      fees: section.fees,
    }
  })
  return daily.slice(span - 1).map(({ day: last }, i) => {
    const window = daily.slice(i, i + span)
    const first = window[0].day
    const same = window.every((p) => p.day.currency === unit)
    const valid =
      window.every((p) => p.net !== null && p.day.estimates === 0) && (same || window.some((p) => p.reported))
    const recorded = valid ? window.reduce((v, p) => v.plus(p.net!), ZERO) : null
    const opening = same ? parseDec(first.start) : null
    const closing = same ? parseDec(last.end) : null
    const amount =
      same && window.every((p) => p.day.pnl !== null) ? window.reduce((v, p) => v.plus(p.day.pnl!), ZERO) : null
    const twr =
      same && window.every((p) => p.day.twr !== null)
        ? window.reduce((v, p) => v.times(dec(p.day.twr!).plus(1)), dec('1')).minus(1)
        : null
    const external =
      window.every((p) => p.external !== null) && window.some((p) => p.reported || p.day.currency === unit)
        ? window.reduce((v, p) => v.plus(p.external!), ZERO)
        : null
    const fees =
      window.every((p) => p.fees !== null) && (same || window.some((p) => p.reported))
        ? window.reduce((v, p) => v.plus(p.fees!), ZERO)
        : null
    return {
      from: first.from,
      to: last.to,
      name: last.name,
      opening,
      closing,
      amount,
      twr,
      external,
      fees,
      recorded,
      contribution: recorded && opening?.gt(0) ? recorded.div(opening) : null,
      entries: window.reduce((n, p) => n + p.rows.length, 0),
    }
  })
}

type Result = ReturnType<typeof periodAttribution>

// 平仓穿透时同时列示开仓证据，不把区间前的成交及手续费重复加到账内。无费用的成交也保留。
export function statementTrades<T extends Pick<Trade, 'id' | 'time' | 'seq' | 'accountId' | 'deletedAt'>>(
  input: { trades: readonly T[]; owner: (id: string) => Owner },
  account: string,
  result: Result,
  scope?: { unit?: string; source?: string },
) {
  const current = input.trades.filter((t) => t.accountId === account && t.deletedAt === null)
  const related = result.sections
    .filter((s) => !scope?.unit || s.unit === scope.unit)
    .flatMap((s) => s.rows.filter((e) => !scope?.source || ownerKey(e.owner) === scope.source))
  const opening = new Set(related.flatMap((e) => (e.openId ? [e.openId] : [])))
  const matched = new Set(related.flatMap((e) => (e.kind === 'close' || e.kind === 'fee' ? [e.id] : [])))
  return current
    .flatMap((trade) => {
      const inside = (result.bounded ? trade.time > result.from : trade.time >= result.from) && trade.time <= result.to
      if (!opening.has(trade.id) && (!inside || ((scope?.unit || scope?.source) && !matched.has(trade.id)))) return []
      return [{ trade, inside, owner: input.owner(trade.id) }]
    })
    .sort((a, b) => a.trade.time - b.trade.time || a.trade.seq - b.trade.seq)
}
