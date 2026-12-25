// SPDX-License-Identifier: AGPL-3.0-only
import { EventTimeline, type EventTimelineLabels } from '@katana-ui/react/blocks'
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { formatHourMinute, formatIso } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { localZoneName } from '../../../time/zone'
import { Button } from '../../../ui/Button'
import { Select } from '../../../ui/Select'
import { activityDay, activityWindow, inspectActivity, type ActivityEvent } from './activity'
import type { StrategyView } from './types'

// 参照 OpenMarket 交易明细查单与图表回看（2026-12-24 读 https://openmarket.xyz/wrun/strategies/reading-the-tester）。
// 按显示时区分日，全天视图不假设某个市场的交易时段。
const fullDay = [[0, 24 * 60]] as const

export function ActivityTimeline({
  events,
  missing,
  picked,
  pick,
  view,
  open,
}: {
  events: ActivityEvent[]
  missing: number
  picked: string | null
  pick: (id: string) => void
  view: StrategyView
  open: (tab: string) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const timeZone = zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone
  const { current, day, days, events: rows } = activityDay(events, zone, picked)
  const [allDay, setAllDay] = useState(false)
  const interval = activityWindow(rows, zone)
  if (!current)
    return (
      <p className="kc-run-empty" role="status">
        {missing ? t`暂无带有效时间的事件` : t`暂无订单、成交或拒单`}
      </p>
    )
  const index = rows.indexOf(current)
  const labels: EventTimelineLabels = {
    kinds: { run: t`更新`, fill: t`成交`, alert: t`拒单`, anomaly: t`过期`, notice: t`撤单` },
    now: t`现在`,
    count: (n) => t`${n} 条`,
    cluster: (n) => t`${n} 条事件`,
    buy: t`买`,
    sell: t`卖`,
    time: t`时间`,
    kind: t`类别`,
    content: t`内容`,
    ref: t`关联`,
    showTable: t`看表`,
    showTimeline: t`看时间轴`,
    day: (date) => date,
    empty: t`暂无事件`,
  }
  const inspect = () => {
    pick(current.id)
    open(inspectActivity(current, view))
  }

  return (
    <div className="kc-run-activity">
      <div className="kc-run-activity-row">
        {days.size > 1 ? (
          <Select
            label={t`事件日期`}
            value={day}
            options={Array.from(days.keys(), (date) => [date, date])}
            onValue={(date) => pick(days.get(date)![0].id)}
          />
        ) : (
          <span>{day}</span>
        )}
        <span>{timeZone}</span>
        {interval && (
          <Button size="sm" onClick={() => setAllDay(!allDay)}>
            {allDay ? t`事件区间` : t`全天`}
          </Button>
        )}
        <Button
          size="sm"
          disabled={index === rows.length - 1}
          onClick={() => pick(rows[index + 1].id)}
        >{t`更早`}</Button>
        <Button size="sm" disabled={index === 0} onClick={() => pick(rows[index - 1].id)}>{t`更晚`}</Button>
      </div>
      <EventTimeline
        label={t`实例事件时间线`}
        events={rows}
        session={!allDay && interval ? [interval] : fullDay}
        scope={
          !allDay && interval
            ? `${formatHourMinute(rows[rows.length - 1].at, zone)} – ${formatHourMinute(rows[0].at, zone)}`
            : t`全天`
        }
        timeZone={timeZone}
        labels={labels}
        onSelect={(event) => pick(event.id)}
      />
      <div className="kc-run-activity-row">
        <span>
          {formatIso(current.at, zone, true).split('T')[1]} · {current.label} · {current.detail}
        </span>
        <Button size="sm" onClick={inspect}>
          {current.fill ? t`查看成交` : current.orderId !== undefined ? t`查看订单` : t`查看审计`}
        </Button>
      </div>
      <span>{[current.symbol, current.ref].filter(Boolean).join(' · ')}</span>
    </div>
  )
}
