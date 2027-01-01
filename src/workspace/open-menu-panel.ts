// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelKind } from '../panels/catalog'
import type { Settings } from '../panels/kit/types'
import { accountTabs } from './account-pane'
import type { PaneId } from './model'
import type { ConsoleController } from './store'

// 仅处理人在菜单中点选的普通面板。指定了初始设置的专业视图、拖放布局和直接调用 addWidget 的工具仍按原种类新建。
export function openMenuPanel(
  controller: ConsoleController,
  workspaceId: string,
  paneId: PaneId,
  kind: PanelKind,
  settings?: Settings,
): string | null {
  if (kind === 'aliceSession' && (!settings || !Object.keys(settings).length)) return controller.openChat()
  if (kind === 'backtest' && (!settings || !Object.keys(settings).length))
    return controller.openBacktest(workspaceId, paneId)
  const tab = accountTabs[kind]
  if ((kind !== 'accounts' && typeof tab !== 'string') || (settings && Object.keys(settings).length > 0))
    return controller.addWidget(workspaceId, paneId, kind, settings)

  const layout = controller.store.state.workspace.workspaces.find((workspace) => workspace.id === workspaceId)?.layout
  if (!layout?.panes.some((pane) => pane.id === paneId)) return null
  // 与目录「已开」一致，按工作区的格子顺序选第一份。不动同名的独立专业面板。
  for (const pane of layout.panes) {
    const index = pane.widgets.findIndex((widget) => widget.kind === 'accounts')
    if (index < 0) continue
    const account = pane.widgets[index]
    if (tab) {
      if (!controller.panelAction(account.id, { type: 'set', key: 'accountTab', value: tab }).ok) return null
      if (
        account.config.settings.accountList === true &&
        !controller.panelAction(account.id, { type: 'set', key: 'accountList', value: false }).ok
      )
        return null
      // 全部账户只有仓位，点订单、交易、日志要回到单个账户
      if (
        tab !== 'positions' &&
        account.config.settings.allAccounts === true &&
        !controller.panelAction(account.id, { type: 'set', key: 'allAccounts', value: false }).ok
      )
        return null
    }
    if (layout.maximizedPaneId !== null && layout.maximizedPaneId !== pane.id)
      controller.maximizePane(workspaceId, layout.maximizedPaneId)
    controller.selectWidgetTab(workspaceId, pane.id, index)
    return account.id
  }
  return controller.addWidget(workspaceId, paneId, 'accounts', tab ? { accountTab: tab } : undefined)
}
