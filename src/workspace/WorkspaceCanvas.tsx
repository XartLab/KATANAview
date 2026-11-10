// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { isHotkey } from '../hotkeys/match'
import { catalogFor } from '../panels/catalog'
import { resolveSettings } from '../panels/kit/config'
import { SettingsWindow } from '../panels/kit/SettingsWindow'
import { settingsOpeners } from '../panels/kit/settings-opener'
import { TemplatesDialog } from '../panels/kit/TemplatesDialog'
import { emptyBook } from '../panels/kit/templates'
import { PanelToolbar } from '../panels/kit/PanelToolbar'
import type { PanelContext, PanelInstance, ShellDialog } from '../panels/kit/types'
import { isBuilt, MENU_CATALOG, panelName, specFor } from '../panels/registry'
import { splitterTuning } from '../styles/motion'
import { activeOpener, FocusReturnContext } from '../ui/focus-return'
import {
  chartNeighbour,
  drawingSyncOf,
  MAX_PANES,
  MAX_WORKSPACES,
  type ConsoleWorkspace,
  type DockSide,
  type WorkspacePane,
} from './model'
import { PaneFrame, widgetLabel, type PaneFrameActions } from './PaneFrame'
import { PanelBoundary } from './PanelBoundary'
import { CloseConfirmDialog } from './CloseConfirmDialog'
import { useCloseConfirm } from './use-close-confirm'
import { clampSplitRatio, horizontalNeighbour, snapSplitRatio, type SplitNode } from './split-tree'
import type { ConsoleController } from './store'

/** 主区域的 id：「跳到主内容」链接的落点（shell/SkipLink）。 */
export const MAIN_ID = 'kc-main'
/** 主区比这窄（CSS 像素）时只显示聚焦的格子，上面换成格子标签页。 */
export const NARROW_WIDTH = 768
const GAP = splitterTuning.gapPx
const EMPTY_BOOK = emptyBook()
const NO_MARKS: readonly string[] = []
type SplitBranchNode = Extract<SplitNode, { kind: 'split' }>
type DragSource = { paneId: string; index: number }
type PointerDrag = { source: DragSource; pointerId: number; x: number; y: number; moved: boolean }

function minimumSpan(node: SplitNode, axis: 'row' | 'column'): number {
  if (node.kind === 'pane') return axis === 'row' ? splitterTuning.minWidthPx : splitterTuning.minHeightPx
  const first = minimumSpan(node.children[0], axis)
  const second = minimumSpan(node.children[1], axis)
  return node.axis === axis ? first + second + GAP : Math.max(first, second)
}

/** 读屏读的值：只念数字「50」不知道是哪一边，所以说明第一格占几成（WAI-ARIA 1.2 aria-valuetext，2026-10-22 读）。 */
const splitText = (row: boolean, value: number) => {
  const percent = Math.round(value * 100)
  return row ? t`左侧窗格占 ${percent}%` : t`上方窗格占 ${percent}%`
}

