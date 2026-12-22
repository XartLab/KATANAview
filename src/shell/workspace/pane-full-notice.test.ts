// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import {
  MAX_PANES,
  MAX_WORKSPACES,
  emptyWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_STORAGE_KEY,
} from '../../workspace/model'
import type { StoragePort } from '../../workspace/model'
import { createConsoleController } from '../../workspace/store'
import { onPaneFull, openInNewPane, openInNewWorkspace, openPanel, type PaneFullOffer } from './pane-full-notice'

// 往放满页签的格子里开面板（#1668）：原来只说「放不下」，现在弹出路——新格子、新工作区；格子数、工作区数也满了就只剩能走的那几条。

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

const offers: PaneFullOffer[] = []
const stops: (() => void)[] = []
afterEach(() => {
  offers.length = 0
  for (const stop of stops.splice(0)) stop()
})

/** p1 放满 8 个页签（单格页签上限），p2 空着。 */
function setup() {
  const controller = createConsoleController(memory())
  stops.push(onPaneFull((offer) => offers.push(offer)))
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  for (let index = 0; index < 8; index++) expect(controller.addWidget(workspaceId, 'p1', 'watchlist')).not.toBeNull()
  const layout = () => controller.activeWorkspace().layout
  return { controller, workspaceId, layout }
}

describe('格子满了的出路', () => {
  it('没满：照常加进去，不弹提示', () => {
    const { controller, workspaceId } = setup()
    const opened = openPanel(controller, workspaceId, 'p2', 'watchlist')
    expect(opened.id).not.toBeNull()
    expect(opened.offered).toBe(false)
    expect(offers).toEqual([])
  })

  it('页签满了：没加进去，弹提示，新格子与新工作区两条出路都在', () => {
    const { controller, workspaceId, layout } = setup()
    const opened = openPanel(controller, workspaceId, 'p1', 'dom', { x: 1 })
    expect(opened).toEqual({ id: null, offered: true })
    expect(layout().panes.find((pane) => pane.id === 'p1')!.widgets).toHaveLength(8)
    expect(offers).toEqual([
      { workspaceId, paneId: 'p1', kind: 'dom', settings: { x: 1 }, canSplit: true, canCreateWorkspace: true },
    ])
  })

  it('面板种类不对（不是格子满了）：没加进去，不弹这条提示', () => {
    const { controller, workspaceId } = setup()
    const opened = openPanel(controller, workspaceId, 'p2', 'no-such-kind' as never)
    expect(opened).toEqual({ id: null, offered: false })
    expect(offers).toEqual([])
  })

  it('没有界面在听提示：返回 offered=false，调用方照旧写自己的失败说明', () => {
    const { controller, workspaceId } = setup()
    for (const stop of stops.splice(0)) stop()
    expect(openPanel(controller, workspaceId, 'p1', 'dom')).toEqual({ id: null, offered: false })
  })

  it('格子数到上限：不给「在新格子打开」', () => {
    const { controller, workspaceId, layout } = setup()
    while (layout().panes.length < MAX_PANES) expect(controller.splitPane(workspaceId, 'p2', 'down')).toBe(true)
    openPanel(controller, workspaceId, 'p1', 'dom')
    expect(offers[0]).toMatchObject({ canSplit: false, canCreateWorkspace: true })
  })

  it('工作区数到上限：不给「新建工作区打开」', () => {
    const { controller, workspaceId } = setup()
    while (controller.store.state.workspace.workspaces.length < MAX_WORKSPACES)
      expect(controller.createWorkspace(`ws-${controller.store.state.workspace.workspaces.length}`)).not.toBeNull()
    openPanel(controller, workspaceId, 'p1', 'dom')
    expect(offers[0]).toMatchObject({ canSplit: true, canCreateWorkspace: false })
  })

  it('在新格子打开：从这一格拆出一格，面板放进新格子，满的那一格原样', () => {
    const { controller, workspaceId, layout } = setup()
    openPanel(controller, workspaceId, 'p1', 'dom')
    const before = layout().panes.length
    expect(openInNewPane(controller, offers[0])).toEqual({ ok: true })
    expect(layout().panes).toHaveLength(before + 1)
    const fresh = layout().panes.find((pane) => pane.id === layout().focusedPaneId)!
    expect(fresh.widgets.map((widget) => widget.kind)).toEqual(['dom'])
    expect(layout().panes.find((pane) => pane.id === 'p1')!.widgets).toHaveLength(8)
  })

  it('在新格子打开：拆不出（格子数到上限）说原因，不动布局', () => {
    const { controller, workspaceId, layout } = setup()
    while (layout().panes.length < MAX_PANES) controller.splitPane(workspaceId, 'p2', 'down')
    openPanel(controller, workspaceId, 'p1', 'dom')
    expect(openInNewPane(controller, offers[0])).toMatchObject({ ok: false })
    expect(layout().panes).toHaveLength(MAX_PANES)
  })

  it('新建工作区打开：多出一个工作区，面板在它聚焦的格子里，请这个窗口切过去', async () => {
    const { controller, workspaceId } = setup()
    const seen: string[] = []
    stops.push(
      controller.onWorkspaceRequest(async (id) => {
        seen.push(id)
        await controller.claimWorkspace(id)
      }),
    )
    openPanel(controller, workspaceId, 'p1', 'dom')
    expect(await openInNewWorkspace(controller, offers[0])).toEqual({ ok: true })
    const { workspaces, activeWorkspaceId } = controller.store.state.workspace
    expect(workspaces).toHaveLength(2)
    expect(activeWorkspaceId).not.toBe(workspaceId)
    expect(seen).toEqual([activeWorkspaceId])
    const created = workspaces.find((item) => item.id === activeWorkspaceId)!
    expect(created.layout.panes.flatMap((pane) => pane.widgets.map((widget) => widget.kind))).toEqual(['dom'])
    // 原来那个工作区没被动：满的那一格还是 8 个。
    expect(
      workspaces.find((item) => item.id === workspaceId)!.layout.panes.find((pane) => pane.id === 'p1')!.widgets,
    ).toHaveLength(8)
  })

  it('新建工作区打开：工作区开满了说原因', async () => {
    const { controller, workspaceId } = setup()
    openPanel(controller, workspaceId, 'p1', 'dom')
    while (controller.store.state.workspace.workspaces.length < MAX_WORKSPACES)
      controller.createWorkspace(`ws-${controller.store.state.workspace.workspaces.length}`)
    expect(await openInNewWorkspace(controller, offers[0])).toMatchObject({ ok: false })
  })
})

