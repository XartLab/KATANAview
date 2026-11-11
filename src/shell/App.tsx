// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Link, useNavigate } from '@tanstack/react-router'
import { useSelector } from '@tanstack/react-store'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useReplay } from '../connections/data-sources'
import { matchHotkey } from '../hotkeys/match'
import { askAgent, isAskAgentKey } from '../panels/kit/ask-agent'
import { catalogFor, MARKET_SCOPES } from '../panels/catalog'
import type { ShellDialog } from '../panels/kit/types'
import { MENU_CATALOG, panelName } from '../panels/registry'
import { WorkspaceCanvas } from '../workspace/WorkspaceCanvas'
import { CloseConfirmDialog } from '../workspace/CloseConfirmDialog'
import { useCloseConfirm } from '../workspace/use-close-confirm'
import { useWorkspaceName } from '../panels/kit/use-workspace-name'
import { MAX_WORKSPACES } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'
import { activeOpener, FocusReturnContext } from '../ui/focus-return'
import { AddMenu } from './AddMenu'
import { AlertToasts } from './AlertToasts'
import { LayoutMenu } from './LayoutMenu'
import { ReplayResultDialog } from '../panels/replay-trading/ReplayResultDialog'
import { replayZoneOf } from '../panels/replay-trading/replay-zone'
import { ShellDialogs } from './ShellDialogs'
import { SkipLink } from './SkipLink'
import { InspectContextMenu } from './InspectContextMenu'
import { AgentInvoke } from './AgentInvoke'
import { LocalServiceStatus } from './LocalServiceStatus'
import { StatusBar } from './StatusBar'
import { useConnectionSummary } from './use-connection-summary'
import { MainMenu } from './MainMenu'
import { removeWorkspaceFromMine } from './my-stuff'
import { PendingQueue } from './PendingQueue'
import { QuickSearch } from './QuickSearch'
import { TrialBar } from './TrialBar'
import { SoundToggle } from './SoundToggle'
import { TradeLockToggle } from './TradeLockToggle'

const workspaceUrl = (id: string) => `${window.location.origin}${window.location.pathname}#/w/${id}`
// 不给工作区就是「新窗口」：直接开应用（带 ?enter，不过开屏页，#1350），落到最近用过、没被别的窗口占着的工作区，都占着就新建一个（决策记录 0028：同一工作区只在一个窗口打开）。
const openWindow = (id?: string) =>
  window.open(
    id ? workspaceUrl(id) : `${window.location.origin}${window.location.pathname}#/?enter=true`,
    '_blank',
    'noopener,width=1280,height=800',
  )

