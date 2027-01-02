// SPDX-License-Identifier: AGPL-3.0-only
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsTrigger,
} from '@katana-ui/react'
import { PanelFrame, PanelFrameBody, PanelFrameHeader } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { FloatButton } from './FloatingPane'
import { Minimize2, X } from 'lucide-react'
import { Activity, useContext, useId, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { CatalogEntry, PanelKind } from '../../panels/catalog'
import { MenuEntries } from '../../panels/kit/toolbar/MenuEntries'
import { PanelMenuContext } from '../../panels/kit/toolbar/panel-menu-context'
import { symbolCode, symbolTitle } from '../../panels/kit/symbol/symbol-identity'
import { useDirectoryView } from '../../connections/sources/data-sources'
import type { PanelContext, PanelInstance, Settings } from '../../panels/kit/types'
import { panelMenuEntries } from '../../panels/panel-menu'
import { ACCOUNT_TABLES, askAgent, panelQuestion } from '../../panels/kit/ask-agent'
import { PanelHostContext } from '../../panels/kit/host'
import { boardName, isBoardPanel, parseBoard } from '../../analysis/board'
import { BUILT_IN_TOOLS } from '../../analysis/tools'
import { panelName } from '../../panels/registry'
import { CatalogItems } from '../../panels/CatalogItems'
import { AgentMark } from '../../ui/AgentMark'
import { Led } from '../../ui/Led'
import { markTone } from '../../panels/kit/attention'
import { Button, buttonClass } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { TextInput } from '../../ui/TextInput'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { matchHotkey } from '../../hotkeys/match'
import { tabKeyAction } from './pane-tabs'
import type { PaneDirection } from './split-tree'
import { PaneTabs } from './PaneTabs'
import { useStackedHead } from './use-stacked-head'
import { TrialMark } from '../TrialMark'
import { markText, NO_TAB_MARKS, type TabMarks } from '../follow/tab-attention'
import type { CloseFocus } from '../close/use-close-confirm'

// 格子外壳照 ATAS X：一行薄头（标签 + 工具条或标题 + 关闭），头部右键是窗口操作菜单，空格子是「设置您的工作区」引导。
// 格子内多于一个面板时标签排在头部最左、跟工具条同一行（#2138，用户 2026-11-19：不为标签多占一行，做减法）：
// 底部不再有标签条；工具条按宽度把工具收进「»」，标签占的宽度由它让。头部不放常驻的「最大化」（双击头部、面板菜单里有），最大化以后才出「还原」。
// Tab 条照 WAI-ARIA APG 的 Tabs 模式：tablist 里只有 tab，焦点只停在当前标签上（其余 tabindex -1），箭头切换、Delete 关闭；
// 面板内容是对应的 tabpanel。点击由 KatanaUI Tabs 处理，拖动由 WorkspaceCanvas 处理。

/** 标签上写 A 股简称要用的那两样（品种目录里的 venue、name）。 */
type SymbolNames = Parameters<typeof symbolTitle>[1]

/**
 * 标签上写品种的显示代码，不带 `.场所`（内部引用，不是给人看的）。图表的标签就是品种名（照 TradingView 的标签页），
 * 别的看品种的面板是「面板名 品种」（同一个格子里叠着几个面板时要认得出谁是谁）；账户级的表只写面板名。
 */
export function widgetLabel(widget: PanelInstance, instrument?: SymbolNames | null): string {
  if (widget.title) return widget.title
  // 分析面板放着一份内置工具时，名字就是工具的名字：同一格里叠着几个工具（如四个榜单）时认得出谁是谁，
  // 也不用为了这个给面板另起名字（起了名字，格子头上会多出一个跟工具下拉重复的标题，占掉一截宽度）。
  // 看板（分析面板里的组件网格）：名字是那份看板的名字。
  const board =
    widget.kind === 'analysis' && isBoardPanel(widget.config.settings) ? parseBoard(widget.config.settings.board) : null
  if (board) return boardName(board)
  const toolId = widget.kind === 'analysis' ? widget.config.settings.tool : undefined
  if (typeof toolId === 'string' && toolId !== '' && !widget.config.settings.definition) {
    const tool = BUILT_IN_TOOLS.find((item) => item.id === toolId)
    if (tool) return tool.name
  }
  const name = panelName(widget.kind)
  if (!widget.symbol || ACCOUNT_TABLES.includes(widget.kind)) return name
  const code = symbolCode(widget.symbol)
  return widget.kind === 'chart' ? symbolTitle(code, instrument) : `${name} ${code}`
}

/**
 * 头部标签上的字：只写面板名（改过名的写改的名），品种就在紧挨着的工具条上，不写第二遍（#2138）。
 * 图表的名字就是品种代码，照旧。拖动的影子、悬停提示用全名（widgetLabel）。
 */
export function tabLabel(widget: PanelInstance, instrument?: SymbolNames | null): string {
  if (widget.title || widget.kind === 'chart') return widgetLabel(widget, instrument)
  return panelName(widget.kind)
}

/**
 * 切换、关闭都会换掉当前面板，整个格子（连同这条 Tab 条）按新面板重建，焦点得在重建后交给新的当前标签。
 * 格子外面的容器不跟着重建，从它往下找。
 */
function focusTabAfter(from: HTMLElement, next: number) {
  const host = from.closest('section')?.parentElement
  requestAnimationFrame(() => tabIn(host, next)?.focus())
}

// 按 data-index（页签在格子里的序号）找：放不下的页签收进了「…」，tablist 里的次序不等于格子里的次序（#2357）。
const tabIn = (host: Element | null | undefined, index: number) =>
  host?.querySelector<HTMLElement>(`[role="tab"][data-index="${index}"]`) ?? null

/**
 * 改过的面板先弹确认框（#750）：确认关了，焦点落到关掉以后的相邻标签（跟当场关一样）；取消了回到按下去的那个控件。
 * 外层容器在按下去时就记下（关掉以后格子重建，from 已经不在页面上了）。
 */
function focusAfterClose(from: HTMLElement, next: number): CloseFocus {
  const host = from.closest('section')?.parentElement
  return (closed) => (closed ? tabIn(host, next) : from.isConnected ? from : null)
}

export type PaneFrameActions = {
  onFocus: () => void
  onChoose: (kind: PanelKind, settings?: Settings) => void
  onSelectTab: (index: number) => void
  /**
   * 关面板的两个入口返回是不是当场关了：改过的面板先弹确认框（#750），这时是 false，焦点不挪，
   * 等确认框关上以后按 focusAfter 落（给了的话）。
   */
  onCloseTab: (index: number, focusAfter?: CloseFocus) => boolean
  /** 把第 index 个标签挪到第 to 个位置（Alt+← / Alt+→）。 */
  onMoveTab: (index: number, to: number) => boolean
  onMaximize: () => void
  onClose: (focusAfter?: CloseFocus) => boolean
  onRename: (name: string) => void
  onReplace: (kind: PanelKind, settings?: Settings) => void
  onClone: () => void
  onMove: (direction: PaneDirection) => void
  onSplit: (side: 'right' | 'down') => void
  onMerge: (direction: PaneDirection) => void
  onOpen: (newWindow: boolean) => void
  onCloseOthers: () => void
  onCloseAll: () => void
  /** 人点「标为已核对」：当前面板上的「Agent · 未核对」（#712）。 */
  onVerify: () => void
}

export function PaneFrame({
  widgets,
  activeWidgetIndex,
  position,
  toolbar,
  showsOwnTitle = false,
  catalog,
  focused,
  maximized,
  canMaximize,
  canClose,
  canClone,
  canMove,
  canMerge,
  canOpen,
  hasOtherPanes,
  trial = false,
  attention = NO_TAB_MARKS,
  ctx = null,
  actions,
  children,
}: {
  widgets: readonly PanelInstance[]
  activeWidgetIndex: number
  /** 格子在工作区里的序号（从 1 起），让同名格子（两个空白区域、两张同品种图表）在读屏里分得开。 */
  position: number
  toolbar?: ReactNode
  /** 工具条上已经写着认得出这个面板的标题（PanelSpec.showsOwnTitle）：头部不再写名字，只给读屏。 */
  showsOwnTitle?: boolean
  catalog: readonly CatalogEntry[]
  focused: boolean
  maximized: boolean
  canMaximize: boolean
  canClose: boolean
  canClone: boolean
  /** 四个方向上有没有窗格可以换位（置灰：没有）。 */
  canMove: Record<PaneDirection, boolean>
  /** 四个方向上有没有共用一整条边、合得下的格子（置灰：没有）。 */
  canMerge: Record<PaneDirection, boolean>
  canOpen: boolean
  hasOtherPanes: boolean
  /** 试穿中 Agent 新加或改过这一格（决策记录 0037）。 */
  trial?: boolean
  /** 看不见的页签上记着的事（#2291，tab-attention.ts）：面板 id → 每类几次；没在前面的页签上点灯。 */
  attention?: TabMarks
  /** 活动面板的上下文：面板菜单的设置、模板、联动组要用它；空格子没有。 */
  ctx?: PanelContext | null
  actions: PaneFrameActions
  children?: ReactNode
}) {
  const { t } = useLingui()
  const directory = useDirectoryView()
  const widget = widgets[activeWidgetIndex] ?? null
  const title = widget ? widgetLabel(widget) : t`空白区域`
  const [renamingId, setRenamingId] = useState<string>()
  const renaming = !!widget && widget.id === renamingId
  if (renamingId && !renaming) setRenamingId(undefined)
  const setRenaming = (open: boolean) => setRenamingId(open ? widget?.id : undefined)
  const [draftName, setDraftName] = useState('')
  const isControl = (target: EventTarget) =>
    target instanceof Element && !!target.closest('button,input,select,textarea,[role="button"]')
  const ids = useId()
  const tabId = (index: number) => `${ids}tab-${index}`
  const panelId = (index: number) => `${ids}panel-${index}`
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const move = matchHotkey(event, ['paneTabs'])
    if (move) {
      // 浏览器里 Alt+← 是「后退」：标签上按它是挪标签，不往外走。挪到头了也吞掉，免得整页后退。
      event.preventDefault()
      const to = index + (move === 'paneTabs.moveLeft' ? -1 : 1)
      if (to >= 0 && to < widgets.length && actions.onMoveTab(index, to)) focusTabAfter(event.currentTarget, to)
      return
    }
    const action = tabKeyAction(event.key, index, widgets.length)
    if (!action) return
    event.preventDefault()
    const next = action.type === 'select' ? action.index : Math.min(action.index, widgets.length - 2)
    if (action.type === 'select') actions.onSelectTab(action.index)
    else if (!actions.onCloseTab(action.index, focusAfterClose(event.currentTarget, next))) return
    focusTabAfter(event.currentTarget, next)
  }
  // 头部的「关闭」：格子里有几个标签时关掉当前这个，焦点跟 Delete 一样落到相邻的标签；只剩一个面板时整格关掉，没有标签可落。
  const onHeaderClose = (event: MouseEvent<HTMLButtonElement>) => {
    const next = Math.min(activeWidgetIndex, widgets.length - 2)
    const closed = actions.onClose(widgets.length > 1 ? focusAfterClose(event.currentTarget, next) : undefined)
    if (closed && widgets.length > 1) focusTabAfter(event.currentTarget, next)
  }
  const tabbed = widgets.length > 1
  // 页签加工具一行放得下就一行，放不下才把工具落到第二行（use-stacked-head.ts）。
  const { head: headRef, stacked } = useStackedHead(tabbed)
  // 名字只在两种时候藏起来（仍留给读屏）：叠了几个面板，名字写在标签上；工具条自己写着认得出它的标题、又没改过名（#2281）。
  const heading = widget?.kind === 'orderTicket' && toolbar ? tabLabel(widget) : title
  const titleHidden = tabbed || (!!toolbar && showsOwnTitle && !widget?.title)
  const host = useContext(PanelHostContext)
  const menu = panelMenuEntries(ctx, {
    catalog,
    ...(host
      ? {
          ask: (from: PanelContext) =>
            askAgent(host, from.openDialog, panelQuestion(from, panelName(from.instance.kind))),
        }
      : {}),
    hasPanel: widget !== null,
    add: actions.onChoose,
    maximize: actions.onMaximize,
    maximized,
    canMaximize,
    rename: () => {
      setDraftName(widget?.title ?? title)
      setRenaming(true)
    },
    replace: actions.onReplace,
    clone: actions.onClone,
    canClone,
    move: actions.onMove,
    canMove,
    split: actions.onSplit,
    // 克隆与拆分都多出一格，能不能做是同一个条件：格子还没满。
    canSplit: canClone,
    merge: actions.onMerge,
    canMerge,
    open: actions.onOpen,
    canOpen,
    close: () => actions.onClose(),
    canClose,
    closeOthers: actions.onCloseOthers,
    hasOtherPanes,
    closeAll: actions.onCloseAll,
  })

  // 格子里有几个面板时，页签按自然宽度排、名字写全；页签加当前页签的工具一行放得下就同一行（跟只有一个面板时一样，不多占一行，#2138），
  // 放不下才把工具落到第二行（#2357：原来一律挤在一行，名字被工具挤成「仓… 订…」）。页签自己一行也放不下的收进「…」（PaneTabs），当前页签始终可见。
  // tablist 里只有 tab（pane-drag 按 data-index 认是第几个）。
  const tabItems = widgets.map((item) => {
    const mark = item.id === widget?.id ? undefined : attention[item.id]
    const news = mark && markTone(mark) ? markText(mark) : null
    const listed = item.symbol ? directory.byRef.get(item.symbol) : null
    const name = widgetLabel(item, listed)
    return { name: tabLabel(item, listed), full: news ? t`${name}（${news}）` : name, mark: news ? mark! : null }
  })
  const renderTab = (index: number) => {
    const item = widgets[index]
    const active = index === activeWidgetIndex
    // 没在前面的页签有事时点灯（#2291）：灯不单靠颜色，读屏名字与悬停提示后面写上是什么事。
    const mark = active ? undefined : attention[item.id]
    const tone = markTone(mark)
    const news = mark && tone ? markText(mark) : null
    const full = tabItems[index].full
    return (
      <TabsTrigger
        bare
        value={String(index)}
        key={item.id}
        data-index={index}
        // 条上可能只画了一部分页签：位置与总数按格子里全部页签计（#2357）。
        aria-posinset={index + 1}
        aria-setsize={widgets.length}
        id={tabId(index)}
        aria-controls={panelId(index)}
        aria-keyshortcuts="Delete Alt+ArrowLeft Alt+ArrowRight"
        aria-label={full}
        tabIndex={active ? 0 : -1}
        title={full}
        className={`kc-widget-tab${active ? ' active' : ''}`}
        onKeyDown={(event) => onTabKey(event, index)}
        // 中键关标签（浏览器、VS Code 的习惯）。
        onAuxClick={(event) => {
          if (event.button !== 1) return
          event.preventDefault()
          actions.onCloseTab(index)
        }}
        // 头部右键是当前面板的菜单：在别的标签上右键先切过去（这一下不出菜单），免得菜单对着的不是点的那个。
        onContextMenu={(event) => {
          if (active) return
          event.preventDefault()
          event.stopPropagation()
          actions.onSelectTab(index)
        }}
      >
        {tone && news && (
          <span className="kc-widget-tab-mark">
            <Led small state={tone} label={news} />
          </span>
        )}
        <span className="kc-widget-tab-label">{tabItems[index].name}</span>
        {/* 关闭的 × 只给鼠标，悬停才出（当前标签常出）：tab 里再放按钮是嵌套的可交互元素（axe nested-interactive）。键盘用 Delete，或格子头的「关闭」。 */}
        <span
          className="kc-widget-tab-close"
          aria-hidden="true"
          onClick={(event) => {
            event.stopPropagation()
            actions.onCloseTab(index)
          }}
        >
          ×
        </span>
      </TabsTrigger>
    )
  }
  const tabs = tabbed && (
    <PaneTabs
      label={t`格子内的面板`}
      inline={!stacked}
      toolsInRow={!stacked && !!toolbar}
      items={tabItems}
      active={activeWidgetIndex}
      onSelect={actions.onSelectTab}
      renderTab={renderTab}
    />
  )

  const onHeadDoubleClick = (event: MouseEvent<HTMLElement>) => {
    if (canMaximize && !isControl(event.target)) actions.onMaximize()
  }
  const actionButtons = (
    <>
      {widget && <FloatButton />}
      {/* 最大化不常驻（双击头部、面板菜单）；最大化以后要找得回去，才出「还原」。 */}
      {maximized && (
        <IconButton label={t`还原`} onClick={actions.onMaximize}>
          <Minimize2 />
        </IconButton>
      )}
      <IconButton label={t`关闭`} onClick={onHeaderClose} disabled={!canClose}>
        <X />
      </IconButton>
    </>
  )
  const header = (
    <PanelFrameHeader
      className={`kc-panel-header${tabbed ? ' is-tabbed' : ''}${stacked ? ' is-stacked' : ''}`}
      title={title}
      heading={widget ? heading : undefined}
      // 格子一直有自己的二级标题，空态的三级标题才不跳级（axe heading-order）；看不见时读屏照样能按标题跳到格子。
      headingHidden={titleHidden}
      classNames={{
        title: titleHidden ? 'kc-visually-hidden' : 'kc-pane-title',
        actions: 'kc-pane-actions',
      }}
      // 叠了几个面板：一行放得下，页签与工具条同在这一行；放不下，工具条由 CSS 换到第二行。工具条在树里的位置不随之变：
      // 一重建，里面正拿着焦点的按钮（面板菜单）就丢了焦点。一个面板：一行。
      toolbar={
        tabbed ? (
          <>
            {tabs}
            {toolbar && <div className="kc-pane-toolrow">{toolbar}</div>}
          </>
        ) : (
          toolbar
        )
      }
      actions={actionButtons}
      onDoubleClick={tabbed ? undefined : onHeadDoubleClick}
    >
      {trial && <TrialMark />}
      {widget?.origin && widget.verified === false && (
        <AgentMark agent={widget.origin.agent} at={widget.origin.at} what="panel" onVerify={actions.onVerify} />
      )}
    </PanelFrameHeader>
  )
  // 右键菜单与双击最大化对两行一起管（工具条空白处的右键本来就冒泡到头部）。
  const head = tabbed ? (
    <div ref={headRef} className={`kc-pane-head${stacked ? ' is-stacked' : ''}`} onDoubleClick={onHeadDoubleClick}>
      {header}
    </div>
  ) : (
    header
  )

  const content = (
    <>
      <PanelMenuContext.Provider value={menu}>
        <ContextMenu>
          <ContextMenuTrigger asChild>{head}</ContextMenuTrigger>
          <ContextMenuContent aria-label={t`面板菜单`}>
            <MenuEntries entries={menu} />
          </ContextMenuContent>
        </ContextMenu>
      </PanelMenuContext.Provider>

      {widget ? (
        <PanelFrameBody className="kc-pane-content">
          {tabbed
            ? widgets.map((item, index) => {
                const active = index === activeWidgetIndex
                const retain = item.kind === 'watchlist' || item.kind === 'symbolDetails'
                return (
                  <TabsContent
                    key={item.id}
                    value={String(index)}
                    id={panelId(index)}
                    aria-labelledby={tabId(index)}
                    className="kc-pane-tab-content"
                    forceMount={retain || undefined}
                  >
                    {retain ? <QuoteTab>{active ? children : null}</QuoteTab> : active ? children : null}
                  </TabsContent>
                )
              })
            : children}
        </PanelFrameBody>
      ) : (
        <PanelFrameBody className="kc-pane-empty">
          <h2>{t`设置您的工作区`}</h2>
          <p>{t`将图表、订单簿、时间和销售或任何其他面板添加到此区域。`}</p>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              className={buttonClass({ className: 'kc-empty-choose' })}
            >{t`选择一个面板`}</DropdownMenuTrigger>
            {/* 目录比下面或上面的空地都高：Radix 放不下就翻到空地更大的一边（TradingView 的菜单也翻），高度取那一边的可用高度、列表在里面滚动；
                min-h 保底，两边都窄时目录也不被压成只剩搜索框（#1849 审查）。2026-11-13 起不再是「只平移不翻转」（Radix 没有这个选项） */}
            <DropdownMenuContent
              side="bottom"
              align="center"
              sideOffset={4}
              avoidCollisions
              collisionPadding={8}
              className="min-h-[min(240px,calc(100dvh-16px))]"
              role="presentation"
            >
              <CatalogItems entries={catalog} onPick={actions.onChoose} label={t`选择一个面板`} />
            </DropdownMenuContent>
          </DropdownMenu>
        </PanelFrameBody>
      )}
    </>
  )
  return (
    <PanelFrame
      className={`kc-panel kc-pane${focused ? ' is-focused' : ''}${widget ? '' : ' is-empty'}${trial ? ' is-trial' : ''}`}
      focused={focused}
      aria-label={t`${title}（窗格 ${position}）`}
      onPointerDown={actions.onFocus}
    >
      {tabbed ? (
        <Tabs
          bare
          className="contents"
          value={String(activeWidgetIndex)}
          activationMode="manual"
          onValueChange={(value) => actions.onSelectTab(Number(value))}
        >
          {content}
        </Tabs>
      ) : (
        content
      )}
      <ConsoleDialog
        open={renaming}
        onOpenChange={setRenaming}
        title={t`重命名`}
        description={t({ message: '修改此面板的名称，留空恢复默认名称。', context: 'tooltip' })}
        width={340}
        footer={
          <>
            <Button onClick={() => setRenaming(false)}>{t`取消`}</Button>
            <Button
              variant="primary"
              onClick={() => {
                actions.onRename(draftName)
                setRenaming(false)
              }}
            >
              {t`确定 ⏎`}
            </Button>
          </>
        }
      >
        <form
          className="k-dlg-body"
          onSubmit={(event) => {
            event.preventDefault()
            actions.onRename(draftName)
            setRenaming(false)
          }}
        >
          <TextInput
            aria-label={t`面板名称`}
            value={draftName}
            maxLength={64}
            autoFocus
            onChange={(event) => setDraftName(event.target.value)}
          />
        </form>
      </ConsoleDialog>
    </PanelFrame>
  )
}

// 只保留访问过的行情内容，切走后暂停行情订阅，删签即释放。交易表单不留在后台。
function QuoteTab({ children }: { children: ReactNode }) {
  const [last, setLast] = useState<ReactNode>(null)
  if (children && children !== last) setLast(children)
  return <Activity mode={children ? 'visible' : 'hidden'}>{children ?? last}</Activity>
}
