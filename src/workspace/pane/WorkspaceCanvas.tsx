// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { animate } from 'motion/react'
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useCallback,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { Splitter } from '@katana-ui/react'
import { openMenuPanel } from '../open-menu-panel'
import { currentSymbol } from '../current-symbol'
import { currentPlatform, isHotkey } from '../../hotkeys/match'
import { dragSnapshot } from '../../panels/kit/agent-drag-source'
import { panelReference } from '../../panels/kit/ask-agent'
import { trackChatRefDrag } from './chat-ref-drag'
import { usePackCatalog } from '../../panels/pack-catalog'
import type { CatalogItem } from '../../panels/catalog'
import {
  CatalogHostContext,
  createCatalogHostStore,
  type CatalogHost,
  type CatalogHostStore,
} from '../../panels/catalog-host'
import { catalogSettings } from '../../panels/catalog-settings'
import { openPanels } from '../../panels/catalog-view'
import { resolveSettings } from '../../panels/kit/config'
import { BookDockSlot } from '../../panels/order-book/book-dock-slot'
import { DockBook } from './DockBook'
import { DockLayout } from '../../panels/kit/DockLayout'
import { settingsOpeners } from '../../panels/kit/settings/settings-opener'
import { sameConfig } from '../../panels/kit/settings/settings-model'
import { TemplatesDialog } from '../../panels/kit/settings/TemplatesDialog'
import { emptyBook } from '../../panels/kit/settings/templates'
import { LinkMainContext } from '../../panels/kit/link-main'
import { PanelToolbar } from '../../panels/kit/toolbar/PanelToolbar'
import type { PanelContext, PanelInstance, ShellDialog } from '../../panels/kit/types'
import { isBuilt, MENU_CATALOG, panelName, specFor } from '../../panels/registry'
import { splitterTuning } from '../../styles/motion'
import { activeOpener, FocusReturnContext } from '../../ui/focus-return'
import { LoadingBoundary } from '../../ui/LoadingBoundary'
import { DialogLoading } from './DialogLoading'
import {
  canMergePane,
  chartNeighbour,
  drawingSyncOf,
  MAX_PANES,
  MAX_WORKSPACES,
  type ConsoleWorkspace,
  type PaneId,
  type WorkspacePane,
} from '../model'
import { createDragStore, dragOrigin, trackPaneDrag } from './pane-drag'
import { togglePaneFullscreen, useFullscreen } from './pane-fullscreen'
import { placeNewPanel } from '../templates/catalog-drop'
import { PaneDropOverlay } from './PaneDropOverlay'
import { usePackTools } from '../../analysis/pack-tools'
import { linkMainOf } from '../link-main-panels'
import { FloatingPane } from './FloatingPane'
import { PaneFrame, widgetLabel, type PaneFrameActions } from './PaneFrame'
import { PanelBoundary } from './PanelBoundary'
import { CloseConfirmDialog } from '../close/CloseConfirmDialog'
import { useCloseConfirm } from '../close/use-close-confirm'
import { gentle } from '../../styles/motion'
import { usePaneFlip } from './use-pane-flip'
import { byDirection, clampSplitRatio, minimumSpan, paneNeighbour, splitLeaves, type SplitNode } from './split-tree'
import type { ConsoleController } from '../store'

/** 主区域的 id：「跳到主内容」链接的落点（shell/SkipLink）。 */
export const MAIN_ID = 'kc-main'
/** 主区比这窄（CSS 像素）时只显示聚焦的格子，上面换成格子标签页。 */
export const NARROW_WIDTH = 768
/** 主区至少这么宽才把图表工具条并进顶栏：工具条要 480（shell/fit-topbar.ts），右侧的工作区与状态按钮约 600。 */
const LIFT_WIDTH = 1200
const GAP = splitterTuning.gapPx
const EMPTY_BOOK = emptyBook()
const NO_MARKS: readonly string[] = []
type SplitBranchNode = Extract<SplitNode, { kind: 'split' }>

/** 读屏读的值：只念数字「50」不知道是哪一边，所以说明第一格占几成（WAI-ARIA 1.2 aria-valuetext，2026-10-22 读）。 */
const splitText = (row: boolean, value: number) => {
  const percent = Math.round(value * 100)
  return row ? t`左侧窗格占 ${percent}%` : t`上方窗格占 ${percent}%`
}

