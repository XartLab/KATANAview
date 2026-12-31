// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import { BASIS_ORDER, costReport, statsOf, type CostSection, type CostFill } from './execution-cost'
import {
  priceFromBook,
  type ExecutionBook,
  type ExecutionSample,
  type LimitObservation,
  type intervalSnapshot,
} from './interval-cost'

type Snapshot = ReturnType<typeof intervalSnapshot>
export type Benchmarks = {
  bench: Snapshot['bench']
  // 仅保留已核实窗口内、符合分段限价的自有成交；null 表示该编号已查过但未命中。
  matches?: ReadonlyMap<string, Trade | null>
  volume?: Snapshot['volume']
  book?: ExecutionBook | null
  constraint?: LimitObservation
  after?: ReadonlyMap<number, AfterPrice | null>
  missing?: 'failed' | 'offline' | 'duration' | 'unsupported' | 'coverage' | 'emptyMarket' | 'limitOnly' | 'tooMany'
}

export function againstInterval(fills: CostFill[], basis: 'vwap' | 'twap', price: string, time: number) {
  return costReport(fills.map((f): CostFill => ({ ...f, bench: { price, basis, time, dataTime: null } })))
}

function sameFills(items: { sample: ExecutionSample; section: CostSection; value?: Benchmarks }[]) {
  // 同一母单的所有成交都能用同一原始基准核价，才把整单放到对照里。
  const byBasis = new Map<CostSection['basis'], { count: number; original: typeof ZERO; interval: typeof ZERO }>()
  let excluded = 0
  for (const { sample, section, value } of items) {
    const report = costReport(priceFromBook(sample.fills, value?.book))
    const [base] = report.sections
    if (
      report.usable !== sample.fills.length ||
      report.sections.length !== 1 ||
      base.currency !== section.currency ||
      !section.stats.feesComplete
    ) {
      excluded += sample.fills.length
      continue
    }
    const item = byBasis.get(base.basis) ?? { count: 0, original: ZERO, interval: ZERO }
    item.count += sample.fills.length
    item.original = item.original.plus(base.stats.cost)
    item.interval = item.interval.plus(section.stats.cost)
    byBasis.set(base.basis, item)
  }
  return {
    excluded,
    pairs: Array.from(byBasis, ([basis, { count, original, interval }]) => ({
      basis,
      count,
      original: canon(original),
      interval: canon(interval),
      delta: canon(interval.minus(original)),
    })).sort((a, b) => BASIS_ORDER.indexOf(a.basis) - BASIS_ORDER.indexOf(b.basis)),
  }
}

// 按单取自己的区间价，再按基准名义额加权。不能先平均各单的基点，也不能让缺基准的子单消失。
export function compareBenchmarks(
  entries: { sample: ExecutionSample; value?: Benchmarks }[],
  mode: 'recorded' | 'vwap' | 'twap',
  field: keyof AfterPrice = 'tradePrice',
  byLimit = false,
) {
  type Issue = ExecutionSample['issue'] | Benchmarks['missing'] | 'pending' | 'noDuration' | 'inconsistent'
  type Item = { sample: ExecutionSample; section: CostSection; value?: Benchmarks; after: After }
  const buckets = new Map<
    string,
    { currency: string; basis: CostSection['basis']; constraint?: LimitObservation['kind']; items: Item[] }
  >()
  const missing: { sample: ExecutionSample; issue: NonNullable<Issue> }[] = []
  for (const { sample, value } of entries) {
    if (sample.issue) {
      missing.push({ sample, issue: sample.issue })
      continue
    }
    const { fills } = sample
    const bench = value?.bench
    let report
    if (mode === 'recorded') report = costReport(priceFromBook(fills, value?.book))
    else {
      const price = bench?.[mode]
      if (!bench || !price) {
        missing.push({ sample, issue: !value ? 'pending' : (value.missing ?? 'noDuration') })
        continue
      }
      report = againstInterval(fills, mode, price, bench.from)
    }
    if (!fills.length || report.usable !== fills.length || report.sections.length !== 1) {
      missing.push({ sample, issue: !value ? 'pending' : 'inconsistent' })
      continue
    }
    const section = report.sections[0]
    const { currency, basis } = section
    const constraint = byLimit
      ? sample.window?.limit === null
        ? 'market'
        : (value?.constraint?.kind ?? 'unknown')
      : undefined
    const key = JSON.stringify([currency, basis, constraint])
    const group = buckets.get(key) ?? { currency, basis, constraint, items: [] as Item[] }
    group.items.push({ sample, section, value, after: afterFills([{ sample, value }], field) })
    buckets.set(key, group)
  }
  const groups = Array.from(buckets.values(), ({ items, ...group }) => ({
    ...group,
    items: items.sort((a, b) => dec(b.section.stats.slippage).comparedTo(a.section.stats.slippage) ?? 0),
    stats: statsOf(items.flatMap((item) => item.section.rows)),
    after: afterFills(items, field),
    matched: mode === 'recorded' ? null : sameFills(items),
  }))
  return { groups, missing }
}

// 只缩短显示，不改变金额、累计量或参与率的原始精度。
export function sizeText(value: string | null | undefined) {
  if (!value || value.length <= 11) return value || '—'
  return parseDec(value)?.precision(8).toFixed() ?? value
}

// 前后盘口与后续逐笔是不同的观察口径，不拼成同一个均值。行情来源、交易时段、毫秒精度由 fillMarkout 核实。
export type AfterPrice = { tradePrice: string | null; mid: string | null }
export type After = { covered: number; count: number; bp: string | null }

export function afterFills(items: { sample: ExecutionSample; value?: Benchmarks }[], field: keyof AfterPrice): After {
  let amount = ZERO,
    change = ZERO,
    count = 0,
    covered = 0
  for (const { sample, value } of items)
    for (const f of sample.fills) {
      count++
      const price = f.time === null ? null : parseDec(value?.after?.get(f.time)?.[field])
      const size = parseDec(f.spec?.contractSize)
      if (
        !price?.gt(0) ||
        !size?.gt(0) ||
        f.spec?.kind === 'inverse' ||
        !parseDec(f.qty)?.gt(0) ||
        !parseDec(f.price)?.gt(0)
      )
        continue
      const qty = dec(f.qty).times(size)
      change = change.plus(
        price
          .minus(f.price)
          .times(qty)
          .times(f.side === 'buy' ? 1 : -1),
      )
      amount = amount.plus(qty.times(f.price))
      covered++
    }
  return { count, covered, bp: amount.isZero() ? null : canon(change.times(10_000).div(amount)) }
}
