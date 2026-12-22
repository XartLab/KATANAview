// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../panels/kit/config'
import type { PanelInstance, Settings } from '../panels/kit/types'
import {
  decodeWorkspaceState,
  emptyWorkspaceState,
  initialWorkspaceState,
  loadWorkspaceState,
  serializeWorkspaceState,
  splitPane,
} from './model'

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

function savedPanes(...groups: PanelInstance[][]) {
  const source = emptyWorkspaceState()
  const state = groups.length === 3 ? splitPane(source, source.activeWorkspaceId, 'p2', 'down', 'p3') : source
  for (const [index, widgets] of groups.entries()) {
    const pane = state.workspaces[0].layout.panes[index]
    pane.widgets = widgets
    pane.activeWidgetIndex = 0
  }
  const raw = serializeWorkspaceState(state)
  const restored = loadWorkspaceState({
    getItem: () => raw,
    setItem: () => {
      throw new Error('加载不写回')
    },
  })
  expect(restored.status).toBe('restored')
  // 导入模板和程序化解码不套用工作台启动时的单页规则。
  expect(decodeWorkspaceState(raw)?.workspaces[0].layout).toEqual(state.workspaces[0].layout)
  const next = serializeWorkspaceState(restored.state)
  expect(loadWorkspaceState({ getItem: () => next, setItem: () => {} }).state).toEqual(restored.state)
  return restored.state.workspaces[0].layout.panes
}

describe('恢复没有账户页的旧工作区', () => {
  it('盘口盯盘：保留主图和订单簿，合并后台日志和同格交易、订单，选中成交', () => {
    const panes = savedPanes(
      [panel('chart'), panel('journal')],
      [panel('trades'), panel('orders')],
      [panel('orderBook')],
    )
    expect(panes.map((p) => p.widgets.map((w) => w.kind))).toEqual([['chart'], ['accounts'], ['orderBook']])
    expect(panes[1].widgets[0]).toMatchObject({
      id: 'trades',
      group: 'C',
      config: { settings: { accountTab: 'fills' } },
    })
    expect(panes.map((p) => p.activeWidgetIndex)).toEqual([0, 0, 0])
  })

  it.each([
    ['orders', 'orders'],
    ['positions', 'positions'],
    ['trades', 'fills'],
    ['journal', 'journal'],
  ])('主图和运行中心：同格后台的 %s 复用原 ID，不抢焦点', (kind, tab) => {
    const panes = savedPanes([panel('chart')], [panel('runCenter'), panel(kind)])
    expect(panes[0].widgets).toEqual([panel('chart')])
    expect(panes[1].activeWidgetIndex).toBe(0)
    expect(panes[1].widgets[1]).toMatchObject({ id: kind, kind: 'accounts', config: { settings: { accountTab: tab } } })
  })

  it('保留单独订单的排序，在账户内打开全部订单，不影响账户表排序', () => {
    const panes = savedPanes([panel('chart')], [panel('orders', { sort: 'state:asc' }), panel('runCenter')])
    expect(panes[1].widgets[0].kind).toBe('accounts')
    expect(panes[1].widgets[0].config.settings).toEqual({
      accountTab: 'orders',
      orderHistory: true,
      orderSort: 'state:asc',
    })
    expect(panes[1].activeWidgetIndex).toBe(0)
    const filtered = panel('orders', { sort: 'time:asc', strategy: 'selected' })
    expect(savedPanes([panel('chart')], [filtered])[1].widgets[0]).toEqual(filtered)
  })

  it('独立日志不清空格子，不合并有筛选或不同联动组的日志', () => {
    const orders = [panel('orders'), panel('positions')]
    for (const first of [
      [panel('journal')],
      [panel('chart'), panel('journal', { instrument: 'custom' })],
      [panel('chart'), { ...panel('journal'), group: null }],
    ]) {
      const panes = savedPanes(first, orders)
      expect(panes[0].widgets).toEqual(first)
      expect(panes[1].widgets.map((widget) => widget.kind)).toEqual(['accounts'])
    }
  })

  it('已有账户、多份专业视图、自定义工具及跨格独立明细都保留', () => {
    for (const [a, b] of [
      [[panel('accounts')], [panel('orders')]],
      [[panel('positions')], [panel('orders')]],
      [[panel('chart')], [panel('orders'), { ...panel('orders'), id: 'second' }]],
      [[panel('chart')], [{ ...panel('trades'), title: '专用' }]],
      [[panel('chart')], [panel('journal', { source: 'paper' })]],
      [[panel('chart')], [panel('orders'), panel('journal', { period: 'week' }), panel('trades', { sort: 'id' })]],
    ])
      expect(savedPanes(a, b).map((pane) => pane.widgets)).toEqual([a, b])
  })
})
