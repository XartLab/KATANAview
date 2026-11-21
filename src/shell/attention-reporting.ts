// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'
import { startAttentionReporting } from '../connections/attention-context'
import type { ConsoleController } from '../workspace/store'

// 把用户状态报给本机服务的注意力路由（决策记录 0057、#2209）：页面可见性、输入、窗口焦点在 connections/attention-context.ts 里折成状态，
// 这里只回答它问的那一件事：当前工作区里有焦点的格子，显示的是不是下单面板。

/** 只用到的那一点工作区形状（不引模型模块：它一路引到界面组件库，单测里没必要）。 */
export type FocusState = {
  workspace: {
    activeWorkspaceId: string
    workspaces: readonly {
      id: string
      layout: {
        focusedPaneId: string
        panes: readonly { id: string; widgets: readonly { kind: string }[]; activeWidgetIndex: number }[]
      }
    }[]
  }
}

export function orderTicketFocused(state: FocusState): boolean {
  const { workspaces, activeWorkspaceId } = state.workspace
  const layout = (workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0])?.layout
  const pane = layout?.panes.find((item) => item.id === layout.focusedPaneId)
  return pane?.widgets[pane.activeWidgetIndex]?.kind === 'orderTicket'
}

export function useAttentionReporting(controller: ConsoleController): void {
  useEffect(() => startAttentionReporting({ ordering: () => orderTicketFocused(controller.store.state) }), [controller])
}
