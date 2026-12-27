// SPDX-License-Identifier: AGPL-3.0-only
import { preloadBody } from '../panels/kit/lazy-body'
import { specFor } from '../panels/registry'
import type { ConsoleWorkspace } from './model'

/** 只取将显示的页签。预取不申请工作区锁，也不读取或修改账户。 */
export function preloadPanels(workspace: ConsoleWorkspace) {
  const { panes, maximizedPaneId } = workspace.layout
  for (const pane of panes) {
    if (maximizedPaneId && pane.id !== maximizedPaneId) continue
    const widget = pane.widgets[pane.activeWidgetIndex]
    if (widget) void preloadBody(specFor(widget.kind).Body)
    if (widget?.kind === 'chart') void preloadBody(specFor('editor').Body)
  }
}
