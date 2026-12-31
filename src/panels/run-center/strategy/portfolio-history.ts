// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO, type Dec } from '@katanaview/ledger'
import { byKey } from './market-breakdown'
import { correlation } from '../../../analysis/calc'
import {
  summarizeEntries,
  contributionGroups,
  observedSnapshots,
  periodAttribution,
  type AttributionInputs,
} from './portfolio-performance'

// 每个分段用上段的末点作本段期初。没有快照的日期不补点，横跨断档的行显示真实起止时刻。
export function performancePeriods(
  input: AttributionInputs,
  account: string,
  since: number,
  until: number,
  label: (time: number) => string,
) {
  const snapshots = observedSnapshots(input, since, until, account)
  const ends = new Map(snapshots.map((s, i) => [label(s.time), i]))
  const periods: { name: string; from: number; to: number; start: string; end: string; data: AttributionInputs }[] = []
  let left = 0
  for (const [name, right] of ends) {
    if (left === right) continue
    const first = snapshots[left],
      last = snapshots[right]
    periods.push({
      name,
      from: first.time,
      to: last.time,
      start: first.equity,
      end: last.equity,
      data: { snapshots: snapshots.slice(left, right + 1), cashflows: [], journal: [], trades: [], owner: input.owner },
    })
    left = right
  }
  // 已有全量台账，按 (from,to] 分桶，避免为每个自然日重扫全部成交。
  const bucket = (time: number) => {
    let lo = 0,
      hi = periods.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (periods[mid].to < time) lo = mid + 1
      else hi = mid
    }
    const row = periods[lo]
    return row && time > row.from ? row.data : undefined
  }
  for (const f of input.cashflows) bucket(f.time)?.cashflows.push(f)
  for (const t of input.trades) bucket(t.time)?.trades.push(t)
  for (const r of input.journal) bucket(r.closeTime)?.journal.push(r)
  return periods.map(({ name, start, end, from, to, data }) => {
    const result = periodAttribution(data, account, from, to)
    const section = result.sections.find((s) => s.unit === result.currency)
    const groups = contributionGroups(section?.rows ?? [], 'strategy')
    const booked =
      section?.trading != null && section.other !== null ? canon(dec(section.trading).plus(section.other)) : null
    const complete = !!section && result.estimates === 0 && !result.foreign && booked !== null
    const strategies = new Map(
      groups.flatMap((g) =>
        g.items[0].owner.kind === 'strategy' && g.items[0].owner.name ? [[g.items[0].owner.name, g.net] as const] : [],
      ),
    )
    return {
      name,
      from,
      to,
      start,
      end,
      currency: result.currency,
      external: section?.external ?? null,
      booked,
      floating: result.floating,
      residual: result.residual,
      pnl: result.pnl,
      twr: result.performance.twr,
      sections: result.sections,
      estimates: result.estimates,
      complete,
      strategies,
    }
  })
}

type Period = ReturnType<typeof performancePeriods>[number]
export const strategyNames = (periods: Period[]) =>
  [...new Set(periods.flatMap((p) => [...p.strategies.keys()]))].sort()

// 本金只可由操作者指定做场景分析。无本金时以累计已记账损益展示，不分摊账户浮盈、资金费或未归属损益。
export function strategyHistory(periods: Period[], name: string, capital: number) {
  const base = capital > 0 && Number.isFinite(capital) ? dec(String(capital)) : ZERO
  let total: Dec | null = base,
    peak = base
  return periods.map((p) => {
    const net = p.complete ? parseDec(p.strategies.get(name) ?? '0') : null
    const rate = net && total?.gt(0) && base.gt(0) ? net.div(total) : null
    total = net && total ? total.plus(net) : null
    if (total?.gt(peak)) peak = total
    return { time: p.to, net, rate, total, drawdown: total?.minus(peak) ?? null }
  })
}

// 同账户同币种的每日已记账贡献率，分母统一为当日账户期初权益。没有本策略入账的完整日贡献为 0。
export function strategyCorrelations(periods: Period[], window: number) {
  const names = strategyNames(periods)
  const sample = periods.filter((p) => p.complete && p.to - p.from === 86400000 && parseDec(p.start)?.gt(0))
  const series = names.map((name) =>
    sample.map((p) =>
      dec(p.strategies.get(name) ?? '0')
        .div(p.start)
        .toNumber(),
    ),
  )
  const size = Math.max(2, Math.trunc(window))
  const pairs = names.flatMap((a, i) =>
    names.slice(i + 1).map((b, k) => {
      const x = series[i],
        y = series[i + k + 1]
      const curves = sample.slice(size - 1).map((day, j) => ({
        from: sample[j].from,
        time: day.to,
        value: correlation(x.slice(j, j + size), y.slice(j, j + size)),
      }))
      return { a, b, overall: correlation(x, y), curves, last: curves.at(-1)?.value ?? null }
    }),
  )
  return { count: sample.length, pairs }
}

// 无成对权益快照时只分解实际入账。跨币种逐行列示，区间联动按真实记账时间，不能推算权益、收益率或填补空日。
export function bookedPeriods(
  input: AttributionInputs,
  account: string,
  since: number,
  until: number,
  label: (time: number) => string,
) {
  const result = periodAttribution(input, account, since, until)
  const entries = result.sections.flatMap((s) => s.rows).sort((a, b) => a.time - b.time)
  return byKey(entries, (e) => label(e.time)).flatMap(([name, day]) =>
    byKey(day, (e) => e.currency).map(([currency, rows]) => {
      const section = summarizeEntries(currency, rows)
      const byStrategy = contributionGroups(rows, 'strategy')
      return {
        name,
        currency,
        rows,
        from: day[0].time,
        to: day[day.length - 1].time,
        external: section.external,
        gross: section.gross,
        fees: section.fees,
        other: section.other,
        booked:
          section.trading !== null && section.other !== null ? canon(dec(section.trading).plus(section.other)) : null,
        byStrategy: byStrategy.flatMap((g) =>
          g.items[0].owner.kind === 'strategy' && g.items[0].owner.name ? [g.items[0].owner.name] : [],
        ),
      }
    }),
  )
}
