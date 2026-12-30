// SPDX-License-Identifier: AGPL-3.0-only
// 右侧图标栏：照 TradingView 网页版的右栏，自选、提醒、对象树、新闻一下就到。已经开着就切过去，没开就开在右栏那一格。
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Bell, Layers, List, Newspaper } from 'lucide-react'
import { panelName } from '../panels/registry'
import type { ConsoleWorkspace } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'
import { tradeSides } from '../workspace/templates/trade-panes'
import { openPanel } from './workspace/pane-full-notice'
import '../styles/panel-rail.css'

const RAIL = [
  ['watchlist', List],
  ['alerts', Bell],
  ['objects', Layers],
  ['news', Newspaper],
] as const

export function showPanel(
  controller: ConsoleController,
  workspace: ConsoleWorkspace,
  kind: (typeof RAIL)[number][0],
): void {
  const { panes, focusedPaneId, maximizedPaneId } = workspace.layout
  const pane = panes.find((item) => item.widgets.some((widget) => widget.kind === kind))
  const target = pane?.id ?? tradeSides(workspace.layout).right[0] ?? focusedPaneId
  if (maximizedPaneId !== null && maximizedPaneId !== target) controller.maximizePane(workspace.id, maximizedPaneId)
  if (pane)
    controller.selectWidgetTab(
      workspace.id,
      pane.id,
      pane.widgets.findIndex((widget) => widget.kind === kind),
    )
  else if (openPanel(controller, workspace.id, target, kind).id === null) return
  // 右栏收起时，焦点落进去它才展开。
  controller.focusPane(workspace.id, target)
}

export function PanelRail({ controller, workspace }: { controller: ConsoleController; workspace: ConsoleWorkspace }) {
  const { t } = useLingui()
  return (
    <nav className="kc-panel-rail" aria-label={t`侧边面板`}>
      {RAIL.map(([kind, Icon]) => (
        <Button
          key={kind}
          variant="icon"
          size="icon"
          title={panelName(kind)}
          aria-label={panelName(kind)}
          aria-pressed={workspace.layout.panes.some((pane) => pane.widgets[pane.activeWidgetIndex]?.kind === kind)}
          onClick={() => showPanel(controller, workspace, kind)}
        >
          <Icon />
        </Button>
      ))}
    </nav>
  )
}
