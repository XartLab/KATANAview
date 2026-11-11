// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Menu } from '@base-ui/react/menu'
import { Trans, useLingui } from '@lingui/react/macro'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { useId, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { CatalogEntry, PanelKind } from '../panels/catalog'
import type { PanelInstance, Settings } from '../panels/kit/types'
import { boardName, isBoardPanel, parseBoard } from '../analysis/board'
import { BUILT_IN_TOOLS } from '../analysis/tools'
import { panelName } from '../panels/registry'
import { CatalogItems } from '../panels/CatalogItems'
import { AgentMark } from '../ui/AgentMark'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { TextInput } from '../ui/TextInput'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { agentActivity, parseMoment } from './agent-activity'
import { tabKeyAction } from './pane-tabs'
import { TrialMark } from './TrialMark'
import type { CloseFocus } from './use-close-confirm'

// 格子外壳照 ATAS X：一行薄头（工具条或标题 + 最大化 + 关闭），头部右键是窗口操作菜单，
// 空格子是「设置您的工作区」引导，格子内多于一个面板时底部出现 Tab 条。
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
  const code = parseSymbolRef(widget.symbol).code
  return widget.kind === 'chart' ? code : `${name} ${code}`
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
  onMaximize: () => void
  onClose: (focusAfter?: CloseFocus) => boolean
  onRename: (name: string) => void
  onReplace: (kind: PanelKind, settings?: Settings) => void
  onClone: () => void
  onMove: (direction: 'left' | 'right') => void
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
  catalog,
  focused,
  maximized,
  canMaximize,
  canClose,
  canClone,
  canMoveLeft,
  canMoveRight,
  canOpen,
  hasOtherPanes,
  trial = false,
  actions,
  children,
}: {
  widgets: readonly PanelInstance[]
  activeWidgetIndex: number
  /** 格子在工作区里的序号（从 1 起），让同名格子（两个空白区域、两张同品种图表）在读屏里分得开。 */
  position: number
  toolbar?: ReactNode
  catalog: readonly CatalogEntry[]
  focused: boolean
  maximized: boolean
  canMaximize: boolean
  canClose: boolean
  canClone: boolean
  /** 水平方向上左 / 右边有没有窗格可以换位（置灰：没有）。 */
  canMoveLeft: boolean
  canMoveRight: boolean
  canOpen: boolean
  hasOtherPanes: boolean
  /** 试穿中 Agent 新加或改过这一格（决策记录 0037）。 */
  trial?: boolean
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
  // 第三个参数给服务端渲染用（单测用 react-dom/server 渲染成字符串）：跟浏览器里读的是同一个号。
  const readAgentTouch = () => agentActivity.latest(widgets.map((item) => item.id))
  const agentTouch = useSyncExternalStore(agentActivity.subscribe, readAgentTouch, readAgentTouch)
  // 连着写不重放（#1762）：这一层还在的时候 Agent 又写了一下，括号和扫描线不从头来，只把停留续上（beat 换一下，CSS 里重放停留那一段）；
  // 停留放完就卸掉这一层。接受 / 还原是另一种样子，照常从头放。由订阅来的号推导，在渲染时调整。
  const [hand, setHand] = useState({ stamp: '', burst: '', beat: 0, live: false })
  if (hand.stamp !== agentTouch) {
    const continues = hand.live && parseMoment(agentTouch) === 'touch' && parseMoment(hand.burst) === 'touch'
    setHand({
      stamp: agentTouch,
      burst: continues ? hand.burst : agentTouch,
      beat: continues ? hand.beat + 1 : 0,
      live: agentTouch !== '',
    })
  }
  const agentMoment = hand.live ? parseMoment(hand.burst) : null

  return (
    <section
      className={`kc-panel kc-pane${focused ? ' is-focused' : ''}${widget ? '' : ' is-empty'}${trial ? ' is-trial' : ''}`}
      aria-label={t`${title}（窗格 ${position}）`}
      onPointerDown={actions.onFocus}
    >
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={<header />}
          className={`kc-panel-header${toolbar ? ' has-toolbar' : ''}`}
          title={title}
          onDoubleClick={(event) => {
            if (canMaximize && !isControl(event.target)) actions.onMaximize()
          }}
        >
          {/* 格子一直有自己的二级标题，空态的三级标题才不跳级（axe heading-order）；工具条占着头部、又没改过名时看不见，读屏照样能按标题跳到格子。 */}
          {widget && <h2 className={toolbar && !widget.title ? 'kc-visually-hidden' : 'kc-pane-title'}>{title}</h2>}
          {toolbar}
          {trial && <TrialMark />}
          {widget?.origin && widget.verified === false && (
            <AgentMark agent={widget.origin.agent} at={widget.origin.at} what="panel" onVerify={actions.onVerify} />
          )}
          <div className="kc-pane-actions">
            <IconButton label={maximized ? t`还原` : t`最大化`} onClick={actions.onMaximize} disabled={!canMaximize}>
              {maximized ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
            <IconButton label={t`关闭`} onClick={onHeaderClose} disabled={!canClose}>
              <X />
            </IconButton>
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Positioner className="kc-menu-positioner">
            <ContextMenu.Popup className="k-pop" aria-label={t`窗口菜单`}>
              <ContextMenu.Item
                className="k-pop-item"
                disabled={!widget}
                onClick={() => {
                  setDraftName(widget?.title ?? title)
                  setRenaming(true)
                }}
              >
                <Trans>重命名</Trans>
              </ContextMenu.Item>
              <ContextMenu.SubmenuRoot>
                <ContextMenu.SubmenuTrigger className="k-pop-item">
                  <Trans>替换面板</Trans>
                  <span aria-hidden="true">›</span>
                </ContextMenu.SubmenuTrigger>
                <ContextMenu.Portal>
                  <ContextMenu.Positioner className="kc-menu-positioner" sideOffset={2}>
                    <ContextMenu.Popup className="k-pop" aria-label={t`替换面板`}>
                      <CatalogItems entries={catalog} onPick={actions.onReplace} />
                    </ContextMenu.Popup>
                  </ContextMenu.Positioner>
                </ContextMenu.Portal>
              </ContextMenu.SubmenuRoot>
              <ContextMenu.Item className="k-pop-item" onClick={actions.onClone} disabled={!canClone}>
                <Trans>克隆</Trans>
              </ContextMenu.Item>
              <ContextMenu.Item className="k-pop-item" onClick={() => actions.onMove('left')} disabled={!canMoveLeft}>
                <Trans>移到左边</Trans>
              </ContextMenu.Item>
              <ContextMenu.Item className="k-pop-item" onClick={() => actions.onMove('right')} disabled={!canMoveRight}>
                <Trans>移到右边</Trans>
              </ContextMenu.Item>
              <ContextMenu.Separator className="k-pop-sep" />
              <ContextMenu.Item className="k-pop-item" onClick={() => actions.onOpen(true)} disabled={!canOpen}>
                <Trans>在新窗口中打开</Trans>
              </ContextMenu.Item>
              <ContextMenu.Item className="k-pop-item" onClick={() => actions.onOpen(false)} disabled={!canOpen}>
                <Trans>在新标签页中打开</Trans>
              </ContextMenu.Item>
              <ContextMenu.Separator className="k-pop-sep" />
              <ContextMenu.Item className="k-pop-item" onClick={() => actions.onClose()} disabled={!canClose}>
                <Trans>关闭</Trans>
              </ContextMenu.Item>
              <ContextMenu.Item className="k-pop-item" onClick={actions.onCloseOthers} disabled={!hasOtherPanes}>
                <Trans>关闭其他</Trans>
              </ContextMenu.Item>
              <ContextMenu.Item
                className="k-pop-item"
                onClick={actions.onCloseAll}
                disabled={!widget && !hasOtherPanes}
              >
                <Trans>关闭所有</Trans>
              </ContextMenu.Item>
            </ContextMenu.Popup>
          </ContextMenu.Positioner>
        </ContextMenu.Portal>
      </ContextMenu.Root>

      {widget ? (
        <div
          className="kc-pane-content"
          {...(tabbed ? { role: 'tabpanel', id: panelId, 'aria-labelledby': tabId(activeWidgetIndex) } : {})}
        >
          {children}
        </div>
      ) : (
        <div className="kc-pane-empty">
          <h2>{t`设置您的工作区`}</h2>
          <p>{t`将图表、订单簿、时间和销售或任何其他面板添加到此区域。`}</p>
          <Menu.Root modal={false}>
            <Menu.Trigger className="k-btn kc-empty-choose">{t`选择一个面板`}</Menu.Trigger>
            <Menu.Portal>
              {/* 目录比下面或上面的空地都高：不翻到上面去（上面也放不下，只剩一截滚动条），盖在按钮上把目录整个摆进窗口 */}
              <Menu.Positioner
                side="bottom"
                align="center"
                sideOffset={4}
                collisionAvoidance={{ side: 'shift', align: 'shift', fallbackAxisSide: 'none' }}
                className="kc-menu-positioner"
              >
                <Menu.Popup className="k-pop" aria-label={t`选择一个面板`}>
                  <CatalogItems entries={catalog} onPick={actions.onChoose} />
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>
      )}

      {tabbed && (
        <div role="tablist" className="kc-widget-tabs" aria-label={t`格子内的面板`}>
          {widgets.map((item, index) => {
            const active = index === activeWidgetIndex
            const label = widgetLabel(item)
            return (
              <div
                key={item.id}
                role="tab"
                id={tabId(index)}
                aria-selected={active}
                aria-controls={panelId}
                aria-keyshortcuts="Delete"
                tabIndex={active ? 0 : -1}
                title={label}
                className={`kc-widget-tab${active ? ' active' : ''}`}
                onKeyDown={(event) => onTabKey(event, index)}
              >
                <span className="kc-widget-tab-label">{label}</span>
                {/* 关闭的 × 只给鼠标：tab 里再放按钮是嵌套的可交互元素（axe nested-interactive）。键盘用 Delete，或格子头的「关闭」。 */}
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
      )}
      {focused && (
        <span className="kc-pane-brackets" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
      )}
      {/* Agent 的手（agent-activity.ts）：Agent 刚写过这一格里的面板，四角括号亮起、一道扫描线扫过，过一会儿自己退掉；
          人接受或还原了试穿，括号换一种样子再盖一个「已接受 / 已还原」。
          一串写入的第一个号当 key。纯装饰，读屏靠面板头上常驻的「Agent · 未核对」。 */}
      {agentMoment && (
        <span
          key={hand.burst}
          className={`kc-pane-agent is-${agentMoment}`}
          data-agent-touch={agentTouch}
          data-beat={hand.beat % 2 === 1 ? 'odd' : 'even'}
          aria-hidden="true"
          onAnimationEnd={(event) => {
            // 只认这一层自己的停留放完；括号、扫描线、章的动画也会冒泡上来。
            if (event.target === event.currentTarget) setHand((current) => ({ ...current, live: false }))
          }}
        >
          <i />
          <i />
          <i />
          <i />
          {agentMoment === 'touch' ? (
            <b />
          ) : (
            <em>{agentMoment === 'accept' ? <Trans>已接受</Trans> : <Trans>已还原</Trans>}</em>
          )}
        </span>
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
    </section>
  )
}
