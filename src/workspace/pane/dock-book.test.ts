// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '../model'
import { createConsoleController } from '../store'
import { bookTarget, dockBookView } from './dock-book'

beforeAll(() => activateLocale('zh-CN'))

const size = { width: 900, height: 640 }

function setup() {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const controller = createConsoleController({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  })
  const ws = controller.activeWorkspace().id
  const layout = () => controller.activeWorkspace().layout
  const a = controller.addWidget(ws, 'p1', 'orderBook', { view: 'dom' })!
  const b = controller.addWidget(ws, 'p2', 'orderBook')!
  for (const [id, group] of [
    [a, 'A'],
    [b, 'B'],
  ] as const) {
    controller.panelAction(id, { type: 'group', group })
    controller.panelAction(id, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
  }
  controller.panelAction(a, { type: 'set', key: 'grouping', value: 50 })
  const target = () => bookTarget(layout(), a)!
  const views = () =>
    layout()
      .panes.flatMap((p) => p.widgets)
      .filter((w) => w.kind !== 'orderBook')
  return { controller, ws, layout, a, b, target, views }
}

describe('从当前盘口拆分视图（#3125）', () => {
  for (const zone of ['top', 'bottom', 'left', 'right'] as const) {
    it(`${zone}：焦点在 B，从 A 拆 DOM，并回后再拆复用同一页签`, () => {
      const { controller, ws, layout, a, target, views } = setup()
      controller.addWidget(ws, 'p2', 'dom')
      const other = layout().panes.find((p) => p.id === 'p2')!
      expect(bookTarget(layout())?.pane.id).toBe('p2')
      expect(dockBookView(controller, ws, target(), 'dom', zone, size)).toBe(true)
      const dom = views().find((w) => w.group === 'A')!
      expect(dom).toMatchObject({ kind: 'dom', symbol: 'BTCUSDT.BINANCE', config: { settings: { grouping: 50 } } })
      expect(target().book.config.settings.view).not.toBe('dom')
      expect(bookTarget(layout())?.book.id).toBe(a)
      controller.panelAction(dom.id, { type: 'set', key: 'grouping', value: 20 })
      expect(dockBookView(controller, ws, target(), 'dom', 'center', size)).toBe(true)
      expect(target().pane.widgets.map((w) => w.id)).toEqual([a, dom.id])
      expect(dockBookView(controller, ws, target(), 'dom', zone, size)).toBe(true)
      expect(views()).toHaveLength(2)
      expect(views().find((w) => w.id === dom.id)?.config.settings.grouping).toBe(20)
      expect(layout().panes.find((p) => p.id === 'p2')).toEqual(other)
    })
  }

  it('从 B 拆出 Delta 后顶栏仍对准 B，手动拖回再拆沿用原页签', () => {
    const { controller, ws, layout, b, views } = setup()
    expect(dockBookView(controller, ws, bookTarget(layout(), b)!, 'bookDelta', 'bottom', size)).toBe(true)
    const [delta] = views()
    expect(bookTarget(layout())?.book.id).toBe(b)
    expect(controller.movePanel(delta.id, 'p2', 'center').ok).toBe(true)
    expect(dockBookView(controller, ws, bookTarget(layout())!, 'bookDelta', 'top', size)).toBe(true)
    expect(views()).toEqual([delta])
  })

  it('页签已满，隐藏盘口和其他格子的焦点保持原样', () => {
    const { controller, ws, layout, target } = setup()
    // model.ts 的格子上限是 8 个页签，已有一个订单簿。
    for (let i = 1; i < 8; i++) controller.addWidget(ws, 'p1', 'chart')
    controller.focusPane(ws, 'p2')
    const before = layout()
    expect(dockBookView(controller, ws, target(), 'dom', 'center', size)).toBe(false)
    expect(layout()).toEqual(before)
  })

  it('同格全局入口选中当前盘口，局部入口找不到原盘口就不动', () => {
    const { controller, ws, layout, a } = setup()
    const active = controller.addWidget(ws, 'p1', 'orderBook')
    expect(bookTarget(layout())?.book.id).toBe(active)
    expect(bookTarget(layout(), a)?.book.id).toBe(a)
    expect(bookTarget(layout(), 'missing')).toBeUndefined()
  })

  it('同组同代码异市场不挪，当前格已有 Delta 页签优先复用', () => {
    const { controller, ws, layout, a, target } = setup()
    const delta = controller.addWidget(ws, 'p2', 'bookDelta')!
    const other = layout()
      .panes.find((p) => p.id === 'p2')!
      .widgets.find((w) => w.id === delta)!
    const mixed = {
      ...layout(),
      panes: layout().panes.map((p) =>
        p.id === 'p2' ? { ...p, widgets: [{ ...other, group: 'A' as const, symbol: 'BTCUSDT.OKX' }] } : p,
      ),
    }
    expect(bookTarget(mixed, a)?.existing('bookDelta')).toBeUndefined()
    controller.panelAction(a, { type: 'group', group: null })
    expect(dockBookView(controller, ws, target(), 'bookDelta', 'center', size)).toBe(true)
    const tab = target().existing('bookDelta')!
    expect(tab.widget).toMatchObject({ symbol: 'BTCUSDT.BINANCE', group: null })
    controller.selectWidgetTab(ws, 'p1', 0)
    expect(dockBookView(controller, ws, target(), 'bookDelta', 'center', size)).toBe(true)
    expect(target().pane.activeWidgetIndex).toBe(tab.index)
    expect(target().pane.widgets).toHaveLength(2)
  })

  it('空间不足不切页也不改视图，可改选页签。聚合行情不能拆出新面板', () => {
    const { controller, ws, layout, a, target } = setup()
    controller.addWidget(ws, 'p1', 'chart')
    const before = layout()
    const small = { width: 240, height: 160 }
    expect(dockBookView(controller, ws, target(), 'dom', 'left', small)).toBe(false)
    expect(layout()).toEqual(before)
    expect(dockBookView(controller, ws, target(), 'dom', 'center', small)).toBe(true)
    controller.panelAction(a, { type: 'set', key: 'extraVenues', value: 'OKX' })
    const aggregate = layout()
    expect(dockBookView(controller, ws, target(), 'bookDelta', 'center', size)).toBe(false)
    expect(layout()).toEqual(aggregate)
  })
})
