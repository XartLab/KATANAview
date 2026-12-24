// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { tasksClient, type Run, type Task } from '../../connections/sources/tasks'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led, type LedState } from '../../ui/Led'
import { RunLog } from './RunLog'
import { RunPushes } from './RunPushes'
import { TaskForm } from './TaskForm'
import { lastReportRun, liveRun, pushSummary, statusName, stopText, triggerName, viaName } from './task-runs-model'
import { TASKS_POLL_MS, useTasks } from './use-tasks'

// 无人值守任务（#1915 第五刀）：任务的定义、每次运行的状态与记录，能停、能重跑。
// 概念与界面的骨架照 OpenAlice 的运行中心（TraderAlice/OpenAlice 89f6eed 的 ui/src/pages/AutomationRunsSection.tsx，AGPL-3.0，2026-11-14 读取）：
// 运行列表、状态、进度、失败原因、停 / 重跑；界面是我们自己写的。任务与运行都在本机服务里（服务没开时不跑）。

const LED: Record<Run['status'], LedState> = {
  running: 'ok',
  done: 'ok',
  stopped: 'warn',
  failed: 'danger',
}

export function TaskRuns() {
  // 显示时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const { t } = useLingui()
  const tasks = useTasks()
  const [editing, setEditing] = useState<Task | 'new' | null>(null)
  const [open, setOpen] = useState<Run | null>(null)
  // 打开的那次还在跑：每一步跟着刷新（服务执行的一步步出结果，等页面的那一步写已等多久，#3035）。
  const openId = open?.id ?? null
  const openRunning = openId !== null && tasks.view?.runs.find((run) => run.id === openId)?.status === 'running'
  const { detail } = tasks
  useEffect(() => {
    if (!openId) return
    let alive = true
    const pull = () =>
      void detail(openId).then((next) => {
        if (alive && next) setOpen((current) => (current?.id === next.id ? next : current))
      })
    // 跑完的那一刻再取一次：最后一步的结果在这次里。
    if (!openRunning) {
      pull()
      return () => {
        alive = false
      }
    }
    const timer = setInterval(pull, TASKS_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [openId, openRunning, detail])

  if (tasks.view === null)
    return (
      <section className="kc-task" aria-label={t`无人值守任务`}>
        <p className="kc-task-empty" role="status">
          {tasks.failed ? t`没有连上本机服务：无人值守任务跑在本机服务里` : t`正在读任务`}
        </p>
      </section>
    )

  const { tasks: list, runs, channels, pushAvailable } = tasks.view
  // 打开的那次运行从列表那一份派生（状态、有没有报告、推送结果都跟着刷新），只有每一步来自单条读取（#2776 评审）。
  const live = open ? liveRun(runs, open) : null
  const channelName = (id: string) => channels.find((channel) => channel.id === id)?.name ?? id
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
                {triggerName(task.trigger)} ·{' '}
                {t`最多 ${task.caps.maxSteps} 步 / ${task.caps.maxTokens} token / ${task.caps.maxDurationSec} 秒`}
                {task.writes ? ` · ${t`可用写工具（只进待确认）`}` : ''}
                {task.push.mode === 'auto'
                  ? ` · ${t`完成后推到 ${task.push.channels.map(channelName).join('、')}`}`
                  : ''}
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
            const pushed = pushSummary(run.pushes)
            return (
              <li
                key={run.id}
                className="kc-task-item"
                data-status={run.status}
                aria-current={live?.id === run.id ? 'true' : undefined}
              >
                <span className="kc-task-name">
                  <Led state={LED[run.status]} label={statusName(run.status)} />
                  {run.taskName}
                </span>
                <span className="kc-task-meta">
                  {statusName(run.status)} · {viaName(run.via)} · {formatDateTime(run.startedAt)} ·{' '}
                  {t`${run.stepCount} 步 / ${run.tokens} token`}
                  {run.agent ? ` · ${run.agent}` : ''}
                  {pushed ? ` · ${pushed}` : ''}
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
      {live && (
        <header className="kc-task-detail-head">
          <strong>{t`这次运行：${live.taskName} · ${formatDateTime(live.startedAt)}`}</strong>
          <Button size="sm" variant="link" onClick={() => setOpen(null)} aria-label={t`收起这次运行的详情`}>
            {t`收起`}
          </Button>
        </header>
      )}
      {live && (
        <RunPushes
          key={live.id}
          run={live}
          channels={channels}
          pushAvailable={pushAvailable}
          onPushed={() => tasks.refresh()}
        />
      )}
      {live && <RunLog run={live} />}
      <TaskForm
        key={editing === null ? 'closed' : editing === 'new' ? 'new' : editing.id}
        open={editing !== null}
        task={editing === 'new' ? null : editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          tasks.refresh()
        }}
        channels={channels}
        pushAvailable={pushAvailable}
        lastRun={editing === null || editing === 'new' ? null : lastReportRun(runs, editing.id)}
      />
    </section>
  )
}
