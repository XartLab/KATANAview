// SPDX-License-Identifier: AGPL-3.0-only
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  MenuItemLabel,
  Separator,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { useSelector } from '@tanstack/react-store'
import { useDerivativesWatch } from './connections/derivatives-watch'
import { ChartCandlestick, LayoutDashboard, List, BookOpen, PanelsTopLeft, Wallet, X } from 'lucide-react'
import { AssetIcon } from '../ui/AssetIcon'
import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useReplay, useDirectoryView } from '../connections/sources/data-sources'
import type { HotkeyId } from '../hotkeys/hotkey-table'
import { IconButton } from '../ui/IconButton'
import { Tooltip } from '../ui/Tooltip'
import { tabLabels, useWorkspaceStrip, workspaceAsset } from './workspace/workspace-strip'
import { isTextEntry, matchHotkey } from '../hotkeys/match'
import {
  alertChartTarget,
  focusedPanelOwnsTyping,
  openSymbolDetails,
  wizardKey,
  wizardTarget,
} from './settings/keyboard-wizard'
import { agentReady, askAgent, focusAgentInput, isAskAgentKey } from '../panels/kit/ask-agent'
import { MARKET_SCOPES } from '../panels/catalog'
import { usePackCatalog } from '../panels/pack-catalog'
import { createCatalogHostStore } from '../panels/catalog-host'
import type { MyWorkspaceTemplate } from '../panels/kit/host'
import type { ShellDialog } from '../panels/kit/types'
import { MENU_CATALOG } from '../panels/registry'
import { preloadPanels } from '../workspace/preload-panels'
import { MAIN_ID, NARROW_WIDTH, WorkspaceCanvas as Canvas } from '../workspace/pane/WorkspaceCanvas'
import { CloseConfirmDialog } from '../workspace/close/CloseConfirmDialog'
import { useCloseConfirm } from '../workspace/close/use-close-confirm'
import { useWorkspaceName } from '../panels/kit/use-workspace-name'
import { MAX_WORKSPACES, type ConsoleWorkspace } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'
import { isTradingDesk } from '../workspace/templates/trading-desk'
import { DockSync } from './workspace/DockSync'
import { DockBook } from '../workspace/pane/DockBook'
import { TradeDesk } from './TradeDesk'
import { activeOpener, FocusReturnContext } from '../ui/focus-return'
import { AddMenu } from './menus/AddMenu'
import { WorkspaceQuickMenu } from './menus/WorkspaceQuickMenu'
import { AlertToasts } from './alerts/AlertToasts'
import { openPanel } from './workspace/pane-full-notice'
import { LayoutMenu } from './menus/LayoutMenu'
import { ReplayResultDialog } from '../panels/replay-trading/ReplayResultDialog'
import { CompareBar } from './workspace/CompareBar'
import { ReplayOrderDialog } from './ReplayOrderDialog'
import { replayZoneOf } from '../panels/replay-trading/replay-zone'
import { SkipLink } from './SkipLink'
import { InspectContextMenu } from './menus/InspectContextMenu'
import { PinnedTools } from './menus/PinnedTools'
import { PreferredVenues } from '../connections/connect/connection-capabilities'
import { useConnectionSummary } from './connections/use-connection-summary'
import { MainMenu } from './menus/MainMenu'
import { layoutKeyStep } from './workspace/layout-keys'
import { ResetLayoutDialog } from './workspace/ResetLayoutDialog'
import { maximizeKeyApplies } from './workspace/maximize-key'
import { removeWorkspaceFromMine } from './workspace/my-stuff'
import { PendingQueue } from './agents/PendingQueue'
import { TodayScope } from './agents/TodayScope'
// 快速搜索与 ShellDialogs（里面有品种搜索、改周期）不按需加载：在图上直接打字会弹出它们，晚一拍前几个字就漏了
import { ShellDialogs } from './ShellDialogs'
import {
  CompareDialog,
  preloadOverlaysWhenIdle,
  QuickSearch,
  SaveTemplateDialog,
  TemplateLibraryDialog,
  WorkspaceManagerDialog,
  Onboarding,
  WorkspaceTour,
} from './shell-overlays'
import {
  finishOnboarding,
  firstChart,
  MARKET_SYMBOL,
  onboardingPending,
  templatesFor,
} from './onboarding/onboarding-model'
import { StockPreviewSlot } from './StockPreviewSlot'
import { RunCenterButton } from './menus/RunCenterButton'
import { TrialBar } from './TrialBar'
import { CnWatchListSync } from './CnWatchListSync'
import { WatchlistSubscriptions } from './WatchlistSubscriptions'
import { DerivativesWatchNotice } from './connections/DerivativesWatchNotice'

