// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Run, RunStep } from '../../connections/sources/tasks'
import { now } from '../../connections/clock'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { useNow } from '../../ui/use-now'
import { executorText, pageWait, waitedText } from './task-runs-model'

// 一次运行的记录（#1915 第五刀）：每一步工具调用的名字、参数、耗时、结果是否出错，和每一轮模型用的 token。
// 每一步标谁执行的（#3035，决策记录 0064）：四个只读数据集工具由本机服务执行，别的等页面执行。标记要轻：工具名后一个小标签，
// 全称（服务执行的带按哪一刻同步的来源选择取数）给读屏与悬停。等页面的那一步在结果一格写「等页面打开」、已等多久（warn 色）。
// 报告正文在收件箱里（出处 headless + 运行 id），这里不重复。

/** 已等多久每秒走一格（同 useNow 的读数节奏）；时钟取页面的「现在」，测试车道拨过的时间也对得上服务记的开始时刻。 */
const WAIT_TICK_MS = 1000

function Executor({ step }: { step: RunStep }) {
  const { short, full } = executorText(step)
  return (
    <span className="kc-task-by" data-by={step.executedBy} title={full}>
      <span aria-hidden="true">{short}</span>
      <span className="kc-visually-hidden">{full}</span>
    </span>
  )
}

/** 不是读屏的实时区域：已等多久每秒变一次，播报会刷屏；读屏读到这一格时读当下的值。 */
function Waiting({ since }: { since: number }) {
  const { t } = useLingui()
  const at = useNow(WAIT_TICK_MS, now)
  return (
    <span className="kc-task-wait">
      {t`等页面打开 · 已等 ${waitedText(at - since)}`}
      <span className="kc-task-wait-note">{t`打开 KATANAview 后会接着跑`}</span>
    </span>
  )
}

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
  const result = (step: RunStep) => {
    const wait = pageWait(run, step)
    if (wait === 'waiting') return <Waiting since={step.startedAt} />
    if (wait === 'missed') return <span className="kc-task-wait">{t`没等到页面，没执行`}</span>
    return step.isError === null ? '—' : step.isError ? t`出错` : t`成功`
  }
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
          <tr key={step.callId} data-by={step.executedBy}>
            <td>{formatTime(step.startedAt)}</td>
            <td className="kc-task-tool">
              {step.tool}
              <Executor step={step} />
            </td>
            <td className="kc-task-args">{JSON.stringify(step.args)}</td>
            {/* 没等到页面的那一步收尾时记成 0 毫秒，它没执行过，不写耗时。 */}
            <td>{step.ms === null || pageWait(run, step) === 'missed' ? '—' : `${step.ms} ms`}</td>
            <td>{run.turns[step.turn]?.tokens ?? '—'}</td>
            <td>{result(step)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
