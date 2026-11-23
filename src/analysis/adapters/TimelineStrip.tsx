// SPDX-License-Identifier: AGPL-3.0-only
import { EventTimeline, type EventKind, type EventTimelineLabels, type TimelineEvent } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { localZoneName } from '../../time/zone'
import { useDisplayZone } from '../../time/use-display-zone'

/** 默认的交易时段：A 股 09:30–11:30、13:00–15:00（从零点起的分钟数）。 */
export const CN_SESSION: readonly (readonly [number, number])[] = [
  [570, 690],
  [780, 900],
]

/** Timeline 件的画法：KatanaUI 的 EventTimeline（一天的时段轴上标事件，午休压成一段短带）。时区跟全局显示时区。 */
export function TimelineStrip({
  events,
  session = CN_SESSION,
  label,
  onPick,
}: {
  events: readonly TimelineEvent[]
  session?: readonly (readonly [number, number])[]
  label: string
  onPick?: (event: TimelineEvent) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  // 「现在」线的时刻：挂上时取一次（渲染里不取时间）。
  const [now] = useState(() => Date.now())
  const kinds: Record<EventKind, string> = {
    anomaly: t`异动`,
    notice: t`公告`,
    fill: t`成交`,
    alert: t`警报`,
    run: t`运行`,
  }
  const labels: EventTimelineLabels = {
    kinds,
    now: t`现在`,
    count: (n) => t`${n} 件`,
    cluster: (n) => t`${n} 件事挤在一起`,
    buy: t`买`,
    sell: t`卖`,
    time: t`时刻`,
    kind: t`类别`,
    content: t`内容`,
    ref: t`关联`,
    showTable: t`看表`,
    showTimeline: t`看时间轴`,
    day: (day, count) => `${day} · ${t`${count} 件`}`,
    empty: t`没有事件`,
  }
  return (
    <EventTimeline
      events={events}
      timeZone={zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone}
      session={session}
      now={now}
      labels={labels}
      label={label}
      onPick={onPick}
    />
  )
}
