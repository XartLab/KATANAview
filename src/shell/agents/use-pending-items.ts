// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import type { PendingItem } from '../../workspace/proposals'
import { useMemo } from 'react'
import type { ConsoleController } from '../../workspace/store'

// 只保留本标签页的最近五条模拟计划回执，与确认窗的可见条数一致。没有输入、执行闭包或授权。
const receiptKey = 'katana.paper-cycle.receipts'
export const receiptCount = 5
function loadReceipts(): PendingItem[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(receiptKey) ?? '[]')
    if (!Array.isArray(saved)) return []
    return saved.slice(0, receiptCount).flatMap((row) => {
      if (
        !row ||
        !['accepted', 'rejected'].includes(row.state) ||
        ![row.id, row.summary, row.agentName, row.outcome].every((value) => typeof value === 'string') ||
        !Number.isSafeInteger(row.submittedAt) ||
        !Number.isSafeInteger(row.decidedAt)
      )
        return []
      const { id, summary, agentName, state, submittedAt, outcome, decidedAt } = row
      return [
        {
          id,
          summary,
          agentName,
          state,
          submittedAt,
          outcome,
          decidedAt,
          kind: 'action' as const,
          op: 'execution.requestPaperCycle',
          agent: '',
          agentKind: 'other' as const,
          resource: 'orders' as const,
          detail: null,
          note: '',
        },
      ]
    })
  } catch {
    return []
  }
}

// 回执只作补充。随队列读取，避免热更新时把调用方保留的无关 Hook 状态当成回执数组。
export function withPaperReceipts(current: PendingItem[]) {
  const saved = loadReceipts()
  if (!saved.length) return current
  return [...current, ...saved.filter((row) => !current.some((item) => item.id === row.id))].sort(
    (a, b) => b.submittedAt - a.submittedAt,
  )
}

/** 订阅三处待确认的版本，变了才重新合并读。 */
export function usePendingItems(controller: ConsoleController) {
  const proposals = useSelector(controller.proposals.store, (state) => state.version)
  const orders = useSelector(controller.execution.store, (state) => state.pending)
  const ledger = useSelector(controller.ledger.store, (state) => state.version)
  // 版本与订单列表是读的输入（读的是三个可变的 store），所以放进依赖。
  // oxlint-disable-next-line react/exhaustive-deps
  return useMemo(() => withPaperReceipts(controller.pendingItems()), [controller, proposals, orders, ledger])
}

// 只有常驻顶栏负责落盘，交班清单和确认窗只读。
export function savePaperReceipts(rows: PendingItem[]) {
  const receipts = rows
    .filter((row) => row.op === 'execution.requestPaperCycle' && row.state !== 'pending' && row.decidedAt !== null)
    .slice(0, receiptCount)
    .map(({ id, summary, agentName, state, submittedAt, outcome, decidedAt }) => ({
      id,
      summary,
      agentName,
      state,
      submittedAt,
      outcome,
      decidedAt,
    }))
  if (!receipts.length) return
  try {
    const json = JSON.stringify(receipts)
    if (sessionStorage.getItem(receiptKey) !== json) sessionStorage.setItem(receiptKey, json)
  } catch {
    // 浏览器禁用存储时仍显示内存里的回执。
  }
}
