// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import type { PendingItem } from '../../workspace/proposals'
import { useEffect, useMemo, useState } from 'react'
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

/** 订阅三处待确认的版本，变了才重新合并读。 */
export function usePendingItems(controller: ConsoleController) {
  const proposals = useSelector(controller.proposals.store, (state) => state.version)
  const orders = useSelector(controller.execution.store, (state) => state.pending)
  const ledger = useSelector(controller.ledger.store, (state) => state.version)
  // 版本与订单列表是读的输入（读的是三个可变的 store），所以放进依赖。
  // oxlint-disable-next-line react/exhaustive-deps
  const current = useMemo(() => controller.pendingItems(), [controller, proposals, orders, ledger])
  const [saved] = useState(loadReceipts)
  const rows = useMemo(
    () =>
      [...current, ...saved.filter((row) => !current.some((item) => item.id === row.id))].sort(
        (a, b) => b.submittedAt - a.submittedAt,
      ),
    [current, saved],
  )
  useEffect(() => {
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
      sessionStorage.setItem(receiptKey, JSON.stringify(receipts))
    } catch {
      // 浏览器禁用存储时仍显示内存里的回执。
    }
  }, [rows])
  return rows
}
