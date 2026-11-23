// SPDX-License-Identifier: AGPL-3.0-only
// 调度扫描器（#1915 第五刀）：到点 -> 触发 -> 记 marker -> 错过策略。
// 出处：骨架取自 TraderAlice/OpenAlice master 89f6eed（AGPL-3.0，2026-11-14 读取）的 src/workspaces/schedule/scanner.ts；
// 它绑工作区文件与 Issue 看板，这里只留骨架，任务存在服务里。时钟由调用方给（测试车道的手动时钟拨到哪、扫描就算到哪）。

import type { FiredMarkers } from './fired-marker.ts'
import { computeNextRun, scheduleCatchesUp } from './schedule-expr.ts'
import { isTradingDay, localClock } from '@katanaview/market/rules'
import { scheduleOf, tradingDaysOnly, type Task } from './task.ts'

/** 到点之后多久内还算「按时」（扫描每秒一次，留一分钟的余量）；超过算错过（开服务前就该跑了）：起步值，待定（#1981），没有实测。 */
export const ON_TIME_MS = 60_000

/** 日历判断用的时区：日程写了就用它，没写（或 local）按上海，A 股的钟。 */
const scheduleZone = (schedule: NonNullable<ReturnType<typeof scheduleOf>>): string =>
  schedule.kind === 'cron' && schedule.timezone && schedule.timezone !== 'local' ? schedule.timezone : 'Asia/Shanghai'

export type Due = 'fire' | 'skip' | 'wait'

/** 这个任务现在该不该触发：last 是上次触发（没触发过是任务创建时刻）；错过了按任务的策略补一次或跳过。 */
export function dueDecision(task: Pick<Task, 'trigger' | 'missed'>, last: number, now: number): Due {
  const schedule = scheduleOf(task)
  if (!schedule) return 'wait'
  const due = computeNextRun(schedule, last)
  if (due === null || due > now) return 'wait'
  // 休市日那一次不跑也不补：这一天没有盘面，写出来的复盘只会是空的（#2165 决定 2）。
  if (tradingDaysOnly(task) && !isTradingDay(localClock(due, scheduleZone(schedule)).date, 'cn')) return 'skip'
  if (now - due <= ON_TIME_MS) return 'fire'
  return scheduleCatchesUp(schedule) ? 'fire' : 'skip'
}

export type SchedulerOptions = {
  now: () => number
  tasks: () => readonly Task[]
  markers: FiredMarkers
  /** 触发一次运行；没起来（这个任务已经在跑、并发满了）回 false：窗口不记成已处理，下一遍再试，直到按时窗口过去由错过策略定。 */
  start: (task: Task) => boolean
}

export function createScanner({ now, tasks, markers, start }: SchedulerOptions) {
  return {
    /** 扫一遍；返回这一遍触发了哪些任务（测试看）。 */
    scan(): Task[] {
      const at = now()
      const fired: Task[] = []
      const all = tasks()
      markers.prune(new Set(all.map((task) => task.id)))
      for (const task of all) {
        if (!task.enabled) continue
        const decision = dueDecision(task, markers.get(task.id) ?? task.createdAt, at)
        if (decision === 'wait') continue
        // 触发成功与跳过都把这个窗口记成已处理：同一个到点不会触发两次，错过的也不会一直欠着；没起来的不记，不悄悄丢。
        if (decision === 'fire') {
          if (!start(task)) continue
          fired.push(task)
        }
        markers.set(task.id, at)
      }
      return fired
    },
  }
}
