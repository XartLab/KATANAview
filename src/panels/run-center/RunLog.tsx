// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Run } from '../../connections/sources/tasks'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

// 一次运行的记录（#1915 第五刀）：每一步工具调用的名字、参数、耗时、结果是否出错，和每一轮模型用的 token。
// 报告正文在收件箱里（出处 headless + 运行 id），这里不重复。

export function RunLog({ run }: { run: Run }) {
  // 显示时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const { t } = useLingui()
  if (run.steps.length === 0)
    return (
      <p className="kc-task-empty" role="status">
        {t`这次运行没有调用工具`}
      </p>
    )
  return (
    <table className="kc-task-steps" aria-label={t`运行记录`}>
      <thead>
        <tr>
          <th>{t`时间`}</th>
          <th>{t`工具`}</th>
          <th>{t`参数`}</th>
          <th>{t`耗时`}</th>
          <th>{t`这一轮 token`}</th>
          <th>{t`结果`}</th>
        </tr>
      </thead>
      <tbody>
        {run.steps.map((step) => (
          <tr key={step.callId}>
            <td>{formatTime(step.startedAt)}</td>
            <td>{step.tool}</td>
            <td className="kc-task-args">{JSON.stringify(step.args)}</td>
            <td>{step.ms === null ? '—' : `${step.ms} ms`}</td>
            <td>{run.turns[step.turn]?.tokens ?? '—'}</td>
            <td>{step.isError === null ? '—' : step.isError ? t`出错` : t`成功`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
