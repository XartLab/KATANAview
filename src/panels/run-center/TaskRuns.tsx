// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { tasksClient, type Run, type Task } from '../../connections/tasks'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led, type LedState } from '../../ui/Led'
import { RunLog } from './RunLog'
import { TaskForm } from './TaskForm'
import { statusName, stopText, triggerName, viaName } from './task-runs-model'
import { scheduleWhen } from './task-time'
import { useTasks } from './use-tasks'

// 无人值守任务（#1915 第五刀）：任务的定义、每次运行的状态与记录，能停、能重跑。
// 概念与界面的骨架照 OpenAlice 的运行中心（TraderAlice/OpenAlice 89f6eed 的 ui/src/pages/AutomationRunsSection.tsx，AGPL-3.0，2026-11-14 读取）：
// 运行列表、状态、进度、失败原因、停 / 重跑；界面是我们自己写的。任务与运行都在本机服务里（服务没开时不跑）。

const LED: Record<Run['status'], LedState> = {
  running: 'ok',
  done: 'ok',
  stopped: 'warn',
  failed: 'danger',
}

/** now：换算时刻用的参考时刻（只取它所在的那一天，夏令时按那天算）；由上一层的每秒时钟给，渲染里不自己取时间。 */
export function TaskRuns({ now }: { now: number }) {
  // 显示时区变了要重画（决策记录 0023）。
  const display = useDisplayZone()
  const { t } = useLingui()
  const tasks = useTasks()
  const [editing, setEditing] = useState<Task | 'new' | null>(null)
  const [open, setOpen] = useState<Run | null>(null)

  if (tasks.view === null)
    return (
      <section className="kc-task" aria-label={t`无人值守任务`}>
        <p className="kc-task-empty" role="status">
          {tasks.failed ? t`没有连上本机服务：无人值守任务跑在本机服务里` : t`正在读任务`}
        </p>
      </section>
    )

  const { tasks: list, runs } = tasks.view
  const show = async (run: Run) => setOpen((await tasks.detail(run.id)) ?? run)
  const remove = async (task: Task) => {
    await tasksClient.remove(task.id)
    tasks.refresh()
  }
  const act = async (call: Promise<unknown>) => {
    await call
    tasks.refresh()
  }

  return (
    <section className="kc-task" aria-label={t`无人值守任务`}>
      <header className="kc-task-head">
        <strong>{t`无人值守任务`}</strong>
        <Button size="sm" onClick={() => setEditing('new')}>
          {t`新建任务`}
        </Button>
      </header>
      {list.length === 0 ? (
        <p className="kc-task-empty" role="status">
          {t`还没有任务。新建一个：到点由本机服务里的助手跑，写好的报告放进收件箱。`}
        </p>
      ) : (
        <ul className="kc-task-list" aria-label={t`任务`}>
          {list.map((task) => (
            <li key={task.id} className="kc-task-item">
              <span className="kc-task-name">{task.name}</span>
              <span className="kc-task-meta">
                {triggerName(task.trigger, scheduleWhen(task, display, now))} ·{' '}
                {t`最多 ${task.caps.maxSteps} 步 / ${task.caps.maxTokens} token / ${task.caps.maxDurationSec} 秒`}
                {task.writes ? ` · ${t`可用写工具（只进待确认）`}` : ''}
              </span>
              <span className="kc-task-actions">
                <Button size="sm" aria-label={t`运行 ${task.name}`} onClick={() => void act(tasksClient.run(task.id))}>
                  {t`运行`}
                </Button>
                <Button size="sm" aria-label={t`改 ${task.name}`} onClick={() => setEditing(task)}>
                  {t`改`}
                </Button>
                <Button size="sm" aria-label={t`删除 ${task.name}`} onClick={() => void remove(task)}>
                  {t`删除`}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {runs.length > 0 && (
        <ul className="kc-task-list" aria-label={t`任务运行`}>
          {runs.map((run) => {
            const reason = stopText(run)
            return (
              <li key={run.id} className="kc-task-item" data-status={run.status}>
                <span className="kc-task-name">
                  <Led state={LED[run.status]} label={statusName(run.status)} />
                  {run.taskName}
                </span>
                <span className="kc-task-meta">
                  {statusName(run.status)} · {viaName(run.via)} · {formatDateTime(run.startedAt)} ·{' '}
                  {t`${run.stepCount} 步 / ${run.tokens} token`}
                  {run.agent ? ` · ${run.agent}` : ''}
                </span>
                {reason && (
                  <span className="kc-task-reason" role="note">
                    {reason}
                  </span>
                )}
                <span className="kc-task-actions">
                  {run.status === 'running' && (
                    <Button
                      size="sm"
                      variant="danger"
                      aria-label={t`停止 ${run.taskName}`}
                      onClick={() => void act(tasksClient.stop(run.id))}
                    >
                      {t`停止`}
                    </Button>
                  )}
                  <Button size="sm" aria-label={t`记录 ${run.taskName}`} onClick={() => void show(run)}>
                    {t`记录`}
                  </Button>
                  <Button
                    size="sm"
                    aria-label={t`重跑 ${run.taskName}`}
                    disabled={run.status === 'running'}
                    onClick={() => void act(tasksClient.rerun(run.id))}
                  >
                    {t`重跑`}
                  </Button>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {open && <RunLog run={open} />}
      <TaskForm
        key={editing === null ? 'closed' : editing === 'new' ? 'new' : editing.id}
        open={editing !== null}
        task={editing === 'new' ? null : editing}
        now={now}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          tasks.refresh()
        }}
      />
    </section>
  )
}