function SplitBranch({
  node,
  path,
  onResize,
  renderPane,
}: {
  node: SplitBranchNode
  path: number[]
  onResize: (ratio: number, path: number[]) => void
  renderPane: (id: string) => ReactNode
}) {
  const { t } = useLingui()
  const ref = useRef<HTMLDivElement>(null)
  const dragging = useRef<{ pointerId: number; ratio: number } | null>(null)
  const [span, setSpan] = useState(0)
  const row = node.axis === 'row'
  const firstMinimum = minimumSpan(node.children[0], node.axis)
  const secondMinimum = minimumSpan(node.children[1], node.axis)
  const bound = (value: number) => (span > 0 ? clampSplitRatio(value, span, firstMinimum, secondMinimum) : value)
  const ratio = bound(node.ratio)
  const tracks = (value: number) => `minmax(0, ${value}fr) ${GAP}px minmax(0, ${1 - value}fr)`
  const style: CSSProperties = row ? { gridTemplateColumns: tracks(ratio) } : { gridTemplateRows: tracks(ratio) }

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) =>
      setSpan((row ? entry.contentRect.width : entry.contentRect.height) - GAP),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [row])

  const preview = (value: number, divider: HTMLDivElement) => {
    if (!ref.current) return
    if (row) ref.current.style.gridTemplateColumns = tracks(value)
    else ref.current.style.gridTemplateRows = tracks(value)
    divider.setAttribute('aria-valuenow', String(Math.round(value * 100)))
    divider.setAttribute('aria-valuetext', splitText(row, value))
  }
  const fromPointer = (clientX: number, clientY: number) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return ratio
    const extent = (row ? rect.width : rect.height) - GAP
    const point = (row ? clientX - rect.left : clientY - rect.top) - GAP / 2
    return clampSplitRatio(
      snapSplitRatio(point / extent, extent, splitterTuning.snapThresholdPx),
      extent,
      firstMinimum,
      secondMinimum,
    )
  }
  const stop = (divider: HTMLDivElement, value: number) => {
    dragging.current = null
    ref.current?.classList.remove('is-resizing')
    preview(value, divider)
  }
  const render = (child: SplitNode, index: number) =>
    child.kind === 'pane' ? (
      renderPane(child.instanceId)
    ) : (
      <SplitBranch node={child} path={[...path, index]} onResize={onResize} renderPane={renderPane} />
    )

  return (
    <div ref={ref} className={`kc-split-branch kc-split-${node.axis}`} style={style}>
      <div className="kc-split-child">{render(node.children[0], 0)}</div>
      <div
        role="separator"
        tabIndex={0}
        className="kc-splitter"
        aria-label={row ? t`调整左右分割线` : t`调整上下分割线`}
        aria-orientation={row ? 'vertical' : 'horizontal'}
        aria-valuemin={Math.round(bound(0) * 100)}
        aria-valuemax={Math.round(bound(1) * 100)}
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuetext={splitText(row, ratio)}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
          dragging.current = { pointerId: event.pointerId, ratio }
          ref.current?.classList.add('is-resizing')
        }}
        onPointerMove={(event) => {
          if (dragging.current?.pointerId !== event.pointerId) return
          dragging.current.ratio = fromPointer(event.clientX, event.clientY)
          preview(dragging.current.ratio, event.currentTarget)
        }}
        onPointerUp={(event) => {
          if (dragging.current?.pointerId !== event.pointerId) return
          const next = fromPointer(event.clientX, event.clientY)
          event.currentTarget.releasePointerCapture(event.pointerId)
          stop(event.currentTarget, next)
          onResize(next, path)
        }}
        onLostPointerCapture={(event) => {
          if (dragging.current) stop(event.currentTarget, ratio)
        }}
        onPointerCancel={(event) => stop(event.currentTarget, ratio)}
        onDoubleClick={() => onResize(bound(node.defaultRatio), path)}
        onKeyDown={(event) => {
          // Enter 恢复默认位置，等价于双击。方向键、Home、End 与 role=separator 的 aria-value* 照 WAI-ARIA APG 的 Window Splitter 模式
          // （2026-10-22 读自 w3.org/WAI/ARIA/apg/patterns/windowsplitter/）；APG 里 Enter 是折叠 / 还原一侧，我们没有折叠，改作恢复默认。
          if (event.key === 'Enter') {
            event.preventDefault()
            onResize(bound(node.defaultRatio), path)
            return
          }
          const sign = row
            ? event.key === 'ArrowRight'
              ? 1
              : event.key === 'ArrowLeft'
                ? -1
                : 0
            : event.key === 'ArrowDown'
              ? 1
              : event.key === 'ArrowUp'
                ? -1
                : 0
          if (!sign && event.key !== 'Home' && event.key !== 'End') return
          event.preventDefault()
          const step = event.shiftKey ? splitterTuning.keyboardFastStepPx : splitterTuning.keyboardStepPx
          onResize(
            bound(event.key === 'Home' ? 0 : event.key === 'End' ? 1 : ratio + (sign * step) / Math.max(span, 1)),
            path,
          )
        }}
      >
        <span className="kc-splitter-grip" />
      </div>
      <div className="kc-split-child">{render(node.children[1], 1)}</div>
    </div>
  )
}

export function dockSideAt(x: number, y: number, width: number, height: number): DockSide {
  const edgeX = Math.min(90, width * 0.25)
  const edgeY = Math.min(90, height * 0.25)
  if (x < edgeX) return 'left'
  if (x > width - edgeX) return 'right'
  if (y < edgeY) return 'top'
  if (y > height - edgeY) return 'bottom'
  return 'center'
}

