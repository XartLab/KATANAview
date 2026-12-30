// SPDX-License-Identifier: AGPL-3.0-only
import { dec, parseDec } from '@katanaview/ledger'
import { costReport, statsOf, type CostSection, type CostFill } from './execution-cost'
import { priceFromBook, type ExecutionBook, type ExecutionSample, type intervalSnapshot } from './interval-cost'

type Snapshot = ReturnType<typeof intervalSnapshot>
export type Benchmarks = {
  bench: Snapshot['bench']
  book?: ExecutionBook | null
  missing?: 'failed' | 'offline' | 'duration' | 'unsupported' | 'coverage' | 'emptyMarket' | 'limitOnly' | 'tooMany'
}

export function againstInterval(fills: CostFill[], basis: 'vwap' | 'twap', price: string, time: number) {
  return costReport(fills.map((f): CostFill => ({ ...f, bench: { price, basis, time, dataTime: null } })))
}

// 按单取自己的区间价，再按基准名义额加权。不能先平均各单的基点，也不能让缺基准的子单消失。
export function compareBenchmarks(
  entries: { sample: ExecutionSample; value?: Benchmarks }[],
  mode: 'recorded' | 'vwap' | 'twap',
) {
  type Issue = ExecutionSample['issue'] | Benchmarks['missing'] | 'pending' | 'noDuration' | 'inconsistent'
  type Item = { sample: ExecutionSample; section: CostSection }
  const buckets = new Map<string, { currency: string; basis: CostSection['basis']; items: Item[] }>()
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
    const key = JSON.stringify([currency, basis])
    const group = buckets.get(key) ?? { currency, basis, items: [] as Item[] }
    group.items.push({ sample, section })
    buckets.set(key, group)
  }
  const groups = Array.from(buckets.values(), ({ items, ...group }) => ({
    ...group,
    items: items.sort((a, b) => dec(b.section.stats.slippage).comparedTo(a.section.stats.slippage) ?? 0),
    stats: statsOf(items.flatMap((item) => item.section.rows)),
  }))
  return { groups, missing }
}

// 只缩短显示，不改变金额、累计量或参与率的原始精度。
export function sizeText(value: string | null | undefined) {
  if (!value || value.length <= 11) return value || '—'
  return parseDec(value)?.precision(8).toFixed() ?? value
}
