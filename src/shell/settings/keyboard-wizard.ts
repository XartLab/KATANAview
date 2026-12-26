// SPDX-License-Identifier: AGPL-3.0-only
import { activeWorkspace, findWidget, type ConsoleWorkspace } from '../../workspace/model'
import type { ActionResult, PanelInstance } from '../../panels/kit/types'
import type { ConsoleController } from '../../workspace/store'

// 键盘精灵（#2235）：照通达信的键盘精灵——在行情界面任意处直接敲字母或数字，弹出品种检索，回车跳到那只票（同联动组的面板一起换）；
// F10 打开当前品种的资料（品种详情）。通达信的 F10 是「F10 个股资料」（用户熟悉的键位；通达信客户端的行为，没有逐项核对，待核对）。
// 图表聚焦时的打字开搜是图表自己的键盘处理（ChartBody），它先办、preventDefault；到这里的是焦点在别处的。

/** 这些里面敲字是在打字或用控件自己的键盘（输入框、菜单、列表框、对话框……），不拦。 */
const TYPING_TARGET =
  'input,textarea,select,[contenteditable],[role="dialog"],[role="menu"],[role="listbox"],[role="combobox"],[role="textbox"],[role="searchbox"],[role="spinbutton"]'

type WizardEvent = {
  key: string
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  isComposing?: boolean
  defaultPrevented: boolean
  target: EventTarget | { closest?: (selector: string) => unknown } | null
}

/** 这次按键是不是要开检索：单个字母或数字、不带修饰键、没人办过、不是输入法在组字、焦点不在输入类的控件里；是就返回这个字符。 */
export function wizardKey(event: WizardEvent): string | null {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return null
  if (!/^[a-zA-Z0-9]$/.test(event.key)) return null
  if ((event.target as Element | null)?.closest?.(TYPING_TARGET)) return null
  return event.key
}

/**
 * 自己拿字母和数字键当快捷键的面板（研究白板：工具栏标着 1–9 与字母选工具，#2271）：它在焦点格子里时，敲字留给它，不开品种检索。
 * 想换品种就把焦点移到别的格子，或用命令搜索。图表自己处理打字开搜（ChartBody），不在这里。
 */
export const OWN_TYPING_PANELS: ReadonlySet<string> = new Set(['whiteboard'])

/** 焦点格子当前的面板是不是自己拿敲字键的（OWN_TYPING_PANELS）。 */
export function focusedPanelOwnsTyping(workspace: ConsoleWorkspace): boolean {
  const { panes, focusedPaneId } = workspace.layout
  const focused = panes.find((pane) => pane.id === focusedPaneId)
  const active = focused?.widgets[focused.activeWidgetIndex]
  return active !== undefined && OWN_TYPING_PANELS.has(active.kind)
}

/**
 * 看得出「换了品种」的面板：自己画这个品种的行情、盘口、成交、资料或下单。看板、自选、日志这类不画某一个品种，
 * 敲字换它们的品种用户什么也看不到（按键像被吞了），所以不算。名单是照面板的用途列的；工具条上带「品种」的面板要么在这里，
 * 要么在单测（keyboard-wizard.test.ts）里写明不算的理由，新面板漏了单测会红。
 */
export const SYMBOL_VIEWS: ReadonlySet<string> = new Set([
  'chart',
  'symbolDetails',
  'orderBook',
  'dom',
  'depthChart',
  'bookDelta',
  'bidAskTape',
  'smartTape',
  'allPrices',
  'marketStats',
  'liquidityStats',
  'volumeStats',
  'tradesLiquidations',
  'orderTicket',
  'heatmap',
])

/**
 * 敲出来的品种要换给谁：焦点格子当前的面板是画某个品种的（SYMBOL_VIEWS）就是它；不是（自选、看板、日志……）就换工作区里第一张图表，
 * 没有图表换第一个画品种的面板（联动组里的面板跟着换）。一个都没有是 null：检索照样弹，选中后由 placeWizardChart 开一张图表放这个品种（按键不能被吞）。
 */
export function wizardTarget(workspace: ConsoleWorkspace): PanelInstance | null {
  const { panes, focusedPaneId } = workspace.layout
  const focused = panes.find((pane) => pane.id === focusedPaneId)
  const active = focused?.widgets[focused.activeWidgetIndex]
  if (active && SYMBOL_VIEWS.has(active.kind)) return active
  const all = panes.flatMap((pane) => pane.widgets)
  return all.find((widget) => widget.kind === 'chart') ?? all.find((widget) => SYMBOL_VIEWS.has(widget.kind)) ?? null
}

/**
 * Alt+A（在现价添加提醒）在焦点不在图里时落到哪张图：焦点格子当前的面板是图表就是它，否则工作区里第一张有品种的图表。
 * 没有（没有图，或图还没选品种）是 null。
 */
export function alertChartTarget(workspace: ConsoleWorkspace): PanelInstance | null {
  const { panes, focusedPaneId } = workspace.layout
  const focused = panes.find((pane) => pane.id === focusedPaneId)
  const active = focused?.widgets[focused.activeWidgetIndex]
  const charts = panes
    .flatMap((pane) => pane.widgets)
    .filter((widget) => widget.kind === 'chart' && widget.symbol !== null)
  return active && active.kind === 'chart' && active.symbol !== null ? active : (charts[0] ?? null)
}

/** 键盘精灵在没有可换面板的工作区里选中了品种：开一张图表（加到当前窗格，照「打开面板」的做法）并放上这个品种。返回的是失败原因，成功是 null。 */
export function placeWizardChart(
  controller: Pick<ConsoleController, 'showPanel' | 'panelAction'>,
  symbol: string,
): string | null {
  const opened = controller.showPanel('chart')
  if (!opened.ok || !opened.id) return opened.message ?? null
  const set = controller.panelAction(opened.id, { type: 'symbol', symbol })
  return set.ok ? null : (set.message ?? null)
}

/**
 * F10：打开当前品种的资料（品种详情，它跟联动组的品种走）。工作区里已有品种详情就切过去，没有就在当前面板右边新开一个；
 * 再让它跟上当前品种：当前面板在联动组里就把它接进同一个组，没在组里就直接给它这个品种。
 * 没有当前品种（没有画品种的面板，或它还没选品种）就什么也不开、返回 null：开出来也是一张空的详情。
 */
export function openSymbolDetails(
  controller: Pick<ConsoleController, 'store' | 'showPanel' | 'placePanel' | 'panelAction'>,
): ActionResult | null {
  const workspace = activeWorkspace(controller.store.state.workspace)
  const source = wizardTarget(workspace)
  if (!source || source.symbol === null) return null
  const symbol = source.symbol
  const exists = workspace.layout.panes.some((pane) => pane.widgets.some((widget) => widget.kind === 'symbolDetails'))
  const opened: ActionResult = exists
    ? controller.showPanel('symbolDetails')
    : controller.placePanel(source.id, 'symbolDetails')
  if (!opened.ok || !opened.id || source.kind === 'symbolDetails') return opened
  const details = findWidget(controller.store.state.workspace, opened.id)?.widget
  if (!details) return opened
  if (source.group !== null) {
    if (details.group !== source.group)
      return controller.panelAction(details.id, { type: 'group', group: source.group })
  } else if (details.group === null && details.symbol !== symbol)
    return controller.panelAction(details.id, { type: 'symbol', symbol })
  return opened
}