import { usePendingExpiry } from './agents/use-pending-expiry'
import { SoundToggle } from './SoundToggle'
import { fitTopbar } from './fit-topbar'
import { GlobalEstop } from './GlobalEstop'
import { TradeLockToggle } from './TradeLockToggle'

const NO_TEMPLATES: readonly MyWorkspaceTemplate[] = []
const NO_IDS: readonly string[] = []
function WorkspaceMark({ workspace }: { workspace: ConsoleWorkspace }) {
  const { panes, focusedPaneId } = workspace.layout
  const focus = panes.find((pane) => pane.id === focusedPaneId)
  const active = focus?.widgets[focus.activeWidgetIndex]
  const symbol =
    active?.symbol ?? panes.map((pane) => pane.widgets[pane.activeWidgetIndex]).find((widget) => widget?.symbol)?.symbol
  const directory = useDirectoryView()
  const base = symbol && workspaceAsset(symbol, directory.byRef.get(symbol)?.base)
  const Icon =
    active?.kind === 'chart'
      ? ChartCandlestick
      : active?.kind === 'watchlist'
        ? List
        : active?.kind === 'orderBook'
          ? BookOpen
          : active?.kind === 'accounts'
            ? Wallet
            : active
              ? LayoutDashboard
              : PanelsTopLeft
  return (
    <span aria-hidden="true" className="kc-workspace-mark">
      {base ? <AssetIcon base={base} size={16} /> : <Icon size={16} />}
    </span>
  )
}

const NO_RECENTS: Readonly<Record<string, number>> = {}
const workspaceUrl = (id: string) => `${window.location.origin}${window.location.pathname}#/w/${id}`
const openWindow = (id: string) => window.open(workspaceUrl(id), '_blank', 'noopener,width=1280,height=800')

// 顶栏照 ATAS X：菜单 · 工作区标签（右键：重命名标签 / 关闭 / 克隆，另加我们的「市场」）· + · 固定的面板。
// 申请窗口锁时顶栏和路由先后更新，工作区与回调没变时不重画旧画布。
import { peekOpenPending } from './connections/entry-request'
const WorkspaceCanvas = memo(Canvas)

