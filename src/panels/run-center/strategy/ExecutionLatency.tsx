// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { LatencyDistribution } from '@katana-ui/react/blocks'
import { Segmented } from '../../../ui/Segmented'
import type { CostFill } from './execution-cost'
import { latencyDistribution, type LatencyEvent } from './execution-latency'
import type { ExecutionRow } from './execution-monitor'
import { venueLabel } from './market-breakdown'
import './execution-latency.css'

export function ExecutionLatency({
  rows,
  fills,
  onSelect,
}: {
  rows: readonly ExecutionRow[]
  fills: readonly CostFill[]
  onSelect: (venue: string) => void
}) {
  const { t } = useLingui()
  const [event, setEvent] = useState<LatencyEvent>('ack')
  const labels = {
    ack: [t`确认`, t`提交至确认耗时`, t`确认耗时分布`, t`缺提交或确认时间`],
    first: [t`首笔`, t`提交至首次成交耗时`, t`首次成交耗时分布`, t`缺提交时间或完整成交记录`],
    final: [t`全成`, t`提交至全部成交耗时`, t`全部成交耗时分布`, t`缺提交时间或完整全成记录`],
    reject: [t`拒单`, t`提交至拒单耗时`, t`拒单耗时分布`, t`缺提交或拒单时间`],
  } as const
  const [, title, label, empty] = labels[event]
  const data = latencyDistribution(rows, fills, event).map((row) => ({
    ...row,
    label: venueLabel(row.id, t`未知场所`),
  }))
  const count = data.reduce((sum, row) => sum + row.samples.length, 0)
  const max = data.reduce((m, row) => row.samples.reduce((n, ms) => Math.max(n, ms), m), 0)
  return (
    <section>
      <strong className="kc-latency-heading">
        <span title={t`最小值、四分位与最大值，右列为中位数`}>
          {title} · ms <small>n={count}</small>
        </span>
        <Segmented
          size="sm"
          label={t`耗时类型`}
          value={event}
          options={Object.entries(labels).map(([id, [text]]) => [id, text])}
          onValue={(id) => {
            if (Object.hasOwn(labels, id)) setEvent(id as LatencyEvent)
          }}
        />
      </strong>
      <LatencyDistribution label={label} rows={data} empty={empty} onSelect={onSelect} />
      {count > 0 && (
        <div className="kc-exec-axis" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((tick) => (
            <span key={tick}>{(tick * (max || 1)) / 4}</span>
          ))}
        </div>
      )}
    </section>
  )
}
