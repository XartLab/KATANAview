// SPDX-License-Identifier: AGPL-3.0-only
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@katana-ui/react'
import { PanelFrame, PanelFrameBody, PanelFrameHeader } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { ArrowLeft, ArrowRight, Minimize2, Pin, X } from 'lucide-react'
import { useId, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import { MenuEntries } from '../panels/kit/MenuEntries'
import { PanelMenuContext } from '../panels/kit/panel-menu-context'
import { symbolCode } from '../panels/kit/symbol-identity'
import type { PanelContext, PanelInstance, Settings } from '../panels/kit/types'
import { panelMenuEntries } from '../panels/panel-menu'
import { boardName, isBoardPanel, parseBoard } from '../analysis/board'
import { BUILT_IN_TOOLS } from '../analysis/tools'
import { panelName } from '../panels/registry'
import { CatalogItems } from '../panels/CatalogItems'
import { AgentMark } from '../ui/AgentMark'
import { Led } from '../ui/Led'
import { markTone } from '../panels/kit/attention'
import { Button, buttonClass } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { TextInput } from '../ui/TextInput'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { matchHotkey } from '../hotkeys/match'
import { tabKeyAction } from './pane-tabs'
import type { PaneDirection } from './split-tree'
import { TrialMark } from './TrialMark'
import { markText, NO_TAB_MARKS, type TabMarks } from './tab-attention'
import type { CloseFocus } from './use-close-confirm'

// 格子外壳照 ATAS X：一行薄头（标签 + 工具条或标题 + 关闭），头部右键是窗口操作菜单，空格子是「设置您的工作区」引导。
// 格子内多于一个面板时标签排在头部最左、跟工具条同一行（#2138，用户 2026-11-19：不为标签多占一行，做减法）：
// 底部不再有标签条；工具条按宽度把工具收进「»」，标签占的宽度由它让。头部不放常驻的「最大化」（双击头部、面板菜单里有），最大化以后才出「还原」。
// Tab 条照 WAI-ARIA APG 的 Tabs 模式：tablist 里只有 tab，焦点只停在当前标签上（其余 tabindex -1），箭头切换、Delete 关闭；
// 面板内容是对应的 tabpanel。鼠标点标签切换与拖动标签在 WorkspaceCanvas 里处理。

/** 数据不按品种分的面板（账户级的表、自选）：联动组给它的品种只是「点一行在图上打开」用的，标签上不写。 */
const ACCOUNT_TABLES: readonly PanelKind[] = ['accounts', 'positions', 'orders', 'trades', 'journal', 'watchlist']

/**
 * 标签上写品种的显示代码，不带 `.场所`（内部引用，不是给人看的）。图表的标签就是品种名（照 TradingView 的标签页），
 * 别的看品种的面板是「面板名 品种」（同一个格子里叠着几个面板时要认得出谁是谁）；账户级的表只写面板名。
 */
export function widgetLabel(widget: PanelInstance): string {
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
  return widget.kind === 'chart' ? code : `${name} ${code}`
}

/**
 * 头部标签上的字：只写面板名（改过名的写改的名），品种就在紧挨着的工具条上，不写第二遍（#2138）。
 * 图表的名字就是品种代码，照旧。拖动的影子、悬停提示用全名（widgetLabel）。
 */
export function tabLabel(widget: PanelInstance): string {
  if (widget.title || widget.kind === 'chart') return widgetLabel(widget)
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

const tabIn = (host: Element | null | undefined, index: number) =>
  host?.querySelectorAll<HTMLElement>('[role="tab"]')[index] ?? null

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
  /** 把这一格设成呈现区 / 取消（#2404）。 */
  onPresentArea: (on: boolean) => void
}

/**
 * 呈现位的头部控件（#2404，做法见 panels/kit/present.ts：彭博终端的后退、Launchpad 的锁定）：
 * 呈现区那一格与浮窗有后退 / 前进；当前面板占着呈现位时有「钉住」（锁定，之后不再被新的呈现替换）。
 */
export type PresentBar = {
  back: boolean
  forward: boolean
  onBack: () => void
  onForward: () => void
  /** 当前面板占着呈现位才有。 */
  onPin?: () => void
  /** 浮窗里的面板不带 presented，但也能钉住（放进工作区）。 */
  floating?: true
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
  presentArea = false,
  presentBar,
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
  /** 这一格是呈现区（#2404）：头部写「呈现区」，菜单里是「取消呈现区」。 */
  presentArea?: boolean
  presentBar?: PresentBar
  actions: PaneFrameActions
  children?: ReactNode
}) {
  const { t } = useLingui()
  const widget = widgets[activeWidgetIndex] ?? null
  const title = widget ? widgetLabel(widget) : t`空白区域`
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState('')
  const isControl = (target: EventTarget) =>
    target instanceof Element && !!target.closest('button,input,select,textarea,[role="button"]')
  const ids = useId()
  const tabId = (index: number) => `${ids}tab-${index}`
  const panelId = `${ids}panel`
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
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
  // 名字只在两种时候藏起来（仍留给读屏）：叠了几个面板，名字写在标签上；工具条自己写着认得出它的标题、又没改过名（#2281）。
  const titleHidden = tabbed || (!!toolbar && showsOwnTitle && !widget?.title)
  const menu = panelMenuEntries(ctx, {
    catalog,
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
    presentArea,
    setPresentArea: actions.onPresentArea,
    // 浮窗不是格子：它的菜单里没有「设为呈现区」。
    canPresentArea: !presentBar || presentArea,
    pin: widget?.presented ? presentBar?.onPin : undefined,
  })

  // 标签排在头部最左（#2138）。tablist 里只有 tab（pane-drag 按它在兄弟里的序号认是第几个）。
  const tabs = tabbed && (
    <div role="tablist" className="kc-widget-tabs" aria-label={t`格子内的面板`}>
      {widgets.map((item, index) => {
        const active = index === activeWidgetIndex
        // 没在前面的页签有事时点灯（#2291）：灯不单靠颜色，读屏名字与悬停提示后面写上是什么事。
        const mark = active ? undefined : attention[item.id]
        const tone = markTone(mark)
        const news = mark && tone ? markText(mark) : null
        const name = widgetLabel(item)
        const shown = item.presented ? t`${name}（呈现中，新的呈现会替换它）` : name
        const full = news ? t`${shown}（${news}）` : shown
        return (
          <div
            key={item.id}
            role="tab"
            id={tabId(index)}
            aria-selected={active}
            aria-controls={panelId}
            aria-keyshortcuts="Delete Alt+ArrowLeft Alt+ArrowRight"
            aria-label={full}
            tabIndex={active ? 0 : -1}
            title={full}
            className={`kc-widget-tab${active ? ' active' : ''}${item.presented ? ' is-presented' : ''}`}
            onKeyDown={(event) => onTabKey(event, index)}
            // 中键关标签（浏览器、VS Code 的习惯）。
            onAuxClick={(event) => {
              if (event.button !== 1) return
              event.preventDefault()
              actions.onCloseTab(index)
            }}
            // 头部右键是当前面板的菜单：在别的标签上右键先切过去（切换会重建格子，这一下不出菜单），免得菜单对着的不是点的那个。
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
            <span className="kc-widget-tab-label">{tabLabel(item)}</span>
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
          </div>
        )
      })}
    </div>
  )

  return (
    <PanelFrame
      className={`kc-panel kc-pane${focused ? ' is-focused' : ''}${widget ? '' : ' is-empty'}${trial ? ' is-trial' : ''}`}
      focused={focused}
      brackets={focused}
      classNames={{ brackets: 'kc-pane-brackets' }}
      aria-label={t`${title}（窗格 ${position}）`}
      onPointerDown={actions.onFocus}
    >
      <PanelMenuContext.Provider value={menu}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <PanelFrameHeader
              className="kc-panel-header"
              title={title}
              heading={widget ? title : undefined}
              // 格子一直有自己的二级标题，空态的三级标题才不跳级（axe heading-order）；看不见时读屏照样能按标题跳到格子。
              headingHidden={titleHidden}
              classNames={{
                title: titleHidden ? 'kc-visually-hidden' : 'kc-pane-title',
                actions: 'kc-pane-actions',
              }}
              toolbar={
                tabbed || toolbar ? (
                  <>
                    {tabs}
                    {toolbar}
                  </>
                ) : undefined
              }
              actions={
                <>
                  {presentArea && (
                    <span className="kc-present-tag" title={t`呈现区：对话里打开的内容在这一格里替换当前呈现`}>
                      {t`呈现区`}
                    </span>
                  )}
                  {presentBar && (
                    <>
                      <IconButton label={t`后退`} onClick={presentBar.onBack} disabled={!presentBar.back}>
                        <ArrowLeft />
                      </IconButton>
                      <IconButton label={t`前进`} onClick={presentBar.onForward} disabled={!presentBar.forward}>
                        <ArrowRight />
                      </IconButton>
                      {(widget?.presented || presentBar.floating) && presentBar.onPin && (
                        <IconButton label={t`钉住（锁定，不再被新的呈现替换）`} onClick={presentBar.onPin}>
                          <Pin />
                        </IconButton>
                      )}
                    </>
                  )}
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
              }
              onDoubleClick={(event) => {
                if (canMaximize && !isControl(event.target)) actions.onMaximize()
              }}
            >
              {trial && <TrialMark />}
              {widget?.origin && widget.verified === false && (
                <AgentMark agent={widget.origin.agent} at={widget.origin.at} what="panel" onVerify={actions.onVerify} />
              )}
            </PanelFrameHeader>
          </ContextMenuTrigger>
          <ContextMenuContent aria-label={t`面板菜单`}>
            <MenuEntries entries={menu} />
          </ContextMenuContent>
        </ContextMenu>
      </PanelMenuContext.Provider>

      {widget ? (
        <PanelFrameBody
          className="kc-pane-content"
          {...(tabbed ? { role: 'tabpanel', id: panelId, 'aria-labelledby': tabId(activeWidgetIndex) } : {})}
        >
          {children}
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