/** 活动面板：组装 PanelContext（UI 与 Agent 共用的 dispatch），渲染工具条、主体、设置窗和面板的对话框。主体出错只坏它自己（PanelBoundary）。 */
function ActivePanel({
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
  frame: Omit<Parameters<typeof PaneFrame>[0], 'toolbar' | 'children'>
}) {
  const book = useSelector(controller.store, (state) => state.templates[widget.kind]) ?? EMPTY_BOOK
  const history = useSelector(controller.store, (state) => state.history[widget.id])
  // 设置栏开着、又是这个面板的：看哪一页（面板状态，走 panelAction，一次只开一个，见 store 的 settings 动作）。
  const dockTarget = useSelector(controller.store, (state) =>
    state.settingsWindow?.widgetId === widget.id ? state.settingsWindow.target : null,
  )
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [panelDialog, setPanelDialog] = useState<{ name: string; params: unknown } | null>(null)
  // 面板自己的对话框关上以后焦点回到打开它的控件（#471）。
  const dialogOpener = useRef<HTMLElement | null>(null)
  // 设置窗关上后没有入口可还焦点时落在这里。
  const main = useRef<HTMLDivElement>(null)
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
    settingsWindow: dockTarget === null ? null : { target: dockTarget },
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
    clone: frame.canClone ? frame.actions.onClone : null,
  }
  const Body = spec.Body
  return (
    <>
      <PaneFrame {...frame} toolbar={spec.tools?.length ? <PanelToolbar ctx={ctx} /> : undefined}>
        <div ref={main} className="kc-panel-main" tabIndex={-1}>
          <PanelBoundary resetKey={widget}>
            <Body ctx={ctx} />
          </PanelBoundary>
        </div>
      </PaneFrame>
      {dockTarget !== null && (
        <SettingsWindow ctx={ctx} panelName={panelName(widget.kind)} returnFocus={() => main.current} />
      )}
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

export function WorkspaceCanvas({
  workspace,
  controller,
  onOpenWorkspace,
  openDialog,
}: {
  workspace: ConsoleWorkspace
  controller: ConsoleController
  onOpenWorkspace: (id: string, newWindow: boolean) => void
  openDialog: (dialog: ShellDialog) => void
}) {
  const { t } = useLingui()
  const pointerDrag = useRef<PointerDrag | null>(null)
  // 关改过的面板先问一声（#750）；关闭其他、关闭所有只问一次。
  const closing = useCloseConfirm(controller)
  const suppressClick = useRef(false)
  const [dropTarget, setDropTarget] = useState<{ paneId: string; side: DockSide } | null>(null)
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < NARROW_WIDTH)
  const mainRef = useRef<HTMLElement>(null)
  const workspaceCount = useSelector(controller.store, (state) => state.workspace.workspaces.length)
  // 试穿中 Agent 新加或改过的面板（决策记录 0037）：所在的格子带标记。
  const marked = useSelector(controller.store, (state) => state.trial?.marked ?? NO_MARKS)
  const { layout } = workspace
  const catalog = catalogFor(workspace.market, MENU_CATALOG)

  useEffect(() => {
    const element = mainRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < NARROW_WIDTH))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // 换了工作区，拖到一半的落点作废：跟上一次的工作区比，在渲染时调整（拖动本身记在 ref 里，提交之后清）。
  const [dropFor, setDropFor] = useState(workspace.id)
  if (workspace.id !== dropFor) {
    setDropFor(workspace.id)
    setDropTarget(null)
  }
  useEffect(() => {
    pointerDrag.current = null
  }, [workspace.id])

  const visiblePaneId = layout.maximizedPaneId ?? (narrow ? layout.focusedPaneId : null)
  const targetAt = (clientX: number, clientY: number) => {
    const element = document.elementFromPoint(clientX, clientY)
    const target = element?.closest<HTMLElement>('[data-pane-id]')
    if (!target) return null
    const tab = element?.closest<HTMLElement>('.kc-widget-tab')
    const rect = target.getBoundingClientRect()
    return {
      paneId: target.dataset.paneId!,
      side: tab ? ('center' as const) : dockSideAt(clientX - rect.left, clientY - rect.top, rect.width, rect.height),
      index: tab ? Array.from(tab.parentElement!.children).indexOf(tab) : undefined,
    }
  }

  const renderPane = (id: string) => {
    const pane = layout.panes.find((item) => item.id === id)
    if (!pane) return null
    const widget = pane.widgets[pane.activeWidgetIndex] ?? null
    const dock = dropTarget?.paneId === id ? dropTarget.side : null
    const actions: PaneFrameActions = {
      onFocus: () => controller.focusPane(workspace.id, id),
      onChoose: (kind, settings) => controller.addWidget(workspace.id, id, kind, settings),
      onSelectTab: (index) => controller.selectWidgetTab(workspace.id, id, index),
      onCloseTab: (index, focusAfter) =>
        closing.request(
          'panels',
          pane.widgets.slice(index, index + 1),
          () => controller.closeWidgetTab(workspace.id, id, index),
          focusAfter,
        ),
      onMaximize: () => controller.maximizePane(workspace.id, id),
      onClose: (focusAfter) =>
        pane.widgets.length > 1
          ? closing.request(
              'panels',
              pane.widgets.slice(pane.activeWidgetIndex, pane.activeWidgetIndex + 1),
              () => controller.closeWidgetTab(workspace.id, id, pane.activeWidgetIndex),
              focusAfter,
            )
          : closing.request('panels', pane.widgets, () => controller.closePane(workspace.id, id)),
      onRename: (name) => {
        if (widget) controller.panelAction(widget.id, { type: 'rename', title: name })
      },
      onReplace: (kind, settings) => controller.replaceWidget(workspace.id, id, kind, settings),
      onClone: () => controller.cloneWidget(workspace.id, id),
      onMove: (direction) => controller.movePane(workspace.id, id, direction),
      onOpen: (newWindow) => {
        const nextId = `ws-${crypto.randomUUID()}`
        if (controller.copyWidgetToWorkspace(workspace.id, id, nextId)) onOpenWorkspace(nextId, newWindow)
      },
      onCloseOthers: () =>
        closing.request(
          'panels',
          layout.panes.filter((item) => item.id !== id).flatMap((item) => item.widgets),
          () => controller.closeOtherPanes(workspace.id, id),
        ),
      onCloseAll: () =>
        closing.request(
          'panels',
          layout.panes.flatMap((item) => item.widgets),
          () => controller.closeAllPanes(workspace.id, id),
        ),
      onVerify: () => {
        if (widget) controller.verifyAgentWork(widget.id)
      },
    }
    const frame = {
      widgets: pane.widgets,
      activeWidgetIndex: pane.activeWidgetIndex,
      position: layout.panes.indexOf(pane) + 1,
      catalog,
      focused: layout.focusedPaneId === id,
      maximized: layout.maximizedPaneId === id,
      canMaximize: layout.panes.length > 1 && !narrow,
      canClose: layout.panes.length > 1 || widget !== null,
      canClone: layout.panes.length < MAX_PANES,
      canMoveLeft: horizontalNeighbour(layout.tree, id, 'left') !== null,
      canMoveRight: horizontalNeighbour(layout.tree, id, 'right') !== null,
      canOpen: workspaceCount < MAX_WORKSPACES,
      hasOtherPanes: layout.panes.length > 1,
      trial: pane.widgets.some((item) => marked.includes(item.id)),
      actions,
    }
    return (
      <div
        key={id}
        className={`kc-pane-slot${visiblePaneId === id ? ' is-expanded' : ''}`}
        data-pane-id={id}
        onPointerDownCapture={(event) => {
          // 拖动面板头的空白处或格子底部的 Tab，可以把面板合并进别的格子或停靠到边上。
          if (event.button !== 0 || !pane.widgets.length) return
          const element = event.target as HTMLElement
          const tab = element.closest<HTMLElement>('.kc-widget-tab')
          const header = element.closest('.kc-panel-header')
          if (
            (!tab && !header) ||
            element.closest('button,input,select,textarea,[role="button"],.kc-tool-slot,.kc-widget-tab-close')
          )
            return
          const index = tab ? Array.from(tab.parentElement!.children).indexOf(tab) : pane.activeWidgetIndex
          pointerDrag.current = {
            source: { paneId: id, index },
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            moved: false,
          }
        }}
        onPointerMove={(event) => {
          const drag = pointerDrag.current
          if (!drag || event.pointerId !== drag.pointerId) return
          if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return
          if (!drag.moved) event.currentTarget.setPointerCapture(event.pointerId)
          drag.moved = true
          const target = targetAt(event.clientX, event.clientY)
          setDropTarget(target ? { paneId: target.paneId, side: target.side } : null)
        }}
        onPointerUp={(event) => {
          const drag = pointerDrag.current
          pointerDrag.current = null
          if (!drag || event.pointerId !== drag.pointerId) return
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
          setDropTarget(null)
          if (!drag.moved) {
            if ((event.target as HTMLElement).closest('.kc-widget-tab'))
              controller.selectWidgetTab(workspace.id, id, drag.source.index)
            return
          }
          suppressClick.current = true
          const target = targetAt(event.clientX, event.clientY)
          if (target)
            controller.dockWidget(
              workspace.id,
              drag.source.paneId,
              drag.source.index,
              target.paneId,
              target.side,
              target.index,
            )
        }}
        onPointerCancel={() => {
          pointerDrag.current = null
          setDropTarget(null)
        }}
        onLostPointerCapture={() => {
          if (pointerDrag.current?.moved) {
            pointerDrag.current = null
            setDropTarget(null)
          }
        }}
        onClickCapture={(event) => {
          if (suppressClick.current) {
            suppressClick.current = false
            event.preventDefault()
            event.stopPropagation()
          }
        }}
      >
        {widget ? (
          <ActivePanel
            key={widget.id}
            workspace={workspace}
            widget={widget}
            controller={controller}
            openDialog={openDialog}
            frame={frame}
          />
        ) : (
          <PaneFrame {...frame} />
        )}
        {dock && (
          <div className={`kc-dock-preview kc-dock-${dock}`} aria-hidden="true">
            <span>
              {dock === 'center'
                ? t`合并为标签`
                : dock === 'left'
                  ? t`停靠到左侧`
                  : dock === 'right'
                    ? t`停靠到右侧`
                    : dock === 'top'
                      ? t`停靠到上方`
                      : t`停靠到下方`}
            </span>
          </div>
        )}
      </div>
    )
  }

  /**
   * Tab / Shift+Tab 在图之间切当前图（#706，键在快捷键表的 chart.nextChart / chart.previousChart）：只在焦点就在某张图的绘图区上
   * （不是图里的按钮、输入框）、只看得见多格（没最大化、不是窄屏单格）、而且那个方向还有图时才拦，切过去的那格成焦点窗格（角标跟着走），
   * 焦点落到它的绘图区。其余情况一律不拦，Tab 照常走浏览器的焦点顺序，键盘不会被困在图里（WCAG 2.1.2）。
   */
  const onChartTab = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || visiblePaneId !== null) return
    const direction = isHotkey(event, 'chart.nextChart')
      ? 'next'
      : isHotkey(event, 'chart.previousChart')
        ? 'previous'
        : null
    const plot = event.target as HTMLElement
    if (direction === null || !plot.classList.contains('kc-chart-plot')) return
    const paneId = plot.closest<HTMLElement>('[data-pane-id]')?.dataset.paneId
    const target = paneId ? chartNeighbour(layout, paneId, direction) : null
    if (target === null) return
    event.preventDefault()
    controller.focusPane(workspace.id, target)
    mainRef.current?.querySelector<HTMLElement>(`[data-pane-id="${target}"] .kc-chart-plot`)?.focus()
  }

  const paneLabel = (pane: WorkspacePane) =>
    pane.widgets[pane.activeWidgetIndex] ? panelName(pane.widgets[pane.activeWidgetIndex].kind) : t`空白区域`
  return (
    <main ref={mainRef} id={MAIN_ID} tabIndex={-1} className="kc-main" onKeyDown={onChartTab}>
      {narrow && layout.panes.length > 1 && (
        <nav className="kc-mobile-pane-tabs" aria-label={t`工作区区域`}>
          {layout.panes.map((pane) => (
            <button
              type="button"
              key={pane.id}
              aria-current={layout.focusedPaneId === pane.id ? 'page' : undefined}
              onClick={() => controller.focusPane(workspace.id, pane.id)}
            >
              {paneLabel(pane)}
            </button>
          ))}
        </nav>
      )}
      <div className={`kc-workspace-canvas${visiblePaneId ? ' is-single-pane' : ''}`}>
        {layout.tree.kind === 'pane' ? (
          renderPane(layout.tree.instanceId)
        ) : (
          <SplitBranch
            key={workspace.id}
            node={layout.tree}
            path={[]}
            onResize={(ratio, path) => controller.resizeWorkspace(workspace.id, ratio, path)}
            renderPane={renderPane}
          />
        )}
      </div>
      <CloseConfirmDialog request={closing.pending} onCancel={closing.cancel} onConfirm={closing.confirm} />
    </main>
  )
}
