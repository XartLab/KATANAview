// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { Select } from '../../../ui/Select'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { durationText } from '../timeline/timeline-model'
import { orderStatus } from './activity'
import { executionIssueCounts, type ExecutionIssue } from './execution-monitor'
import { instanceKey } from './selection'
import type { StrategyInstance } from './types'

export function ExecutionIssues({
  checks,
  issues,
  labels,
  monitor,
  select,
}: {
  checks: (robot?: StrategyInstance) => ReactNode
  issues: readonly ExecutionIssue[]
  labels: Record<ExecutionIssue['problem'], string>
  monitor: (id: string) => void
  select: (issue: ExecutionIssue) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [scope, setScope] = useState('all')
  const [robot, setRobot] = useState('all')
  const [problem, setProblem] = useState('all')
  if (!issues.length)
    return (
      <>
        {checks()}
        <p className="kc-cost-note">{t`当前快照未发现异常订单`}</p>
      </>
    )

  const robots = new Map(issues.map(({ instance }) => [instanceKey(instance), instance]))
  const problems = Object.entries(labels)
  const conflicts = {
    duplicate: t`同一委托号有多条记录`,
    parent: t`无法确认母单归属`,
    quantity: t`委托量或累计成交量无效`,
    child: t`子单累计成交量无法核实`,
    total: t`子单合计与母单回报不符`,
    terminal: t`已报全成，累计成交量与目标不符`,
  }
  const matching = issues.filter(
    (issue) =>
      (robot === 'all' || instanceKey(issue.instance) === robot) && (problem === 'all' || issue.problem === problem),
  )
  const counts = executionIssueCounts(matching)
  const visible = matching.filter((issue) => scope === 'all' || issue.active === (scope === 'active'))
  return (
    <>
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`处置状态`}
          value={scope}
          options={[
            ['all', t`全部` + ' · ' + matching.length],
            ['active', t`待处理` + ' · ' + counts.active],
            ['history', t`已结束` + ' · ' + counts.history],
          ]}
          onValue={(value) => {
            if (value) setScope(value)
          }}
        />
        <Select
          label={t`按机器人筛选`}
          value={robot === 'all' || robots.has(robot) ? robot : null}
          placeholder={t`该机器人已无异常`}
          options={[
            ['all', t`全部机器人`],
            ...[...robots].map(([key, item]) => [key, [item.id, item.account, item.engine].join(' · ')] as const),
          ]}
          onValue={setRobot}
        />
        <Select
          label={t`按异常筛选`}
          value={problem}
          options={[['all', t`全部异常`], ...problems]}
          onValue={setProblem}
        />
        {(robot !== 'all' || problem !== 'all' || scope !== 'all') && (
          <Button
            size="sm"
            onClick={() => {
              setRobot('all')
              setProblem('all')
              setScope('all')
            }}
          >{t`清除筛选`}</Button>
        )}
      </div>
      {checks(robots.get(robot))}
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
            {!visible.length && (
              <tr>
                <td colSpan={9}>{t`当前筛选下没有异常订单`}</td>
              </tr>
            )}
            {visible.map((issue) => {
              const { instance, row, event, time, active, waitMs } = issue
              const order = row?.order
              const status = order ? orderStatus(order.orderStatus) : null
              const evidence = row?.conflict
                ? conflicts[row.conflict]
                : order?.rejectReason || event?.detail || order?.lastEvent || status
              return (
                <tr key={issue.key}>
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
                  <td className={active ? 'kc-gate-missing' : undefined}>
                    {active ? t`待处理` : t`已结束`} · {order ? labels[issue.problem] : event?.label}
                  </td>
                  <td>{time == null ? '—' : formatDateTime(time, zone)}</td>
                  <td>
                    {waitMs != null && (
                      <>
                        {t`未更新`} {durationText(waitMs)} ·{' '}
                      </>
                    )}
                    {evidence || '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