// 顶栏照 ATAS X：菜单 · 工作区标签（右键：重命名标签 / 关闭 / 克隆，另加我们的「市场」）· + · 固定的面板。
export function App({ controller, workspaceId }: { controller: ConsoleController; workspaceId: string }) {
  const { t } = useLingui()
  const navigate = useNavigate()
  const state = useSelector(controller.store, (current) => current.workspace)
  const archiveStatus = useSelector(controller.store, (current) => current.archiveStatus)
  const replay = useReplay()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [dialog, setDialog] = useState<ShellDialog | null>(null)
  // 关工作区标签时，里面有改过的面板先问一次（#750），不一个一个问。
  const closing = useCloseConfirm(controller)
  const connectionSummary = useConnectionSummary(controller)
  const [quickSearch, setQuickSearch] = useState(false)
  const [agentInvoke, setAgentInvoke] = useState(false)
  // 对话框关上以后焦点回到打开它的控件（#471）：从没有对话框到有的那一刻记下是谁点的；对话框之间互相跳（品种搜索里点「连接」）不改记录。
  const dialogOpener = useRef<HTMLElement | null>(null)
  const showDialog = (next: ShellDialog) => {
    if (dialog === null) dialogOpener.current = activeOpener()
    setDialog(next)
  }
  const workspace = state.workspaces.find((item) => item.id === workspaceId)
  const go = (id: string) => {
    void navigate({ to: '/w/$workspaceId', params: { workspaceId: id } })
  }

  useEffect(() => {
    if (!workspace)
      void navigate({ to: '/w/$workspaceId', params: { workspaceId: state.activeWorkspaceId }, replace: true })
  }, [workspace, state.activeWorkspaceId, navigate])

  // 页面标题带当前工作区名（WCAG 2.4.2），格式「<工作区名> · KATANA Console」，跟 TradingView 图表页标题「品种 · 产品名」同形；没有工作区时回到 index.html 的原标题。
  const nameOf = useWorkspaceName()
  const workspaceTitle = workspace ? nameOf(workspace) : undefined
  useEffect(() => {
    document.title = workspaceTitle ? `${workspaceTitle} · KATANA Console` : 'KATANA Console'
  }, [workspaceTitle])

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
      // WorkspaceTabs 卡：Mod+1–9 直达，Ctrl+Tab / Ctrl+Shift+Tab 循环（键在快捷键表里）。
      const action = matchHotkey(event, ['global'])
      if (action === null) return
      if (action === 'quickSearch.open') {
        // 命令搜索（#697）：再按一次关上（照 TradingView 的 Ctrl+K）。焦点回到打开时拿着它的控件，由弹层的 finalFocus 负责。
        // 外壳的模态窗口（设置、连接等）开着时不开：模态窗口外的界面是惰性的（WAI-ARIA APG 的 Dialog (Modal) 模式，
        // https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ ，2026-10-26 读），叠上去两层抢焦点。
        if (!quickSearch && dialog !== null) return
        event.preventDefault()
        if (!quickSearch) dialogOpener.current = activeOpener()
        setQuickSearch(!quickSearch)
        return
      }
      if (action === 'agent.invoke') {
        // 唤起 Agent（#1762）：再按一次收起。外壳的模态窗口开着时不开（同命令搜索）。
        if (!agentInvoke && dialog !== null) return
        event.preventDefault()
        setAgentInvoke(!agentInvoke)
        return
      }
      if (action === 'app.shortcuts') {
        event.preventDefault()
        showDialog({ type: 'settings', page: 'hotkeys' })
        return
      }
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

  if (!workspace)
    return (
      <div className="console-mode kc-app kc-route-message" role="alert">
        {t`工作区不存在`}
      </div>
    )
  const catalog = catalogFor(workspace.market, MENU_CATALOG)
  const createTab = () => {
    const id = controller.createWorkspace(`ws-${crypto.randomUUID()}`)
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
  // 在新窗口打开某个工作区：先把存档写下去，新窗口才读得到；写不下去就在本窗口切过去。
  const openWorkspace = (id: string, newWindow: boolean) => {
    if (newWindow && controller.saveArchive()) openWindow(id)
    else go(id)
  }

  return (
    <div className="console-mode kc-app">
      <SkipLink />
      <header className="kc-topbar">
        <h1 className="kc-visually-hidden">KATANA Console</h1>
        <MainMenu
          controller={controller}
          workspaceId={workspaceId}
          workspaces={state.workspaces}
          archiveStatus={archiveStatus}
          onCreate={createTab}
          onLoad={go}
          onRemoveWorkspace={removeFromMine}
          onOpenInNewWindow={(id) => openWorkspace(id, true)}
          openDialog={showDialog}
          onOpenPanel={(kind) => controller.addWidget(workspaceId, focusedPane, kind)}
          onOpenHelp={(address) => void controller.openHelp(address)}
        />
        <nav className="kc-workspaces" aria-label={t`工作区`}>
          {state.workspaces.map((item, index) => (
            <ContextMenu.Root key={item.id}>
              <ContextMenu.Trigger
                className={`kc-tab-shell${item.id === workspaceId ? ' active' : ''}`}
                draggable={editingId !== item.id}
                onDragStart={(event) => {
                  if ((event.target as HTMLElement).closest('button, input')) {
                    event.preventDefault()
                    return
                  }
                  event.dataTransfer.setData('application/x-katana-workspace', item.id)
                  event.dataTransfer.effectAllowed = 'move'
                }}
                onDragOver={(event) => {
                  if (Array.from(event.dataTransfer.types).includes('application/x-katana-workspace'))
                    event.preventDefault()
                }}
                onDrop={(event) => {
                  const sourceId = event.dataTransfer.getData('application/x-katana-workspace')
                  if (!sourceId) return
                  event.preventDefault()
                  controller.reorderWorkspaceTabs(sourceId, item.id)
                }}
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
                    <Link
                      to="/w/$workspaceId"
                      params={{ workspaceId: item.id }}
                      className="kc-tab"
                      aria-current={item.id === workspaceId ? 'page' : undefined}
                      title={nameOf(item)}
                    >
                      {nameOf(item)}
                      {item.market !== 'all' && (
                        <small className="kc-tab-market">
                          {MARKET_SCOPES.find((scope) => scope.id === item.market)?.name}
                        </small>
                      )}
                      {index < 9 && (
                        <small className="kc-tab-hotkey" aria-hidden="true">
                          ⌘{index + 1}
                        </small>
                      )}
                    </Link>
                    <button
                      type="button"
                      className="kc-tab-close"
                      onClick={() => closeTab(item.id)}
                      disabled={state.workspaces.length === 1}
                      aria-label={t`关闭${nameOf(item)}`}
                      title={
                        state.workspaces.length === 1
                          ? t({ message: '至少保留一个标签', context: 'tooltip' })
                          : t({ message: '关闭', context: 'tooltip' })
                      }
                    >
                      <X />
                    </button>
                  </>
                )}
              </ContextMenu.Trigger>
              <ContextMenu.Portal>
                <ContextMenu.Positioner className="kc-menu-positioner">
                  <ContextMenu.Popup className="k-pop" aria-label={t`${nameOf(item)}标签菜单`}>
                    <ContextMenu.Item
                      className="k-pop-item"
                      onClick={() => {
                        setDraftName(nameOf(item))
                        setEditingId(item.id)
                      }}
                    >
                      {t`重命名标签`}
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      className="k-pop-item"
                      onClick={() => closeTab(item.id)}
                      disabled={state.workspaces.length === 1}
                    >
                      {t`关闭`}
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      className="k-pop-item"
                      onClick={() => cloneTab(item.id)}
                      disabled={state.workspaces.length >= MAX_WORKSPACES}
                    >
                      {t`克隆`}
                    </ContextMenu.Item>
                    <ContextMenu.Separator className="k-pop-sep" />
                    <ContextMenu.SubmenuRoot>
                      <ContextMenu.SubmenuTrigger className="k-pop-item">
                        {t`市场`}
                        <span aria-hidden="true">›</span>
                      </ContextMenu.SubmenuTrigger>
                      <ContextMenu.Portal>
                        <ContextMenu.Positioner className="kc-menu-positioner" sideOffset={2}>
                          <ContextMenu.Popup className="k-pop" aria-label={t`工作区市场`}>
                            {MARKET_SCOPES.map((scope) => (
                              <ContextMenu.CheckboxItem
                                key={scope.id}
                                className="k-pop-item"
                                checked={item.market === scope.id}
                                closeOnClick
                                onCheckedChange={() => controller.setMarket(item.id, scope.id)}
                              >
                                <ContextMenu.CheckboxItemIndicator className="k-pop-check" keepMounted>
                                  {item.market === scope.id ? '✓' : ''}
                                </ContextMenu.CheckboxItemIndicator>
                                <span className="k-pop-label">{scope.name}</span>
                              </ContextMenu.CheckboxItem>
                            ))}
                          </ContextMenu.Popup>
                        </ContextMenu.Positioner>
                      </ContextMenu.Portal>
                    </ContextMenu.SubmenuRoot>
                  </ContextMenu.Popup>
                </ContextMenu.Positioner>
              </ContextMenu.Portal>
            </ContextMenu.Root>
          ))}
          <AddMenu
            catalog={catalog}
            canCreate={state.workspaces.length < MAX_WORKSPACES}
            pinned={workspace.pinned}
            onWidget={(kind, settings) => controller.addWidget(workspaceId, focusedPane, kind, settings)}
            onPin={(kind) => controller.togglePinned(workspaceId, kind)}
            onCreate={() => {
              createTab()
            }}
            onTemplate={(templateId) => {
              const id = controller.createWorkspaceFromTemplate(`ws-${crypto.randomUUID()}`, templateId)
              if (id) go(id)
            }}
            onNewWindow={() => openWindow()}
          />
        </nav>
        {workspace.pinned.length > 0 && (
          <nav className="kc-pinned-tools" aria-label={t`固定的面板`}>
            {workspace.pinned.map((kind) => (
              <ContextMenu.Root key={kind}>
                <ContextMenu.Trigger
                  render={
                    <button
                      type="button"
                      className="kc-pinned-tool"
                      title={t({ message: `添加${panelName(kind)}`, context: 'tooltip' })}
                      onClick={() => controller.addWidget(workspaceId, focusedPane, kind)}
                    />
                  }
                >
                  {panelName(kind)}
                </ContextMenu.Trigger>
                <ContextMenu.Portal>
                  <ContextMenu.Positioner className="kc-menu-positioner">
                    <ContextMenu.Popup className="k-pop">
                      <ContextMenu.Item
                        className="k-pop-item"
                        onClick={() => controller.togglePinned(workspaceId, kind)}
                      >
                        {t`取消固定`}
                      </ContextMenu.Item>
                    </ContextMenu.Popup>
                  </ContextMenu.Positioner>
                </ContextMenu.Portal>
              </ContextMenu.Root>
            ))}
          </nav>
        )}
        <LayoutMenu onPick={(preset) => controller.applyLayoutPreset(workspaceId, preset)} />
        <AgentInvoke controller={controller} openDialog={showDialog} open={agentInvoke} onOpenChange={setAgentInvoke} />
        <LocalServiceStatus
          summary={connectionSummary}
          onOpen={(connection) => showDialog({ type: 'connections', connection })}
        />
        <SoundToggle controller={controller} onSettings={() => showDialog({ type: 'settings', page: 'sound' })} />
        <PendingQueue controller={controller} />
        <TradeLockToggle controller={controller} />
      </header>
      <TrialBar controller={controller} />
      <WorkspaceCanvas
        workspace={workspace}
        controller={controller}
        openDialog={showDialog}
        onOpenWorkspace={openWorkspace}
      />
      <StatusBar summary={connectionSummary} onOpen={(connection) => showDialog({ type: 'connections', connection })} />
      <InspectContextMenu
        controller={controller}
        onEdit={(id) => showDialog({ type: 'settings', page: 'translations', entry: id })}
      />
      <FocusReturnContext.Provider value={() => dialogOpener.current}>
        <ShellDialogs dialog={dialog} controller={controller} onClose={() => setDialog(null)} onOpen={showDialog} />
        {/* 从命令搜索打开的窗口沿用打开命令搜索时记下的入口（不改记成命令搜索的输入框，它马上就拆了）。 */}
        <QuickSearch
          open={quickSearch}
          onClose={() => setQuickSearch(false)}
          controller={controller}
          workspace={workspace}
          openDialog={setDialog}
        />
      </FocusReturnContext.Provider>
      <CloseConfirmDialog request={closing.pending} onCancel={closing.cancel} onConfirm={closing.confirm} />
      <AlertToasts controller={controller} />
      <ReplayResultDialog
        execution={controller.execution}
        ledger={controller.ledger}
        onOpenJournal={(accountId) => controller.openInJournal(accountId)}
        zoneFor={(instrument) => replayZoneOf(state.workspaces, replay?.owner ?? null, instrument)}
      />
    </div>
  )
}
