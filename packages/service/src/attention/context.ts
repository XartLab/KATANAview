// SPDX-License-Identifier: AGPL-3.0-only
// 用户状态（情境的一半，决策记录 0057 第 1 节）：前端上报 ordering / active / idle / background，服务只记最后一次；
// 最后一次上报超过 AWAY_AFTER_MS（或从没报过）就算 away：没人在看，打断也没人接，所以这条由服务推断，前端不报。
import type { Activity } from '@katanaview/attention'

/** 最后一次上报多久没有更新就算 away。起步值，待定（#2209）。 */
export const AWAY_AFTER_MS = 5 * 60_000

/** 前端能报的状态；away 不在里面。 */
export const REPORTABLE_ACTIVITIES = ['ordering', 'active', 'idle', 'background'] as const
export type ReportableActivity = (typeof REPORTABLE_ACTIVITIES)[number]

export const isReportable = (value: unknown): value is ReportableActivity =>
  typeof value === 'string' && (REPORTABLE_ACTIVITIES as readonly string[]).includes(value)

export type ActivityTracker = {
  report(activity: ReportableActivity): void
  current(): Activity
}

export function createActivityTracker(now: () => number, awayAfterMs: number = AWAY_AFTER_MS): ActivityTracker {
  let last: { activity: ReportableActivity; at: number } | null = null
  return {
    report(activity) {
      last = { activity, at: now() }
    },
    current: () => (last === null || now() - last.at > awayAfterMs ? 'away' : last.activity),
  }
}
