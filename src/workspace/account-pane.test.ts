// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../panels/kit/config'
import type { PanelInstance, Settings } from '../panels/kit/types'
import { decodeWorkspaceState, initialWorkspaceState, loadWorkspaceState, serializeWorkspaceState } from './model'

function panel(kind: PanelInstance['kind'], settings: Settings = {}): PanelInstance {
  return { id: kind, kind, symbol: 'BTCUSDT-PERP.BINANCE', group: 'C', config: { ...emptyConfig(), settings } }
}

function archive(widgets: PanelInstance[], activeWidgetIndex: number) {
  const state = initialWorkspaceState()
  const pane = state.workspaces[0].layout.panes[0]
  pane.widgets = widgets
  pane.activeWidgetIndex = activeWidgetIndex
  return serializeWorkspaceState(state)
}

const read = (widgets: PanelInstance[], active = 0) =>
  decodeWorkspaceState(archive(widgets, active))!.workspaces[0].layout.panes[0]

describe('工作区同格的旧交易页签', () => {
  it.each([
    ['positions', 'positions'],
    ['orders', 'orders'],
    ['trades', 'fills'],
    ['journal', 'journal'],
  ] as const)('激活的 %s 由原账户面板打开 %s，保留账户、筛选、品种和联动组', (kind, tab) => {
    const account = panel('accounts', { account: 'account-2', privacy: true })
    const journal = panel('journal', { account: 'account-2', page: 'trips', instrument: 'BTCUSDT-PERP.BINANCE' })
    const widgets = [
      panel('dom'),
      panel('positions'),
      panel('orders'),
      account,
      panel('trades'),
      journal,
      panel('logs'),
    ]
    const pane = read(
      widgets,
      widgets.findIndex((widget) => widget.kind === kind),
    )
    expect(pane.widgets.map((widget) => widget.kind)).toEqual(['dom', 'accounts', 'logs'])
    expect(pane.activeWidgetIndex).toBe(1)
    expect(pane.widgets[1]).toMatchObject({
      id: account.id,
      group: account.group,
      symbol: account.symbol,
      config: { settings: { ...journal.config.settings, privacy: true, accountTab: tab } },
    })
  })

  it('旧三页与混排日志只在内存里归并，保存后再读不变，不动原始存档', () => {
    const raw = archive([panel('positions'), panel('orders'), panel('accounts'), panel('logs')], 3)
    const writes: string[] = []
    const { state, status } = loadWorkspaceState({ getItem: () => raw, setItem: (_key, value) => writes.push(value) })
    expect(status).toBe('restored')
    expect(writes).toEqual([])
    const pane = state.workspaces[0].layout.panes[0]
    expect(pane.widgets).toEqual([panel('accounts'), panel('logs')])
    expect(pane.activeWidgetIndex).toBe(1)
    expect(decodeWorkspaceState(serializeWorkspaceState(state))).toEqual(state)
  })

  it('独立工具、跨联动组、不同品种、重复明细都保留', () => {
    const account = panel('accounts')
    const orders = panel('orders')
    for (const widgets of [
      [account, orders],
      [account, orders, { ...panel('positions'), group: null }],
      [account, orders, { ...panel('positions'), symbol: null }],
      [account, orders, { ...orders, id: 'second' }],
    ])
      expect(read(widgets).widgets).toEqual(widgets)
  })

  it('保留无法表达的自定义工具、不同账户日志和原来的焦点', () => {
    const account = panel('accounts', { account: 'primary' })
    const customized = [
      panel('orders', { strategy: 's' }),
      { ...panel('trades'), title: '策略成交' },
      panel('journal', { account: 'another' }),
    ]
    const pane = read([panel('positions'), account, ...customized], 2)
    expect(pane.widgets).toEqual([account, ...customized])
    expect(pane.activeWidgetIndex).toBe(1)
  })

  it('合并后超出单面板存档上限时不动，不能让下一次恢复丢掉整个工作区', () => {
    const widgets = [
      panel('accounts', { extra: 'x'.repeat(60_000) }),
      panel('positions'),
      panel('journal', { note: 'y'.repeat(60_000) }),
    ]
    expect(read(widgets).widgets).toEqual(widgets)
  })
})