describe('面板菜单里的账户入口', () => {
  it('从空格子选交易时新开账户成交页，再从已满的格子选其它明细只聚焦这份账户', () => {
    const { controller, workspaceId, layout } = setup()
    const { id } = openPanel(controller, workspaceId, 'p2', 'trades')
    const target = () => layout().panes.find((pane) => pane.id === 'p2')!
    const active = () => target().widgets[target().activeWidgetIndex]
    expect(active()).toMatchObject({ kind: 'accounts', id, config: { settings: { accountTab: 'fills' } } })
    controller.panelAction(id!, { type: 'set', key: 'account', value: 'selected' })
    controller.panelAction(id!, { type: 'set', key: 'accountList', value: true })
    controller.addWidget(workspaceId, 'p2', 'watchlist')
    controller.maximizePane(workspaceId, 'p1')
    for (const [kind, tab] of [
      ['orders', 'orders'],
      ['positions', 'positions'],
      ['journal', 'journal'],
      ['accounts', 'journal'],
    ]) {
      expect(openPanel(controller, workspaceId, 'p1', kind)).toEqual({ id, offered: false })
      expect(active().id).toBe(id)
      expect(active().config.settings.account).toBe('selected')
      expect(active().config.settings.accountTab ?? 'positions').toBe(tab)
      expect(active().config.settings.accountList).not.toBe(true)
      expect(layout().focusedPaneId).toBe('p2')
      expect(layout().maximizedPaneId).toBeNull()
    }
    expect(target().widgets).toHaveLength(2)
    expect(offers).toEqual([])
  })

  it('满格后换新格也开账户子页，不复用别的工作区的账户', () => {
    const { controller, workspaceId } = setup()
    const other = controller.createWorkspace('ws-other')!
    const otherId = controller.addWidget(other, 'p1', 'accounts')
    expect(otherId).not.toBeNull()
    expect(openPanel(controller, workspaceId, 'p1', 'orders')).toEqual({ id: null, offered: true })
    expect(openInNewPane(controller, offers[0])).toEqual({ ok: true })
    const layout = controller.store.state.workspace.workspaces.find((item) => item.id === workspaceId)!.layout
    const pane = layout.panes.find((item) => item.id === layout.focusedPaneId)!
    expect(pane.widgets[0]).toMatchObject({ kind: 'accounts', config: { settings: { accountTab: 'orders' } } })
    expect(pane.widgets[0].id).not.toBe(otherId)
  })

  it('带初始设置的专业日志和直接创建的订单仍可独立使用', () => {
    const { controller, workspaceId, layout } = setup()
    const legacy = controller.addWidget(workspaceId, 'p2', 'orders')
    const custom = openPanel(controller, workspaceId, 'p2', 'journal', { account: 'custom' }).id
    openPanel(controller, workspaceId, 'p2', 'accounts')
    openPanel(controller, workspaceId, 'p2', 'orders')
    expect(layout().panes.find((pane) => pane.id === 'p2')?.widgets).toMatchObject([
      { kind: 'orders', id: legacy },
      { kind: 'journal', id: custom, config: { settings: { account: 'custom' } } },
      { kind: 'accounts', config: { settings: { accountTab: 'orders' } } },
    ])
  })
})
