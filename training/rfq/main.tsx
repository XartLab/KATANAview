// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { useSelector } from '@tanstack/react-store'
import { WorkspaceTabs } from '@katana-ui/react/blocks'
import { createRoot } from 'react-dom/client'
import { i18n } from '../../src/i18n/i18n'
import { PanelHostContext } from '../../src/panels/kit/host'
import { SkipLink } from '../../src/shell/SkipLink'
import { Button } from '../../src/ui/Button'
import {
  activeWorkspace,
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
} from '../../src/workspace/model'
import { WorkspaceCanvas } from '../../src/workspace/pane/WorkspaceCanvas'
import { scriptPanel } from '../../src/workspace/script-panel'
import { createConsoleController } from '../../src/workspace/store'
import '@katana-ui/tokens/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '../../src/styles/shell.css'
import '../../src/styles/panel.css'
import '../../src/styles/symbol.css'
import '../../src/styles/top-menu.css'
import '../../src/styles/graphite.css'
import '@katana-ui/react/ui.css'

// 与 e2e/harness 一样挂真实控制器和面板宿主，训练布局只留在内存，不读取个人工作区或本机连接。
const memory = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
const controller = createConsoleController({
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => {
    memory.set(key, value)
  },
})
const host = { ...controller, showScriptPanel: scriptPanel(controller) }

function openRfq() {
  const { id, layout } = controller.activeWorkspace()
  const panel = controller.addWidget(id, layout.focusedPaneId, 'extensionWidget')
  if (panel)
    controller.panelAction(panel, {
      type: 'rename',
      title: i18n._(/*i18n*/ { id: 'training.rfq.title', message: '多方询价' }),
    })
}

const initial = controller.activeWorkspace()
controller.closePane(initial.id, initial.layout.panes[1].id)
controller.renameWorkspaceTab(
  initial.id,
  i18n._(/*i18n*/ { id: 'training.rfq.workspace', message: '现货交易 · 隔离演练' }),
)
openRfq()
controller.addWidget(initial.id, initial.layout.panes[0].id, 'logs')
controller.selectWidgetTab(initial.id, initial.layout.panes[0].id, 0)

function TrainingWorkspace() {
  const state = useSelector(controller.store, (value) => value.workspace)
  const workspace = activeWorkspace(state)
  return (
    <div className="console-mode kc-app kc-dock-board" data-testid="rfq-workspace">
      <SkipLink />
      <header className="kc-topbar">
        <WorkspaceTabs
          workspaces={state.workspaces}
          activeId={workspace.id}
          onSelect={controller.activateWorkspace}
          onReorder={controller.reorderWorkspaceTabs}
          label={i18n._(/*i18n*/ { id: 'training.rfq.workspaceLabel', message: '工作区' })}
          labels={{ more: i18n._(/*i18n*/ { id: 'training.rfq.more', message: '更多工作区' }) }}
        />
        <Button size="sm" onClick={openRfq}>
          {i18n._(/*i18n*/ { id: 'training.rfq.add', message: '新增询价面板' })}
        </Button>
      </header>
      <WorkspaceCanvas
        workspace={workspace}
        controller={controller}
        onOpenWorkspace={controller.activateWorkspace}
        openDialog={() => {}}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <I18nProvider i18n={i18n}>
    <PanelHostContext value={host}>
      <TrainingWorkspace />
    </PanelHostContext>
  </I18nProvider>,
)
