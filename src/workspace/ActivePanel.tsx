// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useRef, useState } from 'react'
import { resolveSettings } from '../panels/kit/config'
import { DockLayout } from '../panels/kit/DockLayout'
import { settingsOpeners } from '../panels/kit/settings-opener'
import { sameConfig } from '../panels/kit/settings-model'
import { TemplatesDialog } from '../panels/kit/TemplatesDialog'
import { emptyBook } from '../panels/kit/templates'
import { PanelToolbar } from '../panels/kit/PanelToolbar'
import type { PanelContext, PanelInstance, ShellDialog } from '../panels/kit/types'
import { isBuilt, panelName, specFor } from '../panels/registry'
import { activeOpener, FocusReturnContext } from '../ui/focus-return'
import { drawingSyncOf, type ConsoleWorkspace } from './model'
import { PaneFrame, widgetLabel } from './PaneFrame'
import { PanelBoundary } from './PanelBoundary'
import type { ConsoleController } from './store'

const EMPTY_BOOK = emptyBook()

/** 活动面板：组装 PanelContext（UI 与 Agent 共用的 dispatch），渲染工具条、主体（右边按需停靠设置栏）和面板的对话框。主体出错只坏它自己（PanelBoundary）。 */
export function ActivePanel({
  workspace,
  widget,
  controller,
  openDialog,
  frame,
}: {
  workspace: ConsoleWorkspace
  widget: PanelInstance
  controller: ConsoleController
  openDialog: (dialog: ShellDialog) => void
  frame: Omit<Parameters<typeof PaneFrame>[0], 'toolbar' | 'children' | 'ctx'>
}) {
  const book = useSelector(controller.store, (state) => state.templates[widget.kind]) ?? EMPTY_BOOK
  const history = useSelector(controller.store, (state) => state.history[widget.id])
  // 设置栏开着、又是这个面板的：看哪一页（面板状态，走 panelAction，一次只开一个，见 store 的 settings 动作）。
  const dock = useSelector(controller.store, (state) =>
    state.settingsDock?.widgetId === widget.id ? state.settingsDock : null,
  )
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [panelDialog, setPanelDialog] = useState<{ name: string; params: unknown } | null>(null)
  // 面板自己的对话框关上以后焦点回到打开它的控件（#471）。
  const dialogOpener = useRef<HTMLElement | null>(null)
  const spec = specFor(widget.kind)
  const dispatch: PanelContext['dispatch'] = (action) => controller.panelAction(widget.id, action)
  const ctx: PanelContext = {
    instance: widget,
    workspaceId: workspace.id,
    spec,
    settings: resolveSettings(spec, widget.config.settings),
    market: workspace.market,
    sync: workspace.sync,
    drawingSync: drawingSyncOf(workspace),
    history: { undo: (history?.undo ?? 0) > 0, redo: (history?.redo ?? 0) > 0 },
    dispatch,
    ...settingsOpeners(dispatch),
    settingsDock: dock === null ? null : { target: dock.target, changed: !sameConfig(dock.snapshot, widget.config) },
    templates: book,
    openTemplates: () => setTemplatesOpen(true),
    openDialog: (dialog) =>
      openDialog(dialog.type === 'instruments' ? { ...dialog, widgetId: widget.id, symbol: widget.symbol } : dialog),
    openPanelDialog: (name, params) => {
      if (!spec.dialogs?.[name]) return
      // 从一个面板对话框里再开另一个（平仓确认里点别的）不改记录。
      if (panelDialog === null) dialogOpener.current = activeOpener()
      setPanelDialog({ name, params })
    },
  }
  const Body = spec.Body
  return (
    <>
      <PaneFrame
        {...frame}
        ctx={ctx}
        toolbar={spec.tools?.length ? <PanelToolbar ctx={ctx} /> : undefined}
        showsOwnTitle={spec.showsOwnTitle}
      >
        <DockLayout ctx={ctx} panelName={panelName(widget.kind)}>
          <PanelBoundary resetKey={widget}>
            <Body ctx={ctx} />
          </PanelBoundary>
        </DockLayout>
      </PaneFrame>
      {isBuilt(widget.kind) && (
        <TemplatesDialog ctx={ctx} title={widgetLabel(widget)} open={templatesOpen} onOpenChange={setTemplatesOpen} />
      )}
      <FocusReturnContext.Provider value={() => dialogOpener.current}>
        {Object.entries(spec.dialogs ?? {}).map(([name, Dialog]) => (
          <Dialog
            key={name}
            ctx={ctx}
            open={panelDialog?.name === name}
            params={panelDialog?.name === name ? panelDialog.params : undefined}
            onClose={() => setPanelDialog(null)}
          />
        ))}
      </FocusReturnContext.Provider>
    </>
  )
}