export function App({ controller, workspaceId }: { controller: ConsoleController; workspaceId: string }) {
  const { t } = useLingui()
  const navigate = useNavigate()
  const state = useSelector(controller.store, (current) => current.workspace)
  const archiveStatus = useSelector(controller.store, (current) => current.archiveStatus)
  const layoutHistory = useSelector(controller.store, (current) => current.layoutHistory)
  // 「恢复默认布局」要确认的那个工作区（#2278）；null 是没在问。
  const [resetId, setResetId] = useState<string | null>(null)
  const [pendingOpen, setPendingOpen] = useState(peekOpenPending)
  const openPending = useCallback(() => setPendingOpen(true), [])
  useDerivativesWatch(controller)
  usePendingExpiry(controller)
  const replay = useReplay()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  // 「存为模板…」（#2279）正在给哪个工作区起名字。
  const [templateOf, setTemplateOf] = useState<ConsoleWorkspace | null>(null)
  const myTemplates = useSelector(controller.store, (current) => current.prefs.workspaceTemplates ?? NO_TEMPLATES)
  // 模板库（#2723）开着没有；收藏与最近用过在个人偏好里。
  const [libraryOpen, setLibraryOpen] = useState(false)
  // 命令搜索「多股对比…」的输入框（#3005）。
  const [compareOpen, setCompareOpen] = useState(false)
  const templateFavorites = useSelector(controller.store, (current) => current.prefs.templateFavorites ?? NO_IDS)
  const templateRecents = useSelector(controller.store, (current) => current.prefs.templateRecents ?? NO_RECENTS)
  const [dialog, setDialog] = useState<ShellDialog | null>(null)
  // 「.」快捷菜单（#726）与工作区管理窗口：管理窗口由主菜单、快捷菜单两处打开，所以放在这里；每次打开换 key 重新挂载。
  const [quickMenu, setQuickMenu] = useState(false)
  // 顶栏里放图表工具条的位置（画布把工具条画进来）。
  const quickOpener = useRef<HTMLElement | null>(null)
  const elsewhere = useSyncExternalStore(controller.locks.subscribe, controller.locks.elsewhere)
  const [managerOpen, setManagerOpen] = useState(false)
  const [managerSession, setManagerSession] = useState(0)
  // 管理窗口关上后焦点回到打开它的地方：从 . 菜单开的是按 . 前拿着焦点的控件，从主菜单开的是主菜单的按钮。
  const managerOpener = useRef<HTMLElement | null>(null)
  const openManager = (opener: HTMLElement | null) => {
    managerOpener.current = opener
    setManagerSession((value) => value + 1)
    setManagerOpen(true)
  }
  // 关工作区标签时，里面有改过的面板先问一次（#750），不一个一个问。
  const closing = useCloseConfirm(controller)
  const connectionSummary = useConnectionSummary(controller)
  // 搜索关闭时不量画布、不建命令索引。等 Radix 退场并归还焦点后再卸载。
  const [searchState, setSearchState] = useState<'closed' | 'open' | 'closing'>('closed')
  const quickSearch = searchState === 'open'
  // 初始化界面：全新的第一次打开时弹（onboarding-model.ts），菜单 › 帮助 › 初始设置 再开。
  const [setup, setSetup] = useState(onboardingPending)
  // 工作区教程（#2290）：菜单 › 帮助 › 工作区教程（session 换 key，每次从第 1 步开始）。
  const [tourAgain, setTourAgain] = useState<{ session: number } | null>(null)
  // 对话框关上以后焦点回到打开它的控件（#471）：从没有对话框到有的那一刻记下是谁点的；对话框之间互相跳（品种搜索里点「连接」）不改记录。
  const dialogOpener = useRef<HTMLElement | null>(null)
  const showDialog = useCallback(
    (next: ShellDialog) => {
      if (dialog === null) dialogOpener.current = activeOpener()
      setDialog(next)
    },
    [dialog],
  )
  const closeSetup = () => {
    finishOnboarding()
    setSetup(false)
  }
  const workspace = state.workspaces.find((item) => item.id === workspaceId)
  const go = useCallback(
    (id: string) => {
      void navigate({ to: '/w/$workspaceId', params: { workspaceId: id } })
    },
    [navigate],
  )

  useEffect(() => preloadOverlaysWhenIdle(), [])
  useEffect(() => {
    if (!workspace)
      void navigate({ to: '/w/$workspaceId', params: { workspaceId: state.activeWorkspaceId }, replace: true })
  }, [workspace, state.activeWorkspaceId, navigate])

  // 页面标题带当前工作区名（WCAG 2.4.2），格式「<工作区名> · KATANA Console」，跟 TradingView 图表页标题「品种 · 产品名」同形；没有工作区时回到 index.html 的原标题。
  const nameOf = useWorkspaceName()
  const labels = tabLabels(state.workspaces, nameOf)
  const strip = useWorkspaceStrip(controller, workspace?.id, state.workspaces.map((item) => item.id).join('|'))
  const workspaceTitle = workspace ? nameOf(workspace) : undefined
  useEffect(() => {
    document.title = workspaceTitle ? `${workspaceTitle} · KATANA Console` : 'KATANA Console'
  }, [workspaceTitle])

  // 命令搜索与 Agent 请这个窗口切工作区（controller.requestWorkspace）：照 Ctrl+数字 那样走路由，锁由路由去拿。
  // 交回 navigate 的 Promise：控制器等切换走完，看没切过去就放掉它先拿的锁。
  useEffect(
    () => controller.onWorkspaceRequest((id) => navigate({ to: '/w/$workspaceId', params: { workspaceId: id } })),
    [controller, navigate],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 问 Agent（#786）：图表、交易表、日志在自己的键盘处理里已经带着选中的东西办过了（preventDefault），到这里的是焦点在别处的：
      // 只打开对话面板。文字输入框里（包括对话输入框）不触发；对话框、菜单开着时也不触发。
      if (
        !event.defaultPrevented &&
        isAskAgentKey(event) &&
        !(event.target as Element | null)?.closest?.('[role="dialog"],[role="menu"]')
      ) {
        event.preventDefault()
        askAgent(controller, showDialog, null)
        return
      }
      // Alt+A 在现价添加提醒：焦点在图里时图自己办过了（preventDefault）；刚打开页面、没点过图时落到这里，对当前这张图生效。
      // 输入框、对话框、菜单里不抢键。
      if (
        !event.defaultPrevented &&
        workspace &&
        dialog === null &&
        !quickSearch &&
        !quickMenu &&
        !managerOpen &&
        matchHotkey(event, ['chart']) === 'chart.addAlert' &&
        !isTextEntry(event.target) &&
        !(event.target as Element | null)?.closest?.('[role="dialog"],[role="menu"]')
      ) {
        const chart = alertChartTarget(workspace)
        if (chart?.symbol) {
          event.preventDefault()
          const { id, symbol } = chart
          // 图表那一包是懒加载的：用到才取，现价从图上最后一根读
          void import('../panels/chart/LiveChart').then(({ chartLastPrice }) => {
            const price = chartLastPrice(id)
            showDialog({ type: 'alert', symbol, ...(price != null ? { price } : {}) })
          })
          return
        }
      }
      // 布局的撤销、重做（#2278）：焦点不在图表、输入框、菜单、对话框里时，撤的是当前工作区的布局（见 layout-keys.ts）。
      const layoutStep = layoutKeyStep(event)
      if (layoutStep !== null) {
        if (dialog !== null || quickSearch || managerOpen) return
        const done = layoutStep === 'undo' ? controller.undoLayout(workspaceId) : controller.redoLayout(workspaceId)
        if (done.ok) event.preventDefault()
        return
      }
      // 键盘精灵（#2235，keyboard-wizard.ts）：焦点不在输入类控件里时直接敲字母或数字就开品种检索，把敲的字带进搜索框，回车换到选中的品种。
      // 模态窗口、命令搜索、快捷菜单开着时不开（它们自己有焦点与键盘）。
      const typed = workspace && focusedPanelOwnsTyping(workspace) ? null : wizardKey(event)
      if (typed !== null) {
        if (workspace && dialog === null && !quickSearch && !quickMenu && !managerOpen) {
          event.preventDefault()
          // 没有现成的面板可换（比如全是看板的「A 股盘面」）也要弹：选中后开一张图表放这个品种（keyboard-wizard.ts 的 placeWizardChart）。
          const target = wizardTarget(workspace)
          showDialog({
            type: 'instruments',
            query: typed,
            ...(target ? { widgetId: target.id, symbol: target.symbol } : { placeChart: true }),
          })
        }
        return
      }
      // WorkspaceTabs 卡：Mod+1–9 直达，Ctrl+Tab / Ctrl+Shift+Tab 循环（键在快捷键表里）。
      const action = matchHotkey(event, ['global'])
      if (action === null) return
      if (action === 'symbol.details') {
        // 跟键盘精灵同一套条件：模态窗口、命令搜索、快捷菜单、工作区管理开着时不办（#2289 审查）。
        if (
          event.defaultPrevented ||
          dialog !== null ||
          quickSearch ||
          quickMenu ||
          managerOpen ||
          (event.target as Element | null)?.closest?.('[role="dialog"],[role="menu"]')
        )
          return
        event.preventDefault()
        openSymbolDetails(controller)
        return
      }
      if (action === 'quickSearch.open') {
        // 命令搜索（#697）：再按一次关上（照 TradingView 的 Ctrl+K）。焦点回到打开时拿着它的控件，由弹层的 finalFocus 负责。
        // 外壳的模态窗口（设置、连接等）开着时不开：模态窗口外的界面是惰性的（WAI-ARIA APG 的 Dialog (Modal) 模式，
        // https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ ，2026-10-26 读），叠上去两层抢焦点。
        if (!quickSearch && dialog !== null) return
        event.preventDefault()
        if (!quickSearch) dialogOpener.current = activeOpener()
        setSearchState(quickSearch ? 'closing' : 'open')
        return
      }
      if (action === 'workspace.menu') {
        // 裸 `.` 是打字用的键：文字输入框、菜单、对话框里，和别处已经办过的（defaultPrevented）都不触发。
        const target = event.target as Element | null
        if (
          event.defaultPrevented ||
          event.isComposing ||
          dialog !== null ||
          quickSearch ||
          managerOpen ||
          target?.closest?.('input,textarea,select,[contenteditable],[role="dialog"],[role="menu"]')
        )
          return
        event.preventDefault()
        quickOpener.current = document.activeElement as HTMLElement | null
        void controller.locks.refresh()
        setQuickMenu(true)
        return
      }
      if (action === 'agent.open') {
        // 呼出 Agent 会话（#2378，TSP H01）：带修饰键的组合，文字输入框里也算（不是打字）；模态窗口、命令搜索、菜单开着时不办。
        // 做的事同「问 Agent」只开面板那一半：开着就聚焦，没有就加到焦点格；没连 Agent 就打开「连接」里的 Agent 一栏。
        if (
          event.defaultPrevented ||
          event.isComposing ||
          dialog !== null ||
          quickSearch ||
          managerOpen ||
          (event.target as Element | null)?.closest?.('[role="dialog"],[role="menu"]')
        )
          return
        event.preventDefault()
        if (askAgent(controller, showDialog, null).ok && agentReady(controller)) focusAgentInput()
        return
      }
      if (action === 'app.shortcuts') {
        event.preventDefault()
        showDialog({ type: 'settings', page: 'hotkeys' })
        return
      }
      if (action === 'workspace.maximizePane') {
        // 最大化 / 还原聚焦的格子（照 TradingView 的 Alt+Enter）：只有一格、主区窄到只显示一格时没有可最大化的；
        // 文字输入框、输入法组字、菜单、对话框里不触发（maximize-key.ts）。
        if (
          !maximizeKeyApplies(event) ||
          dialog !== null ||
          quickSearch ||
          managerOpen ||
          !workspace ||
          workspace.layout.panes.length < 2 ||
          (document.getElementById(MAIN_ID)?.clientWidth ?? NARROW_WIDTH) < NARROW_WIDTH
        )
          return
        event.preventDefault()
        controller.maximizePane(workspaceId, workspace.layout.focusedPaneId)
        return
      }
      // 工作区教程的 F6 由卡片自己接（WorkspaceTour），卡片不在时归浏览器；这里不管，免得落到下面的切工作区。
      if (action === 'workspaceTour.focus') return
      if (action.startsWith('workspace.switch.')) {
        const target = state.workspaces[Number(action.slice('workspace.switch.'.length)) - 1]
        if (target) {
          event.preventDefault()
          go(target.id)
        }
        return
      }
      if (state.workspaces.length < 2) return
      event.preventDefault()
      const index = state.workspaces.findIndex((item) => item.id === workspaceId)
      go(
        state.workspaces[
          (index + (action === 'workspace.previous' ? -1 : 1) + state.workspaces.length) % state.workspaces.length
        ].id,
      )
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const userPages = useSelector(controller.store, (state) => state.prefs.userPages)
  const catalog = usePackCatalog(MENU_CATALOG, userPages)
  // 面板目录要的工作区现状（已开、能不能拖，#2280）：画布写、顶栏「+」的目录读。
  const [catalogHost] = useState(createCatalogHostStore)
  // 在新窗口打开某个工作区：先把存档写下去，新窗口才读得到；写不下去就在本窗口切过去。
  const openWorkspace = useCallback(
    (id: string, newWindow: boolean) => {
      if (newWindow && controller.saveArchive()) openWindow(id)
      else go(id)
    },
    [controller, go],
  )
  // 交易台与普通工作区的画布不在同一个挂载点，只共享上一次的工作区编号与顺序。
  const sceneHistory = useRef<{ id: string; ids: string } | null>(null)
  const rememberScene = useCallback((id: string, ids: string) => {
    const previous = sceneHistory.current
    sceneHistory.current = { id, ids }
    return previous
  }, [])
  if (!workspace)
    return (
      <div className="console-mode kc-app kc-route-message" role="alert">
        {t`工作区不存在`}
      </div>
    )
  const createTab = () => {
    const id = controller.createBlankWorkspace(`ws-${crypto.randomUUID()}`)
    if (id) go(id)
    return id
  }
  const closeTab = (id: string) => {
    const widgets = state.workspaces.find((item) => item.id === id)?.layout.panes.flatMap((pane) => pane.widgets) ?? []
    closing.request('workspace', widgets, () => {
      const next = controller.removeWorkspace(id)
      if (next && id === workspaceId)
        void navigate({ to: '/w/$workspaceId', params: { workspaceId: next }, replace: true })
    })
  }
  // 「我的」里删工作区（#724）：删正在看的这个时先切走（要拿得到那个工作区的锁）再删，见 my-stuff.ts。
  const removeFromMine = (id: string) =>
    removeWorkspaceFromMine(controller, id, workspaceId, (target) =>
      navigate({ to: '/w/$workspaceId', params: { workspaceId: target } }),
    )
  const cloneTab = (sourceId: string) => {
    const id = controller.cloneWorkspaceTab(`ws-${crypto.randomUUID()}`, sourceId)
    if (id) go(id)
  }
  const focusedPane = workspace.layout.focusedPaneId
  const startRename = (item: ConsoleWorkspace) => {
    setDraftName(nameOf(item))
    setEditingId(item.id)
  }
  const panelCount = workspace.layout.panes.reduce((sum, pane) => sum + pane.widgets.length, 0)
  const tradingDesk = isTradingDesk(workspace)
  const hasToday = workspace.layout.panes.some((p) =>
    p.widgets.some((w) => w.kind === 'today' || w.config.settings.todayView),
  )
  const canvas = (hiddenPanes: readonly string[] = []) => (
    <TodayScope
      today={
        hasToday ? { workspaceId: workspace.id, connections: connectionSummary.rows, controller, openPending } : null
      }
    >
      <WorkspaceCanvas
        workspace={workspace}
        controller={controller}
        openDialog={showDialog}
        onOpenWorkspace={openWorkspace}
        catalogHost={catalogHost}
        hiddenPanes={hiddenPanes}
        rememberScene={rememberScene}
        tradingDesk={tradingDesk}
        // 复盘盖住图表时，图表的工具条不留在顶栏。
      />
    </TodayScope>
  )

  const view = (
    <div className="console-mode kc-app kc-dock-board">
      <SkipLink />
      <header className="kc-topbar" ref={fitTopbar}>
        <h1 className="kc-visually-hidden">KATANA Console</h1>
        <MainMenu
          controller={controller}
          workspaceId={workspaceId}
          workspaces={state.workspaces}
          archiveStatus={archiveStatus}
          onLoad={go}
          onManage={() => openManager(activeOpener())}
          onOpenTour={() => setTourAgain((current) => ({ session: (current?.session ?? 0) + 1 }))}
          onOpenSetup={() => setSetup(true)}
          onRemoveWorkspace={removeFromMine}
          onOpenInNewWindow={(id) => openWorkspace(id, true)}
          openDialog={showDialog}
          dialogOpen={dialog !== null || managerOpen}
          onOpenPanel={(kind) => void openPanel(controller, workspaceId, focusedPane, kind)}
          onOpenHelp={(address) => void controller.openHelp(address)}
          onResetLayout={() => setResetId(workspaceId)}
        />
        <Tabs
          bare
          role="navigation"
          value={workspaceId}
          onValueChange={go}
          activationMode="manual"
          className="kc-workspaces"
          aria-label={t`工作区`}
        >
          <TabsList variant="bare" aria-label={t`工作区`} className="kc-workspace-strip" ref={strip}>
            {state.workspaces.map((item, index) => (
              <ContextMenu key={item.id}>
                <ContextMenuTrigger
                  className={`kc-tab-shell${item.id === workspaceId ? ' active' : ''}`}
                  data-workspace-tab={editingId === item.id ? undefined : item.id}
                >
                  {editingId === item.id ? (
                    <form
                      className="kc-tab-rename"
                      onSubmit={(event) => {
                        event.preventDefault()
                        // 没改动就不动（动了就成了用户写的名字，不再跟着语言变）。
                        if (draftName !== nameOf(item)) controller.renameWorkspaceTab(item.id, draftName)
                        setEditingId(null)
                      }}
                    >
                      <input
                        autoFocus
                        aria-label={t`标签名称`}
                        value={draftName}
                        maxLength={64}
                        onChange={(event) => setDraftName(event.target.value)}
                        onBlur={() => setEditingId(null)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.stopPropagation()
                            setEditingId(null)
                          }
                        }}
                      />
                    </form>
                  ) : (
                    <>
                      <Tooltip label={labels[index]} hotkey={`workspace.switch.${index + 1}` as HotkeyId}>
                        <TabsTrigger
                          bare
                          value={item.id}
                          className="kc-tab"
                          onPointerEnter={() => preloadPanels(item)}
                          onFocus={() => preloadPanels(item)}
                          draggable={false}
                          aria-current={item.id === workspaceId ? 'page' : undefined}
                          onDoubleClick={() => startRename(item)}
                        >
                          <WorkspaceMark workspace={item} />
                          <span className="kc-tab-name">{labels[index]}</span>
                          {item.market !== 'all' && (
                            <small className="kc-tab-market">
                              {MARKET_SCOPES.find((scope) => scope.id === item.market)?.name}
                            </small>
                          )}
                        </TabsTrigger>
                      </Tooltip>
                      <IconButton
                        className="kc-tab-close"
                        onClick={() => closeTab(item.id)}
                        disabled={state.workspaces.length === 1}
                        label={t`关闭${labels[index]}`}
                        title={
                          state.workspaces.length === 1
                            ? t({ message: '至少保留一个标签', context: 'tooltip' })
                            : t({ message: '关闭', context: 'tooltip' })
                        }
                      >
                        <X />
                      </IconButton>
                    </>
                  )}
                </ContextMenuTrigger>
                <ContextMenuContent aria-label={t`${nameOf(item)}标签菜单`}>
                  <ContextMenuItem onSelect={() => startRename(item)}>{t`重命名标签`}</ContextMenuItem>
                  <ContextMenuItem onSelect={() => closeTab(item.id)} disabled={state.workspaces.length === 1}>
                    {t`关闭`}
                  </ContextMenuItem>
                  <ContextMenuItem
                    onSelect={() => cloneTab(item.id)}
                    disabled={state.workspaces.length >= MAX_WORKSPACES}
                  >
                    {t`克隆`}
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => setTemplateOf(item)}>{t`存为模板…`}</ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    onSelect={() => controller.undoLayout(item.id)}
                    disabled={(layoutHistory[item.id]?.undo ?? 0) === 0}
                  >
                    {t`撤销布局`}
                  </ContextMenuItem>
                  <ContextMenuItem
                    onSelect={() => controller.redoLayout(item.id)}
                    disabled={(layoutHistory[item.id]?.redo ?? 0) === 0}
                  >
                    {t`重做布局`}
                  </ContextMenuItem>
                  <ContextMenuItem
                    onSelect={() => setResetId(item.id)}
                    disabled={controller.resetLayoutBlocker(item.id) !== null}
                    title={controller.resetLayoutBlocker(item.id) ?? undefined}
                  >
                    {t`恢复默认布局…`}
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuSub>
                    <ContextMenuSubTrigger>{t`市场`}</ContextMenuSubTrigger>
                    <ContextMenuSubContent aria-label={t`工作区市场`}>
                      {MARKET_SCOPES.map((scope) => (
                        <ContextMenuCheckboxItem
                          key={scope.id}
                          checked={item.market === scope.id}
                          onCheckedChange={() => controller.setMarket(item.id, scope.id)}
                        >
                          <MenuItemLabel>{scope.name}</MenuItemLabel>
                        </ContextMenuCheckboxItem>
                      ))}
                    </ContextMenuSubContent>
                  </ContextMenuSub>
                </ContextMenuContent>
              </ContextMenu>
            ))}
          </TabsList>
          <Separator className="kc-workspace-divider" orientation="vertical" />
          <AddMenu
            catalog={catalog}
            catalogHost={catalogHost}
            canCreate={state.workspaces.length < MAX_WORKSPACES}
            panelCount={panelCount}
            pinned={workspace.pinned}
            onWidget={(kind, settings) => void openPanel(controller, workspaceId, focusedPane, kind, settings)}
            onPin={(kind) => controller.togglePinned(workspaceId, kind)}
            onCreate={() => {
              createTab()
            }}
            onBrowseTemplates={() => setLibraryOpen(true)}
          />
          <WorkspaceQuickMenu
            open={quickMenu}
            onOpenChange={(open) => {
              if (open) {
                quickOpener.current = null
                void controller.locks.refresh()
              }
              setQuickMenu(open)
            }}
            workspaces={state.workspaces}
            workspaceId={workspaceId}
            canCreate={state.workspaces.length < MAX_WORKSPACES}
            onCreate={() => {
              createTab()
            }}
            onLoad={go}
            onManage={() => openManager(quickOpener.current)}
            elsewhere={elsewhere}
            opener={quickOpener}
          />
        </Tabs>
        <RunCenterButton controller={controller} workspaceId={workspaceId} onGo={go} />
        <PinnedTools
          pinned={workspace.pinned}
          onOpen={(kind) => void openPanel(controller, workspaceId, focusedPane, kind)}
          onUnpin={(kind) => controller.togglePinned(workspaceId, kind)}
        />
        <DockBook controller={controller} ws={workspaceId} />
        <DockSync controller={controller} ws={workspaceId} />
        <LayoutMenu
          count={workspace.layout.panes.length}
          onArrange={(preset) => controller.arrangeWorkspace(workspaceId, preset)}
          onPick={(preset) => controller.applyLayoutPreset(workspaceId, preset)}
        />
        <SoundToggle controller={controller} onSettings={() => showDialog({ type: 'settings', page: 'sound' })} />
        <PendingQueue controller={controller} open={pendingOpen} setOpen={setPendingOpen} />
        <TradeLockToggle controller={controller} />
        <GlobalEstop
          controller={controller}
          onOpen={(kind) => void openPanel(controller, workspaceId, focusedPane, kind)}
        />
      </header>
      <TrialBar controller={controller} />
      <WatchlistSubscriptions controller={controller} workspace={workspace} />
      <CnWatchListSync controller={controller} />
      <DerivativesWatchNotice />
      <CompareBar workspace={workspace} controller={controller} />
      <div className="kc-stage-row">
        {tradingDesk ? (
          <TradeDesk key={workspace.id} workspace={workspace} controller={controller}>
            {canvas}
          </TradeDesk>
        ) : (
          canvas()
        )}
      </div>
      <InspectContextMenu
        controller={controller}
        onEdit={(id) => showDialog({ type: 'settings', page: 'translations', entry: id })}
      />
      <FocusReturnContext.Provider value={() => dialogOpener.current}>
        <ShellDialogs dialog={dialog} controller={controller} onClose={() => setDialog(null)} onOpen={showDialog} />
        {/* 个股预览（#2985）：单例浮层，任何列表经 PanelHost.stockPreview 请求打开。 */}
        <StockPreviewSlot openDialog={showDialog} />
        {/* 从命令搜索打开的窗口沿用打开命令搜索时记下的入口（不改记成命令搜索的输入框，它马上就拆了）。 */}
        {searchState !== 'closed' && (
          <QuickSearch
            when={quickSearch}
            onDismiss={() => setSearchState('closed')}
            open={quickSearch}
            onClose={() => setSearchState('closing')}
            onClosed={() => setSearchState((state) => (state === 'closing' ? 'closed' : state))}
            controller={controller}
            workspace={workspace}
            openDialog={setDialog}
            onResetLayout={setResetId}
            onCompare={() => setCompareOpen(true)}
          />
        )}
      </FocusReturnContext.Provider>
      {compareOpen && (
        <CompareDialog
          when
          onDismiss={() => setCompareOpen(false)}
          onCompare={(symbols) => controller.openCompare(symbols)}
          onClose={() => setCompareOpen(false)}
        />
      )}
      <FocusReturnContext.Provider value={() => managerOpener.current}>
        {managerSession > 0 && (
          <WorkspaceManagerDialog
            key={managerSession}
            when
            onDismiss={() => {
              setManagerOpen(false)
              setManagerSession(0)
            }}
            open={managerOpen}
            onOpenChange={setManagerOpen}
            controller={controller}
            workspaceId={workspaceId}
            workspaces={state.workspaces}
            archiveStatus={archiveStatus}
            onCreate={createTab}
            onLoad={go}
          />
        )}
      </FocusReturnContext.Provider>
      {libraryOpen && (
        <TemplateLibraryDialog
          when
          onDismiss={() => setLibraryOpen(false)}
          market={workspace.market}
          myTemplates={myTemplates}
          favorites={templateFavorites}
          recents={templateRecents}
          onToggleFavorite={(templateId) => controller.toggleTemplateFavorite(templateId)}
          onRemoveMine={(templateId) => controller.removeWorkspaceTemplate(templateId)}
          onPick={(templateId) => {
            const id = controller.createWorkspaceFromTemplate(`ws-${crypto.randomUUID()}`, templateId)
            if (!id) return
            setLibraryOpen(false)
            go(id)
          }}
          onClose={() => setLibraryOpen(false)}
        />
      )}
      {templateOf && (
        <SaveTemplateDialog
          when
          onDismiss={() => setTemplateOf(null)}
          initialName={nameOf(templateOf)}
          onSave={(name) => controller.saveWorkspaceTemplate(templateOf.id, name)}
          onClose={() => setTemplateOf(null)}
        />
      )}
      <CloseConfirmDialog request={closing.pending} onCancel={closing.cancel} onConfirm={closing.confirm} />
      <ResetLayoutDialog
        name={resetId === null ? null : nameOf(state.workspaces.find((item) => item.id === resetId) ?? workspace)}
        onCancel={() => setResetId(null)}
        onConfirm={() => {
          if (resetId !== null) controller.resetLayout(resetId)
          setResetId(null)
        }}
      />
      <AlertToasts controller={controller} />
      <ReplayOrderDialog controller={controller} />
      <ReplayResultDialog
        execution={controller.execution}
        ledger={controller.ledger}
        onOpenJournal={(accountId) => controller.openInJournal(accountId)}
        zoneFor={(instrument) => replayZoneOf(state.workspaces, replay?.owner ?? null, instrument)}
      />
      {tourAgain !== null && (
        <WorkspaceTour
          when
          onDismiss={() => setTourAgain(null)}
          key={tourAgain.session}
          store={controller.store}
          takeFocus
          paused={dialog?.type === 'connections'}
          onClose={() => setTourAgain(null)}
          // 进卡片之前没有焦点、或那个元素不在了：回到主菜单按钮（「帮助」二级菜单里那一项已经跟着菜单拆了）。
          returnFocus={() => document.querySelector<HTMLElement>('.kc-menu-trigger')}
        />
      )}
      {setup && (
        <Onboarding
          when
          onDismiss={closeSetup}
          controller={controller}
          summary={connectionSummary}
          openDialog={showDialog}
          onClose={closeSetup}
          onApply={(markets) => {
            // 已经有从这份模板开的工作区就切过去，没有才新开；别的工作区一个都不动。
            const ids = templatesFor(markets).map(
              (template) =>
                state.workspaces.find((item) => item.origin?.kind === 'template' && item.origin.template === template)
                  ?.id ?? controller.createWorkspaceFromTemplate(`ws-${crypto.randomUUID()}`, template),
            )
            if (ids[0]) go(ids[0])
            // 交易台的图停在引导里看到的品种上。品种目录还没到时图是空的，这里补上，不让人进去看到「选择品种」。
            const symbol = markets.has('crypto')
              ? MARKET_SYMBOL.crypto
              : markets.has('forex')
                ? MARKET_SYMBOL.forex
                : null
            const chart = symbol ? firstChart(controller) : undefined
            if (chart && symbol) controller.panelAction(chart, { type: 'symbol', symbol })
          }}
        />
      )}
    </div>
  )
  return <PreferredVenues value={connectionSummary.preferredVenues}>{view}</PreferredVenues>
}
