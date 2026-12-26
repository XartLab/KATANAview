// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 看板的界面状态（在不在编辑布局、组件库开没开、要往哪一格加页签）：工具条上的按钮和面板正文各在一处渲染，要共用它。
// 它只是这次会话里的界面状态，不进面板设置：进了设置会跟着工作区存、进撤销、进 Agent 日志，刷新后一开就停在编辑里。

export type BoardUi = {
  edit: boolean
  /** 组件库：关着是 null；开着时 into 是要叠进去的那一格的 id，没有就是新开一格。 */
  library: { into?: string } | null
  /** 股票栏里点的是哪只票（#3124）；没点过是 null，窗口够宽时栏里默认放那天板数最高的一只。 */
  stock: string | null
  /** 人把股票栏收起来了：点下一只票再出来。 */
  railClosed: boolean
  /** 刚换成新版面：换之前存着的布局，点「撤销」放回去；没换过、撤销了是 null。 */
  replaced: string | null
}

const IDLE: BoardUi = { edit: false, library: null, stock: null, railClosed: false, replaced: null }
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
  const next = { ...boardUi(instanceId), ...patch }
  if (!next.edit && next.library === null && next.stock === null && !next.railClosed && next.replaced === null)
    states.delete(instanceId)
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