function SplitBranch({
  node,
  hiddenPanes,
  path,
  onResize,
  renderPane,
}: {
  node: SplitBranchNode
  hiddenPanes: readonly PaneId[]
  path: number[]
  onResize: (ratio: number, path: number[]) => void
  renderPane: (id: string) => ReactNode
}) {
  const { t } = useLingui()
  const ref = useRef<HTMLDivElement>(null)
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

  const preview = (value: number) => {
    if (!ref.current) return
    if (row) ref.current.style.gridTemplateColumns = tracks(value)
    else ref.current.style.gridTemplateRows = tracks(value)
  }
  const hidden = (child: SplitNode) =>
    hiddenPanes.length > 0 && splitLeaves(child).every((id) => hiddenPanes.includes(id))
  const render = (child: SplitNode, index: number) =>
    child.kind === 'pane' ? (
      renderPane(child.instanceId)
    ) : (
      <SplitBranch
        node={child}
        hiddenPanes={hiddenPanes}
        path={[...path, index]}
        onResize={onResize}
        renderPane={renderPane}
      />
    )

  return (
    <div
      ref={ref}
      className={`kc-split-branch kc-split-${node.axis}`}
      data-default-split={node.ratio === node.defaultRatio || undefined}
      style={style}
    >
      <div className="kc-split-child" hidden={hidden(node.children[0])}>
        {render(node.children[0], 0)}
      </div>
      <Splitter
        axis={node.axis}
        ratio={ratio}
        defaultRatio={node.defaultRatio}
        minFirst={firstMinimum}
        minSecond={secondMinimum}
        snapThresholdPx={splitterTuning.snapThresholdPx}
        keyStepPx={splitterTuning.keyboardStepPx}
        fastStepPx={splitterTuning.keyboardFastStepPx}
        onPreview={preview}
        onChange={(value) => onResize(value, path)}
        onDraggingChange={(dragging) => ref.current?.classList.toggle('is-resizing', dragging)}
        label={row ? t`调整左右分割线` : t`调整上下分割线`}
        valueText={(value) => splitText(row, value)}
        className="kc-splitter"
        gripClassName="kc-splitter-grip"
      />
      <div className="kc-split-child" hidden={hidden(node.children[1])}>
        {render(node.children[1], 1)}
      </div>
    </div>
  )
}

/** 活动面板：组装 PanelContext（UI 与 Agent 共用的 dispatch），渲染工具条、主体（右边按需停靠设置栏）和面板的对话框。主体出错只坏它自己（PanelBoundary）。 */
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
  const fullscreen = useFullscreen()
  // 退出全屏是之后才发生的事，那时要读最新的「这一格是不是最大化着」，不是点下去那一刻的。
  const maximizedNow = useRef(frame.maximized)
  useEffect(() => {
    maximizedNow.current = frame.maximized
  })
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
    openDialog: (dialog) => {
      if (dialog.type === 'help') return void controller.openHelp(dialog.address)
      if (dialog.type === 'instruments') return openDialog({ ...dialog, widgetId: widget.id, symbol: widget.symbol })
      // 建提醒没带品种（运行中心这类自己没有品种的面板）：用工作区里在看的品种；一个都没有就先开品种搜索。
      if (dialog.type === 'alert' && !dialog.id && !dialog.symbol) {
        const symbol = currentSymbol(workspace, widget)
        return openDialog(symbol ? { ...dialog, symbol } : { type: 'instruments' })
      }
      openDialog(dialog)
    },
    openPanelDialog: (name, params) => {
      if (!spec.dialogs?.[name]) return
      // 从一个面板对话框里再开另一个（平仓确认里点别的）不改记录。
      if (panelDialog === null) dialogOpener.current = activeOpener()
      setPanelDialog({ name, params })
    },
    pane: {
      fullscreen,
      toggleFullscreen: () =>
        togglePaneFullscreen({
          maximized: () => maximizedNow.current,
          canMaximize: frame.canMaximize,
          toggleMaximize: frame.actions.onMaximize,
        }),
    },
  }
  const Body = spec.Body
  // 按需加载的对话框第一次打开以后一直挂着（关闭动画、再次打开都要它在）。
  const [openedDialogs, setOpenedDialogs] = useState<ReadonlySet<string>>(new Set())
  if (panelDialog && !openedDialogs.has(panelDialog.name))
    setOpenedDialogs(new Set(openedDialogs).add(panelDialog.name))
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
            <LoadingBoundary what={widgetLabel(widget)} fill>
              {widget.kind === 'orderBook' ? (
                <BookDockSlot.Provider
                  value={<DockBook controller={controller} ws={workspace.id} bookId={widget.id} />}
                >
                  <Body ctx={ctx} />
                </BookDockSlot.Provider>
              ) : (
                <Body ctx={ctx} />
              )}
            </LoadingBoundary>
          </PanelBoundary>
        </DockLayout>
      </PaneFrame>
      {isBuilt(widget.kind) && (
        <TemplatesDialog ctx={ctx} title={widgetLabel(widget)} open={templatesOpen} onOpenChange={setTemplatesOpen} />
      )}
      <FocusReturnContext.Provider value={() => dialogOpener.current}>
        {Object.entries(spec.dialogs ?? {}).map(([name, Dialog]) =>
          'deferred' in Dialog && panelDialog?.name !== name && !openedDialogs.has(name) ? null : (
            <Suspense key={name} fallback={<DialogLoading what={widgetLabel(widget)} />}>
              <Dialog
                ctx={ctx}
                open={panelDialog?.name === name}
                params={panelDialog?.name === name ? panelDialog.params : undefined}
                onClose={() => setPanelDialog(null)}
              />
            </Suspense>
          ),
        )}
      </FocusReturnContext.Provider>
    </>
  )
}

