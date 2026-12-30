// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import type { ExecutionIssue } from './execution-monitor'

export function ExecutionIssues({
  issues,
  labels,
  monitor,
  select,
}: {
  issues: ExecutionIssue[]
  labels: Record<ExecutionIssue['problem'], string>
  monitor: (id: string) => void
  select: (issue: ExecutionIssue) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (!issues.length) return <p className="kc-cost-note">{t`当前快照未发现异常订单`}</p>
  return (
    <div className="kc-exec-scroll kc-issue-table">
      <table aria-label={t`异常订单`}>
        <thead>
          <tr>
            <th>{t`机器人`}</th>
            <th>{t`账户`}</th>
            <th>{t`订单`}</th>
            <th>{t`品种`}</th>
            <th>{t`已成 / 目标`}</th>
            <th>{t`余量`}</th>
            <th>{t`异常`}</th>
            <th>{t`最近回报`}</th>
            <th>{t`原因`}</th>
          </tr>
        </thead>
        <tbody>
          {issues.map((issue) => {
            const { instance, row, event, time, problem } = issue
            const order = row?.order
            return (
              <tr key={JSON.stringify([instance.id, row?.key, event?.id])}>
                <td>
                  <Button size="sm" title={t`查看机器人监控`} onClick={() => monitor(instance.id)}>
                    {instance.id}
                  </Button>
                </td>
                <td>{instance.account}</td>
                <td>
                  {order ? (
                    <Button size="sm" onClick={() => select(issue)}>
                      {order.clientOrderId}
                    </Button>
                  ) : (
                    (event?.clientOrderId ?? '—')
                  )}
                </td>
                <td>{order?.instrumentId ?? event?.instrumentId ?? '—'}</td>
                <td>{order ? (row?.filled ?? '—') + ' / ' + order.quantity : '—'}</td>
                <td>{row?.remaining ?? '—'}</td>
                <td className="kc-gate-missing">{event?.label ?? labels[problem]}</td>
                <td>{time == null ? '—' : formatDateTime(time, zone)}</td>
                <td>{event?.detail ?? order?.rejectReason ?? order?.lastEvent ?? order?.orderStatus}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
