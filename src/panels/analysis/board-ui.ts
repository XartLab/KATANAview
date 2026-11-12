// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 看板的界面状态（在不在编辑布局、组件库开没开、要往哪一格加页签、各格取到的数据描述的时刻）：工具条上的按钮与文头
// 和面板正文各在一处渲染，要共用它。
// 它只是这次会话里的界面状态，不进面板设置：进了设置会跟着工作区存、进撤销、进 Agent 日志，刷新后一开就停在编辑里。

export type BoardUi = {
  edit: boolean
  /** 组件库：关着是 null；开着时 into 是要叠进去的那一格的 id，没有就是新开一格。 */
  library: { into?: string } | null
  /** 各格取到的 A 股数据描述的最晚时刻（毫秒，BoardBody 汇总）；工具条上文头的交易日没选时按它写。没有是 null。 */
  dataTime: number | null
}

const IDLE: BoardUi = { edit: false, library: null, dataTime: null }
const states = new Map<string, BoardUi>()
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const boardUi = (instanceId: string): BoardUi => states.get(instanceId) ?? IDLE

export function setBoardUi(instanceId: string, patch: Partial<BoardUi>): void {
  const current = boardUi(instanceId)
  const next = { ...current, ...patch }
  if (next.edit === current.edit && next.library === current.library && next.dataTime === current.dataTime) return
  if (!next.edit && next.library === null && next.dataTime === null) states.delete(instanceId)
  else states.set(instanceId, next)
  for (const listener of listeners) listener()
}

export function useBoardUi(instanceId: string): BoardUi {
  return useSyncExternalStore(
    subscribe,
    () => boardUi(instanceId),
    () => IDLE,
  )
}
