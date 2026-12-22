// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from '../panels/kit/types'
import type { ConsoleWorkspace } from './model'

/**
 * 工作区里「现在在看的品种」：建提醒这类要一个品种、发起的面板自己又没有品种（运行中心）时用。
 * 先取发起的面板自己的；没有就取各格的活动面板，焦点所在的格排最前；都没有是 null。
 */
export function currentSymbol(workspace: ConsoleWorkspace, from: PanelInstance): string | null {
  if (from.symbol) return from.symbol
  const { panes, focusedPaneId } = workspace.layout
  const ordered = [...panes].sort((a, b) => Number(b.id === focusedPaneId) - Number(a.id === focusedPaneId))
  for (const pane of ordered) {
    const symbol = pane.widgets[pane.activeWidgetIndex]?.symbol
    if (symbol) return symbol
  }
  return null
}
