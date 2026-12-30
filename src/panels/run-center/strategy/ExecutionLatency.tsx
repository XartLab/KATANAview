// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { ChartScatter } from 'lucide-react'
import { LatencyDistribution } from '@katana-ui/react/blocks'
import { Beeswarm } from '@katana-ui/react/quant'
import { IconButton } from '../../../ui/IconButton'
import { Segmented } from '../../../ui/Segmented'
import { useHeightOf } from '../../kit/use-height-of'
import type { CostFill } from './execution-cost'
import { latencyDistribution, latencyObservations, type LatencyEvent } from './execution-latency'
import type { useExecutionData } from './use-execution-data'
import type { ExecutionRow } from './execution-monitor'
import { marketColor, venueLabel } from './market-breakdown'
import './execution-latency.css'

export function ExecutionLatency({
  rows,
  fills,
  venues,
  onSelect,
  onOrder,
  latency: { event, setEvent, brush, setBrush },
}: {
  latency: ReturnType<typeof useExecutionData>['latency']
  rows: readonly ExecutionRow[]
  fills: readonly CostFill[]
  venues?: readonly string[]
  onSelect: (venue: string) => void
  onOrder: (row: ExecutionRow) => void
}) {
  const { t } = useLingui()
  const [swarm, setSwarm] = useState(!!brush)
  const [plot, setPlot] = useState<HTMLDivElement | null>(null)
  const height = useHeightOf(plot)
  const labels = {
    ack: [t`确认`, t`提交至确认耗时`, t`确认耗时分布`, t`缺提交或确认时间`],
    first: [t`首笔`, t`提交至首次成交耗时`, t`首次成交耗时分布`, t`缺提交时间或完整成交记录`],
    final: [t`全成`, t`提交至全部成交耗时`, t`全部成交耗时分布`, t`缺提交时间或完整全成记录`],
    reject: [t`拒单`, t`提交至拒单耗时`, t`拒单耗时分布`, t`缺提交或拒单时间`],
  } as const
  const [, title, label, empty] = labels[event]
  const unknown = t`未知场所`
  const data = swarm
    ? []
    : latencyDistribution(rows, fills, event).map((row) => ({
        ...row,
        label: venueLabel(row.id, unknown),
      }))
  const groups = swarm ? latencyObservations(rows, fills, event) : []
  const points = groups.flatMap(({ samples }) => samples)
  const orders = new Map(points.map(({ row }) => [row.key, row]))
  const count = swarm ? points.length : data.reduce((sum, row) => sum + row.samples.length, 0)
  const max = data.reduce((m, row) => row.samples.reduce((n, ms) => Math.max(n, ms), m), 0)
  return (
    <section>
      <strong className="kc-latency-heading">
        <span title={swarm ? t`拖选耗时筛订单，点单笔看详情` : t`最小值、四分位与最大值，右列为中位数`}>
          {title} · ms <small>n={count}</small>
        </span>
        <span className="kc-latency-controls">
          <Segmented
            size="sm"
            label={t`耗时类型`}
            value={event}
            options={Object.entries(labels).map(([id, [text]]) => [id, text])}
            onValue={(id) => {
              if (Object.hasOwn(labels, id)) setEvent(id as LatencyEvent)
            }}
          />
          <IconButton
            label={t`蜂群图`}
            title={swarm ? t`切换到分位图` : t`切换到蜂群图，逐单查看耗时`}
            aria-pressed={swarm}
            onClick={() => {
              if (swarm) setBrush(null)
              setSwarm(!swarm)
            }}
          >
            <ChartScatter aria-hidden="true" />
          </IconButton>
        </span>
      </strong>
      {swarm ? (
        <div ref={setPlot} className="kc-latency-swarm">
          <Beeswarm
            label={label}
            metric={event}
            metrics={[{ key: event, label: title, format: (ms) => ms + ' ms', formatTick: String }]}
            categories={groups.map(({ id }, i) => ({
              key: id,
              label: venueLabel(id, unknown),
              color: marketColor(venues?.indexOf(id) ?? i),
            }))}
            data={points.map(({ row, ms }) => ({
              id: row.key,
              label: row.order.instrumentId + ' · ' + row.order.clientOrderId,
              category: row.venue,
              groups: { venue: venueLabel(row.venue, unknown) },
              values: { [event]: ms },
            }))}
            grouping={{ by: 'venue' }}
            presentation={{ variant: 'compact', legend: 'hidden', height: height ?? undefined, emptyLabel: empty }}
            interaction={{
              brush: brush ? [brush.from, brush.to] : null,
              onBrushChange: setBrush,
              onSelect: ({ id }) => {
                const row = orders.get(id)
                if (row) onOrder(row)
              },
            }}
          />
        </div>
      ) : (
        <LatencyDistribution label={label} rows={data} empty={empty} onSelect={onSelect} />
      )}
      {!swarm && count > 0 && (
        <div className="kc-exec-axis" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((tick) => (
            <span key={tick}>{(tick * (max || 1)) / 4}</span>
          ))}
        </div>
      )}
    </section>
  )
}
