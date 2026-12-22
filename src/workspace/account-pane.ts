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

function canFold(widget: PanelInstance, settings: Settings) {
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