export function WorkspaceCanvas({
  workspace,
  controller,
  onOpenWorkspace,
  openDialog,
  catalogHost,
  hiddenPanes = [],
  rememberScene,
  tradingDesk = false,
  embedded = false,
  toolbarHost = null,
}: {
  workspace: ConsoleWorkspace
  controller: ConsoleController
  onOpenWorkspace: (id: string, newWindow: boolean) => void
  openDialog: (dialog: ShellDialog) => void
  /** 面板目录要的工作区现状写到这里（#2280）：外壳建好、顶栏的「+」也读它；不给就只给画布里的目录用。 */
  catalogHost?: CatalogHostStore
  /** 收起交易侧栏时只隐藏格子，保留页签状态、订阅和分割比例。 */
  hiddenPanes?: readonly PaneId[]
  rememberScene?: (id: string, ids: string) => { id: string; ids: string } | null
  tradingDesk?: boolean
  /** 顶栏的工具条位置：工作区里只有一张图时，图的工具条画到这里。 */
  toolbarHost?: HTMLElement | null
  /** 同页嵌入多个工作区时由宿主提供主区域和跳转目标。 */
  embedded?: boolean
}) {
  const { t } = useLingui()
  // 拖面板标题重排布局（#1840）：拖动状态在这个小 store 里，只有 PaneDropOverlay 订阅；落下去后各格子用 FLIP 滑到新位置。
  const [dragStore] = useState(createDragStore)
  const stopDrag = useRef<(() => void) | null>(null)
  // 关改过的面板先问一声（#750）；关闭其他、关闭所有只问一次。
  const closing = useCloseConfirm(controller)
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < NARROW_WIDTH)
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.innerWidth >= LIFT_WIDTH)
  const mainRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const [ownHost] = useState(createCatalogHostStore)
  const hostStore = catalogHost ?? ownHost
  const workspaceCount = useSelector(controller.store, (state) => state.workspace.workspaces.length)
  // 试穿中 Agent 新加或改过的面板（决策记录 0037）：所在的格子带标记。
  const marked = useSelector(controller.store, (state) => state.trial?.marked ?? NO_MARKS)
  // 看不见的页签上记着的事（#2291）：格子把灯画在对应的页签上。
  const tabMarks = useSelector(controller.store, (state) => state.attention)
  const { layout } = workspace
  const userPages = useSelector(controller.store, (state) => state.prefs.userPages)
  const catalog = usePackCatalog(MENU_CATALOG, userPages)

  useEffect(() => {
    const element = mainRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      setNarrow(entry.contentRect.width < NARROW_WIDTH)
      setWide(entry.contentRect.width >= LIFT_WIDTH)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // 换了工作区或卸载，拖到一半的作废。
  useEffect(() => () => stopDrag.current?.(), [workspace.id])

  const visiblePaneId = layout.maximizedPaneId ?? (narrow ? layout.focusedPaneId : null)
  const flip = usePaneFlip(mainRef, layout, workspace.id)
  // 分析面板用「我的工具」时，看它的定义绑没绑品种（link-main-panels.ts 的 hasSymbolBlock）。
  const myTools = useSelector(controller.store, (state) => state.prefs.myTools)
  // 按收起的格子 id 串记：hiddenPanes 每次渲染都是新数组，直接放进依赖会让所有工具条跟着重画。
  const hiddenKey = hiddenPanes.join(',')
  // 移到浮窗的格子（FloatingPane 报上来）。
  const [floating, setFloating] = useState<readonly string[]>([])
  const floatingKey = floating.join(',')
  const onDetached = useCallback(
    (paneId: string, detached: boolean) =>
      setFloating((prev) => [...prev.filter((id) => id !== paneId), ...(detached ? [paneId] : [])]),
    [],
  )
  // 移到浮窗的格子不占主窗口的地方，其余的填满（照 ATAS）；全都移出去了就留着原位的说明和「停靠回工作区」。
  const emptied = useMemo(() => {
    const gone = [...hiddenKey.split(','), ...floatingKey.split(',')].filter(Boolean)
    return layout.panes.every((pane) => gone.includes(pane.id)) ? hiddenKey.split(',').filter(Boolean) : gone
  }, [layout.panes, hiddenKey, floatingKey])
  // 扩展登记的工具取到、卸载时，分析面板画不画品种框跟着变（hasSymbolBlock 读登记表），主面板要重算。
  const packTools = usePackTools()
  const linkMain = useMemo(
    () =>
      linkMainOf(
        layout.panes,
        { solo: visiblePaneId, hidden: hiddenKey.split(','), floating: floatingKey.split(',') },
        myTools,
      ),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- packTools 不直接传进去：hasSymbolBlock 从登记表里读
    [layout.panes, visiblePaneId, hiddenKey, floatingKey, myTools, packTools],
  )
  // 切工作区（gamefeel §1「舞台：镜头」）：新工作区沿切换方向（页签排在右边就从右边进）滑进来，不是交叉淡化。
  // 旧工作区的格子已卸载，只做进场这一半。中途再切会从起点重新滑（不是从当前位置续）；旧工作区被关掉的那次不滑。
  const workspaceIds = useSelector(controller.store, (state) =>
    state.workspace.workspaces.map((item) => item.id).join(),
  )
  const ownHistory = useRef({ id: workspace.id, ids: workspaceIds })
  useLayoutEffect(() => {
    const previous = rememberScene ? rememberScene(workspace.id, workspaceIds) : ownHistory.current
    ownHistory.current = { id: workspace.id, ids: workspaceIds }
    if (!previous) return
    const previousId = previous.id
    const previousIds = previous.ids.split(',')
    const canvas = canvasRef.current
    const index = workspaceIds.split(',').indexOf(workspace.id)
    const from = previousIds.indexOf(previousId)
    if (
      !canvas ||
      previousId === workspace.id ||
      from < 0 ||
      index < 0 ||
      !workspaceIds.split(',').includes(previousId)
    )
      return
    const distance = Math.min(48, 16 + Math.abs(index - from) * 8) * Math.sign(index - from)
    const controls = animate(canvas, { x: [distance, 0], opacity: [0.6, 1] }, gentle)
    void controls.then(() => {
      canvas.style.transform = ''
      canvas.style.opacity = ''
    })
  }, [workspace.id, workspaceIds, rememberScene])
  const onDragStart = (event: PointerEvent<HTMLElement>) => {
    const native = event.nativeEvent
    const mod = currentPlatform() === 'mac' ? native.metaKey : native.ctrlKey
    if (
      mod &&
      native.view === window &&
      native.button === 0 &&
      native.isPrimary &&
      !native.shiftKey &&
      !native.altKey &&
      native.target instanceof Element
    ) {
      const el = native.target
      if (
        el.closest(
          'input,textarea,select,button,a,[role="button"],[contenteditable],.kc-tool-slot,.kc-widget-tab-close,[role="menu"],[role="dialog"]',
        )
      )
        return
      const origin = dragOrigin(native)
      const slot = el.closest<HTMLElement>('[data-pane-id]')
      if (!origin && !el.closest('.kc-pane-content')) return
      const pane = layout.panes.find((item) => item.id === (origin?.paneId ?? slot?.dataset.paneId))
      const widget = pane?.widgets[origin?.index ?? pane.activeWidgetIndex]
      if (!widget || widget.kind === 'aliceSession') return
      event.preventDefault()
      event.stopPropagation()
      stopDrag.current?.()
      const payload = panelReference(
        {
          workspaceId: workspace.id,
          instance: widget,
          settings: resolveSettings(specFor(widget.kind), widget.config.settings),
        },
        dragSnapshot(native),
      )
      stopDrag.current = trackChatRefDrag(
        native,
        event.currentTarget,
        controller,
        dragStore,
        widgetLabel(widget),
        payload,
        () => openDialog({ type: 'connections', page: 'agent' }),
      )
      return
    }
    // 只剩一格看得见（最大化、窄屏）时没处可放。
    if (event.nativeEvent.view !== window || visiblePaneId !== null) return
    const origin = dragOrigin(event.nativeEvent)
    const pane = layout.panes.find((item) => item.id === origin?.paneId)
    const index = origin?.index ?? pane?.activeWidgetIndex ?? -1
    const widget = pane?.widgets[index]
    if (!origin || !pane || !widget) return
    stopDrag.current?.()
    stopDrag.current = trackPaneDrag({
      start: { event: event.nativeEvent, host: event.currentTarget },
      store: dragStore,
      controller,
      workspaceId: workspace.id,
      source: {
        widgetId: widget.id,
        label: widgetLabel(widget),
        fromTab: origin.index !== null,
        paneId: pane.id,
        index,
      },
      onDrop: (target) =>
        flip(
          () =>
            controller.movePanel(widget.id, target.paneId, target.zone, { size: target.size, index: target.index }).ok,
        ),
    })
  }

  // 从面板目录拖一项进格子（#2280）：跟拖标题同一套跟踪与落点（pane-drag.ts），预览与落下都走 placeNewPanel。
  // 预览用的是一个不进存档的占位面板，只用来算落下后它占哪一块；真落下时由 dropNewWidget 照 addWidget 的规矩新建。
  const dragFromCatalog = (event: globalThis.PointerEvent, item: CatalogItem, onStart: () => void) => {
    const host = canvasRef.current
    if (!host || event.button !== 0 || !event.isPrimary) return
    const settings = catalogSettings(item)
    const ghost: PanelInstance = {
      id: 'catalog-preview',
      kind: item.kind,
      symbol: null,
      group: null,
      config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
    }
    stopDrag.current?.()
    stopDrag.current = trackPaneDrag({
      start: { event, host },
      store: dragStore,
      controller,
      workspaceId: workspace.id,
      source: {
        widgetId: ghost.id,
        label: item.name,
        fromTab: false,
        paneId: '',
        index: -1,
        place: (state, paneId, zone, newPaneId, options) =>
          placeNewPanel(state, workspace.id, ghost, paneId, zone, newPaneId, options),
      },
      onStart,
      onDrop: (target) =>
        flip(
          () =>
            controller.dropNewWidget(workspace.id, target.paneId, target.zone, item.kind, settings, {
              size: target.size,
              index: target.index,
            }) !== null,
        ),
    })
  }
  const open = useMemo(() => openPanels(layout.panes), [layout.panes])
  const host: CatalogHost = {
    market: workspace.market,
    open,
    reveal: ({ paneId, index }) => {
      if (layout.panes.find((pane) => pane.id === paneId)?.widgets[index]?.kind === 'backtest') {
        controller.openBacktest(workspace.id, layout.focusedPaneId)
        return
      }
      // 别的格子最大化着时先还原，不然跳过去也看不见。
      if (layout.maximizedPaneId !== null && layout.maximizedPaneId !== paneId)
        controller.maximizePane(workspace.id, layout.maximizedPaneId)
      controller.selectWidgetTab(workspace.id, paneId, index)
    },
    // 只剩一格看得见（最大化、窄屏）时跟拖标题一样不能拖，只能点。
    drag: visiblePaneId === null ? dragFromCatalog : null,
  }
  useEffect(() => {
    hostStore.setState(() => host)
  })
  useEffect(() => () => hostStore.setState(() => null), [hostStore])

  // 顶栏并成一行（照 TradingView）：只有一张图、这张图看得见且没浮出去时，它的工具条搬到顶栏。
  // 多张图时各留各的头部；全屏时顶栏收起，工具条留在格子里。
  const fullscreen = useFullscreen()
  const charts = layout.panes.filter((pane) => pane.widgets[pane.activeWidgetIndex]?.kind === 'chart')
  const chartPane = charts.length === 1 ? charts[0].id : null
  const liftedPane =
    chartPane !== null &&
    wide &&
    !fullscreen &&
    !hiddenPanes.includes(chartPane) &&
    !floating.includes(chartPane) &&
    (visiblePaneId === null || visiblePaneId === chartPane)
      ? chartPane
      : null

  const renderPane = (id: string) => {
    const pane = layout.panes.find((item) => item.id === id)
    if (!pane) return null
    const widget = pane.widgets[pane.activeWidgetIndex] ?? null
    const actions: PaneFrameActions = {
      onFocus: () => controller.focusPane(workspace.id, id),
      onChoose: (kind, settings) => openMenuPanel(controller, workspace.id, id, kind, settings),
      onSelectTab: (index) => controller.selectWidgetTab(workspace.id, id, index),
      onCloseTab: (index, focusAfter) =>
        closing.request(
          'panels',
          pane.widgets.slice(index, index + 1),
          () => controller.closeWidgetTab(workspace.id, id, index),
          focusAfter,
        ),
      onMoveTab: (index, to) => {
        const moving = pane.widgets[index]
        return !!moving && controller.movePanel(moving.id, id, 'center', { index: to }).ok
      },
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
      // 替换一样丢掉当前面板的改动（#1323）：改过的先问，同「关闭」的确认框与静音设置。
      onReplace: (kind, settings) =>
        closing.request('replace', widget ? [widget] : [], () =>
          controller.replaceWidget(workspace.id, id, kind, settings),
        ),
      onClone: () => controller.cloneWidget(workspace.id, id),
      onMove: (direction) => controller.movePane(workspace.id, id, direction),
      onSplit: (side) => controller.splitPane(workspace.id, id, side),
      onMerge: (direction) => controller.mergePane(workspace.id, id, direction),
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
      tradePaneId: tradingDesk ? id : undefined,
      widgets: pane.widgets,
      activeWidgetIndex: pane.activeWidgetIndex,
      position: layout.panes.indexOf(pane) + 1,
      catalog,
      focused: layout.focusedPaneId === id,
      maximized: layout.maximizedPaneId === id,
      canMaximize: layout.panes.length > 1 && !narrow,
      canClose: layout.panes.length > 1 || widget !== null,
      canClone: layout.panes.length < MAX_PANES,
      canMove: byDirection((direction) => paneNeighbour(layout.tree, id, direction) !== null),
      canMerge: byDirection((direction) => canMergePane(layout, id, direction)),
      canOpen: workspaceCount < MAX_WORKSPACES,
      hasOtherPanes: layout.panes.length > 1,
      attention: tabMarks,
      toolbarHost: id === liftedPane ? toolbarHost : null,
      trial: pane.widgets.some((item) => marked.includes(item.id)),
      actions,
    }
    return (
      <LinkMainContext.Provider key={id} value={linkMain}>
        <CatalogHostContext.Provider value={hostStore}>
          <div
            className={`kc-pane-slot${visiblePaneId === id ? ' is-expanded' : ''}`}
            data-pane-id={id}
            data-panel-kind={widget?.kind}
          >
            <FloatingPane paneId={id} onDetached={onDetached} title={widget ? widgetLabel(widget) : workspace.name}>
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
            </FloatingPane>
          </div>
        </CatalogHostContext.Provider>
      </LinkMainContext.Provider>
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
  const Container = embedded ? 'section' : 'main'
  return (
    <Container
      ref={mainRef}
      id={embedded ? undefined : MAIN_ID}
      tabIndex={-1}
      className="kc-main"
      onKeyDown={onChartTab}
    >
      {narrow && layout.panes.length > 1 && (
        <nav className="kc-mobile-pane-tabs" aria-label={t`工作区区域`}>
          {layout.panes.map((pane) => (
            <button
              type="button"
              key={pane.id}
              hidden={hiddenPanes.includes(pane.id)}
              aria-current={layout.focusedPaneId === pane.id ? 'page' : undefined}
              onClick={() => controller.focusPane(workspace.id, pane.id)}
            >
              {paneLabel(pane)}
            </button>
          ))}
        </nav>
      )}
      <div
        ref={canvasRef}
        className={`kc-workspace-canvas${visiblePaneId ? ' is-single-pane' : ''}`}
        onPointerDownCapture={onDragStart}
      >
        {layout.tree.kind === 'pane' ? (
          renderPane(layout.tree.instanceId)
        ) : (
          <SplitBranch
            key={workspace.id}
            node={layout.tree}
            hiddenPanes={visiblePaneId ? [] : emptied}
            path={[]}
            onResize={(ratio, path) => controller.resizeWorkspace(workspace.id, ratio, path)}
            renderPane={renderPane}
          />
        )}
      </div>
      <PaneDropOverlay store={dragStore} />
      <CloseConfirmDialog request={closing.pending} onCancel={closing.cancel} onConfirm={closing.confirm} />
    </Container>
  )
}
