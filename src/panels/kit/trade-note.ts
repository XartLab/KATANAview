// SPDX-License-Identifier: AGPL-3.0-only
import { createStore, useSelector } from '@tanstack/react-store'
import type { ExecutionResult } from '../../execution/client'

// 图上交易操作的结果提示（#253）：拖线改价被拒、点 ✕ 没撤成、锁着不能下单，这些没有表单可以写原因，
// 在图例下面的交易条上写一行（图表一张一份）。成功的操作图上自己就变了，不另提示。
// 不按时间收（#1803）：单子没下成、没撤成，人必须看到；原来 6 秒自己消失，人一走神就漏了。留到下一次操作成功、下一条拒单换掉它，
// 或者人点 × 关掉。被拒的命令执行客户端另记一行日志，关掉以后日志面板里还查得到。

export type TradeNote = { id: number; text: string }

const notes = createStore<Record<string, TradeNote>>({})
let counter = 0

/** 一个结果（命令发给服务，等回答）：失败了把原因记给这张图；成功了清掉上一条。返回的 Promise 在记完以后落定，按钮用它置灰。 */
export async function noteResult(chart: string, pending: Promise<ExecutionResult>): Promise<void> {
  const result = await pending
  if (result.ok) return clearNote(chart)
  counter += 1
  const id = counter
  notes.setState((state) => ({ ...state, [chart]: { id, text: result.message } }))
}

export function clearNote(chart: string): void {
  if (!(chart in notes.state)) return
  notes.setState((state) => {
    const { [chart]: _gone, ...rest } = state
    return rest
  })
}

export const useTradeNote = (chart: string): TradeNote | null => useSelector(notes, (state) => state[chart] ?? null)
