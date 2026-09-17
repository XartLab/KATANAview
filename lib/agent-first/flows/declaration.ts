/**
 * Workspace-declared ISSUES — one markdown file per issue at
 * `<wsDir>/.alice/issues/<id>.md` inside a workspace's own checkout.
 *
 * File shape — YAML frontmatter + canonical markdown What.
 */
// Vendored from OpenAlice src/workspaces/issues/declaration.ts
// @ b7bf7697132d863ef9be327fcb65dbb98031b511 (AGPL-3.0, D-014)
// SPDX-License-Identifier: AGPL-3.0-only
// 上游文件没有独立版权/许可头；仓库 LICENSE 为 GNU AGPL v3。
// 仅保留状态、优先级、when 与标题；移除文件扫描、分派和调度执行。

import { z } from 'zod'

export const ISSUE_STATUSES = ['backlog', 'todo', 'in_progress', 'done', 'canceled'] as const
export const ISSUE_PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const

// 同源 src/core/schedule-expr.ts:32-40；内联以免引入 cron 执行器。
function isValidScheduleTimezone(timezone: string): boolean {
  if (timezone === 'local') return true
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format()
    return true
  } catch {
    return false
  }
}

/** `when` — the shared Schedule shape (at / every / cron). Present iff scheduled. */
export const issueWhenSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('at'), at: z.string().min(1) }),
  z.object({ kind: z.literal('every'), every: z.string().min(1) }),
  z.object({
    kind: z.literal('cron'),
    cron: z.string().min(1),
    timezone: z.string().min(1).refine(isValidScheduleTimezone, 'timezone must be `local` or a valid IANA timezone').optional(),
  }),
])

export const issueFrontmatterSchema = z.object({
  title: z.string().min(1),
  status: z.enum(ISSUE_STATUSES).default('todo'),
  priority: z.enum(ISSUE_PRIORITIES).default('none'),
  when: issueWhenSchema.optional(),
})
