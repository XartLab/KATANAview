// SPDX-License-Identifier: AGPL-3.0-only
import { createStore, useSelector } from '@tanstack/react-store'
import type { ExecutionResult } from '../../../execution/client'

// 图上交易操作的结果提示（#253）：拖线改价被拒、点 ✕ 没撤成、锁着不能下单，这些没有表单可以写原因，
// 在图例下面的交易条上写几秒（图表一张一份）。成功的操作图上自己就变了，不另提示；办成了但有一句该知道的（现货只卖了一部分）照样写。

export type TradeNote = { id: number; text: string }

const NOTE_MS = 6000
const notes = createStore<Record<string, TradeNote>>({})
let counter = 0

/** 一个结果（命令发给服务，等回答）：失败了把原因记给这张图；成功了清掉上一条。返回的 Promise 在记完以后落定，按钮用它置灰。 */
export async function noteResult(chart: string, pending: Promise<ExecutionResult>): Promise<void> {
  const result = await pending
  const text = result.ok ? result.notice : result.message
  if (text === undefined) return clearNote(chart)
  counter += 1
  const id = counter
  notes.setState((state) => ({ ...state, [chart]: { id, text } }))
  setTimeout(() => {
    if (notes.state[chart]?.id === id) clearNote(chart)
  }, NOTE_MS)
}

export function clearNote(chart: string): void {
  if (!(chart in notes.state)) return
  notes.setState((state) => {
    const { [chart]: _gone, ...rest } = state
    return rest
  })
}

export const useTradeNote = (chart: string): TradeNote | null => useSelector(notes, (state) => state[chart] ?? null)
