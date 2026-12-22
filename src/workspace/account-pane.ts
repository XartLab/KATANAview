// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance, Settings } from '../panels/kit/types'
import type { WorkspacePane } from './model'

// 原交易模板的同格组合是仓位 + 订单 + 账户，或账户 + 订单 + 成交，可混排 DOM、日志等。
// 只收同品种、同组且无独立定制的配套工具。单独加的一页、重复实例、定制的列和工具条不动。
export const accountTabs: Readonly<Partial<Record<PanelInstance['kind'], string>>> = {
  positions: 'positions',
  orders: 'orders',
  trades: 'fills',
  journal: 'journal',
}

function canFold(widget: PanelInstance, settings: Settings, preserveOrderSort = false) {
  const { config } = widget
  if (
    widget.title ||
    widget.origin ||
    widget.dockWidth ||
    widget.board ||
    widget.drawings ||
    config.columns.length ||
    config.layers.length ||
    config.template !== null ||
    config.toolbar.order.length ||
    config.toolbar.hidden.length
  )
    return false
  if (preserveOrderSort && widget.kind === 'orders' && typeof config.settings.sort === 'string')
    return Object.keys(config.settings).length === 1 && config.settings.sort.length <= 40
  if (widget.kind !== 'journal') return Object.keys(config.settings).length === 0
  // 内嵌日志强制使用账户页的账户、忽略来源；不吞掉独立来源或冲突的日志筛选。
  if (config.settings.source || config.settings.navAccount) return false
  return Object.entries(config.settings).every(([key, value]) => !(key in settings) || settings[key] === value)
}

export function accountPane(pane: WorkspacePane, maxConfigBytes: number): WorkspacePane {
  const accounts = pane.widgets.filter((item) => item.kind === 'accounts')
  if (accounts.length !== 1) return pane
  const account = accounts[0]
  const details = pane.widgets.filter(
    (item) => accountTabs[item.kind] && item.group === account.group && item.symbol === account.symbol,
  )
  if (details.length < 2 || new Set(details.map((item) => item.kind)).size !== details.length) return pane
  const settings = { ...account.config.settings }
  const folded = new Set(details.filter((item) => canFold(item, settings)))
  if (folded.size === 0) return pane
  const journal = details.find((item) => item.kind === 'journal' && folded.has(item))
  if (journal) Object.assign(settings, journal.config.settings)
  const active = pane.widgets[pane.activeWidgetIndex]
  if (folded.has(active)) {
    settings.accountTab = accountTabs[active.kind]!
    delete settings.accountList
  }
  const selected = folded.has(active) ? account : active
  const config = { ...account.config, settings }
  // 两份合法配置合并后仍须能写回、读回；超限则整格原样保留。
  if (JSON.stringify(config).length > maxConfigBytes) return pane
  const widgets = pane.widgets
    .filter((item) => !folded.has(item))
    .map((item) => (item === account ? { ...item, config } : item))
  return { ...pane, widgets, activeWidgetIndex: widgets.findIndex((item) => item.id === selected?.id) }
}

// 仅恢复本机存档时处理没有账户面板的旧布局。跨格并排的交易明细、重复视图各有用途，不替用户挑一个。
// 日志的独立筛选不能套到账户内页，这里只认完全未定制的页。
export function restoreAccountPanes(panes: WorkspacePane[]): WorkspacePane[] {
  const widgets = panes.flatMap((pane) => pane.widgets)
  if (widgets.some((widget) => widget.kind === 'accounts')) return panes
  const details = widgets.filter((widget) => accountTabs[widget.kind])
  if (!details.length || new Set(details.map((item) => item.kind)).size !== details.length) return panes
  // 旧订单表按列排序后只写入 sort，账户的全部订单页能保留它。策略和其他自定义过滤不折叠。
  const plain = details.filter(
    (widget) =>
      canFold(widget, {}, true) && (widget.kind !== 'journal' || Object.keys(widget.config.settings).length === 0),
  )
  const tables = plain.filter((item) => item.kind !== 'journal')
  const head = tables[0] ?? plain[0]
  if (!head) return panes
  const target = panes.find((pane) => pane.widgets.includes(head))!
  const matches = (item: PanelInstance) => item.group === head.group && item.symbol === head.symbol
  if (!tables.every((item) => target.widgets.includes(item) && matches(item))) return panes

  const folded = new Set(plain.filter((item) => target.widgets.includes(item) && matches(item)))
  // 同格已有多份专业明细时不插入账户，避免下次读档被旧模板归并规则再次折叠。
  if (target.widgets.filter((item) => accountTabs[item.kind] && matches(item) && !folded.has(item)).length > 1)
    return panes
  const active = target.widgets[target.activeWidgetIndex]
  const anchor = folded.has(active) ? active : head
  const orderSort = tables.find((item) => item.kind === 'orders')?.config.settings.sort
  const account = {
    ...anchor,
    kind: 'accounts',
    config: {
      ...anchor.config,
      settings: {
        accountTab: accountTabs[anchor.kind]!,
        ...(typeof orderSort === 'string' ? { orderHistory: true, orderSort } : {}),
      },
    },
  }
  const journal = plain.find((item) => item.kind === 'journal' && matches(item))
  return panes.map((pane) => {
    const selected = pane.widgets[pane.activeWidgetIndex]
    if (pane === target) {
      const kept = pane.widgets.filter((item) => item === anchor || !folded.has(item))
      return {
        ...pane,
        activeWidgetIndex: kept.indexOf(selected),
        widgets: kept.map((item) => (item === anchor ? account : item)),
      }
    }
    // 只收别格里藏在后台的默认日志，前台页与独占一格的日志保留。
    if (!journal || !selected || selected === journal || !pane.widgets.includes(journal)) return pane
    const kept = pane.widgets.filter((item) => item !== journal)
    return { ...pane, widgets: kept, activeWidgetIndex: kept.indexOf(selected) }
  })
}
