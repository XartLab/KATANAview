// SPDX-License-Identifier: AGPL-3.0-only
import { clampLevel, type AgentGrant, type DeniedReason, type Resource } from './agent-permissions'
import type { LogEntry } from '../../logging/log'

// 被拒的调用留在日志里（来源 agent，data 里带这些字段），设置里据此告诉用户「这个 Agent 刚才被什么挡了」，并给一键开启。
// 只在内存日志里数：每次调用都落盘太贵，刷新页面就从零开始（决策记录 0018）。

/** 被拒那条日志的 data 里除了身份和结果之外的字段（agent/gate.ts 写，设置里读）。 */
export type DeniedFields = {
  denied: true
  /** 调用名，例：exec、ledger.action。 */
  op: string
  /** 挡住它的资源（超出范围时是这次调用碰到的那项）。 */
  resource: Resource | null
  /** 'queue-full'：权限够，但待确认队列满了。 */
  reason: DeniedReason | 'queue-full'
}

export type DenialSummary = {
  /** 这个 Agent 本次打开页面以来被拒了几次（含已经开启的）。 */
  total: number
  /** 现在还是「拒绝」、又被调用过的资源：设置里提示开启。每项被拒几次。 */
  resources: { resource: Resource; count: number }[]
  /** 因为工作区范围被拒、而且范围现在还不是「全部」。 */
  scope: number
}

const EMPTY: DenialSummary = { total: 0, resources: [], scope: 0 }

/** 从日志里数一个 Agent 的被拒；已经开启的资源不再提示。 */
export function summarizeDenials(entries: readonly LogEntry[], key: string, grant: AgentGrant): DenialSummary {
  let total = 0
  let scope = 0
  const counts = new Map<Resource, number>()
  for (const entry of entries) {
    if (entry.source !== 'agent') continue
    const data = entry.data as Partial<DeniedFields> & { agent?: string }
    if (data?.agent !== key || data.denied !== true) continue
    total += 1
    if (data.reason === 'scope' || data.reason === 'cross') scope += 1
    else if (
      data.reason === 'resource' &&
      data.resource &&
      clampLevel(data.resource, grant.levels[data.resource]) === 'deny'
    )
      counts.set(data.resource, (counts.get(data.resource) ?? 0) + 1)
  }
  if (total === 0) return EMPTY
  return {
    total,
    resources: [...counts].map(([resource, count]) => ({ resource, count })),
    scope: grant.scope === 'all' ? 0 : scope,
  }
}
