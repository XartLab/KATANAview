// SPDX-License-Identifier: AGPL-3.0-only
import type { DistributionBin } from '@katana-ui/react/quant'
import type { CustomSourceSummary } from '../../connections/custom-sources'
import type { DatasetStatus, GapStatus, QueueStatus } from '../../connections/data-status'

// 「数据」面板的纯逻辑（#2377）：一行是什么、缺口怎么按月分档、总览数怎么算。文案由组件按 Lingui 写，这里只给结构。

/** 分布条一根柱一个月；缺口跨的月份超过这个数就按年合并（合计不变，不丢天数）。12 是起步值（一年），待定（#2388）：只是显示取舍，没有实测。 */
export const MONTH_BINS_MAX = 12

/** 缺的交易日分布：按月一根柱（月份多了按年），柱高是缺几个交易日，全是「缺」所以都是跌色。 */
export function gapBins(gaps: readonly GapStatus[]): DistributionBin[] {
  const byMonth = new Map<string, number>()
  for (const gap of gaps) for (const { month, days } of gap.months) byMonth.set(month, (byMonth.get(month) ?? 0) + days)
  const months = [...byMonth].sort(([a], [b]) => a.localeCompare(b))
  const grouped =
    months.length <= MONTH_BINS_MAX
      ? months
      : [
          ...months
            .reduce(
              (years, [month, days]) => years.set(month.slice(0, 4), (years.get(month.slice(0, 4)) ?? 0) + days),
              new Map<string, number>(),
            )
            .entries(),
        ]
  return grouped.map(([key, count]) => ({ key, label: key, count, tone: 'down' as const }))
}

/** 一行：仓库里的数据集、按配置声明的源，或独立的实际限速队列。 */
export type Row =
  | { kind: 'stored'; id: string; status: DatasetStatus }
  | {
      kind: 'declared'
      id: string
      /** 配置里的来源 id 与名字。 */
      source: string
      name: string
      /** 声明的是什么：记录型的 schema（ohlcv-1m……）或表格数据集（cn.indices……）。 */
      schema: string
      how: { type: 'file'; format: string } | { type: 'http'; poll: number | null } | { type: 'table' }
    }
  | { kind: 'queue'; id: string; source: string; queues: QueueStatus[] }

export function queueRows(queues: readonly QueueStatus[]): Row[] {
  const bySource = new Map<string, QueueStatus[]>()
  for (const queue of queues) {
    const sourceQueues = bySource.get(queue.source) ?? []
    sourceQueues.push(queue)
    bySource.set(queue.source, sourceQueues)
  }
  return [...bySource].map(([source, sourceQueues]) => ({
    kind: 'queue',
    id: `queue|${source}`,
    source,
    queues: sourceQueues,
  }))
}

/** 按配置接的源声明了什么：每个记录型 schema 一行、每个表格数据集一行。它们的数据不进本地仓库（决策记录 0044、0045），所以没有覆盖与缺口可说。 */
export function declaredRows(summaries: readonly CustomSourceSummary[]): Row[] {
  return summaries.flatMap((summary) => [
    ...(summary.schemas ?? []).map((schema): Row => ({
      kind: 'declared',
      id: `declared|${summary.id}|${schema.schema}`,
      source: summary.id,
      name: summary.name,
      schema: schema.schema,
      how: schema.file ? { type: 'file', format: schema.file } : { type: 'http', poll: schema.poll },
    })),
    ...summary.datasets.map((dataset): Row => ({
      kind: 'declared',
      id: `declared|${summary.id}|${dataset}`,
      source: summary.id,
      name: summary.name,
      schema: dataset,
      how: { type: 'table' },
    })),
  ])
}

export function storedRows(datasets: readonly DatasetStatus[]): Row[] {
  return datasets.map((status) => ({ kind: 'stored', id: status.id, status }))
}

export type Totals = { datasets: number; gaps: number; gapDays: number; failed: number }

export function totalsOf(datasets: readonly DatasetStatus[]): Totals {
  return {
    datasets: datasets.length,
    gaps: datasets.reduce((sum, item) => sum + item.gapCount, 0),
    gapDays: datasets.reduce((sum, item) => sum + item.gapDays, 0),
    failed: datasets.filter((item) => item.light === 'danger').length,
  }
}

/** 重新取的范围：这个序列所有缺口的最早起点到最晚终点（服务只补与现有缺口相交的部分）；一个缺口就是它自己。 */
export function refetchSpan(gaps: readonly GapStatus[]): { from: number; to: number } | null {
  if (gaps.length === 0) return null
  return { from: Math.min(...gaps.map((gap) => gap.from)), to: Math.max(...gaps.map((gap) => gap.to)) }
}
