// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { openSymbolDetails, wizardKey, wizardTarget } from './keyboard-wizard'
import type { ConsoleWorkspace } from '../workspace/model'
import type { PanelInstance } from '../panels/kit/types'

const widget = (id: string, kind: string, symbol: string | null, group: PanelInstance['group']): PanelInstance =>
  ({ id, kind, symbol, group, config: {} }) as PanelInstance
const workspace = (panes: { id: string; widgets: PanelInstance[] }[], focusedPaneId: string): ConsoleWorkspace =>
  ({ id: 'w', layout: { panes: panes.map((pane) => ({ ...pane, activeWidgetIndex: 0 })), focusedPaneId } }) as never

const key = (key: string, extra: Record<string, unknown> = {}, closest: unknown = null) => ({
  key,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  defaultPrevented: false,
  target: { closest: () => closest },
  ...extra,
})

describe('wizardKey：哪些按键开品种检索', () => {
  it('单个字母或数字，没有修饰键，焦点不在输入类控件里', () => {
    expect(wizardKey(key('g'))).toBe('g')
    expect(wizardKey(key('6'))).toBe('6')
  })

  it('修饰键、功能键、标点、已被别处办过的、输入法组字中的，都不开', () => {
    expect(wizardKey(key('g', { ctrlKey: true }))).toBeNull()
    expect(wizardKey(key('g', { metaKey: true }))).toBeNull()
    expect(wizardKey(key('g', { altKey: true }))).toBeNull()
    expect(wizardKey(key('F10'))).toBeNull()
    expect(wizardKey(key('.'))).toBeNull()
    expect(wizardKey(key('Enter'))).toBeNull()
    expect(wizardKey(key('g', { defaultPrevented: true }))).toBeNull()
    expect(wizardKey(key('g', { isComposing: true }))).toBeNull()
  })

  it('焦点在输入框、对话框、菜单这类里面时不拦（在打字）', () => {
    expect(wizardKey(key('g', {}, {}))).toBeNull()
  })
})

describe('wizardTarget：敲出来的品种换给谁', () => {
  const chart = widget('c', 'chart', 'A.XSHG', 'A')
  const list = widget('l', 'watchlist', null, null)
  it('焦点格子里的面板在联动组里就是它', () => {
    expect(wizardTarget(workspace([{ id: 'p1', widgets: [chart] }], 'p1'))?.id).toBe('c')
  })
  it('焦点在自选这类没有品种也没联动的面板上，退到第一张图表', () => {
    const ws = workspace(
      [
        { id: 'p1', widgets: [chart] },
        { id: 'p2', widgets: [list] },
      ],
      'p2',
    )
    expect(wizardTarget(ws)?.id).toBe('c')
  })
  it('一张图表都没有就是 null', () => {
    expect(wizardTarget(workspace([{ id: 'p2', widgets: [list] }], 'p2'))).toBeNull()
  })
})

describe('openSymbolDetails：F10', () => {
  function setup(widgets: PanelInstance[], placed?: PanelInstance) {
    const ws = workspace([{ id: 'p1', widgets }], 'p1')
    const state = { workspace: { activeWorkspaceId: 'w', workspaces: [ws] } }
    const calls: unknown[] = []
    const controller = {
      store: { state },
      showPanel: vi.fn(() => ({ ok: true as const, id: 'd' })),
      placePanel: vi.fn(() => {
        if (placed) ws.layout.panes[0].widgets.push(placed)
        return { ok: true as const, id: placed?.id }
      }),
      panelAction: vi.fn((id: string, action: unknown) => {
        calls.push([id, action])
        return { ok: true as const }
      }),
    }
    return { controller, calls }
  }

  it('已有品种详情：切过去，并接进当前图表的联动组', () => {
    const { controller, calls } = setup([widget('c', 'chart', 'A.XSHG', 'A'), widget('d', 'symbolDetails', null, null)])
    openSymbolDetails(controller as never)
    expect(controller.showPanel).toHaveBeenCalledWith('symbolDetails')
    expect(calls).toEqual([['d', { type: 'group', group: 'A' }]])
  })

  it('没有品种详情：在当前面板右边新开，再接进联动组；没在组里就直接给品种', () => {
    const grouped = setup([widget('c', 'chart', 'A.XSHG', 'A')], widget('n', 'symbolDetails', null, null))
    openSymbolDetails(grouped.controller as never)
    expect(grouped.controller.placePanel).toHaveBeenCalledWith('c', 'symbolDetails')
    expect(grouped.calls).toEqual([['n', { type: 'group', group: 'A' }]])
    const loose = setup([widget('c', 'chart', '600519.XSHG', null)], widget('n', 'symbolDetails', null, null))
    openSymbolDetails(loose.controller as never)
    expect(loose.calls).toEqual([['n', { type: 'symbol', symbol: '600519.XSHG' }]])
  })

  it('已经在同一个组里就什么也不改', () => {
    const { controller, calls } = setup([
      widget('c', 'chart', 'A.XSHG', 'A'),
      widget('d', 'symbolDetails', 'A.XSHG', 'A'),
    ])
    openSymbolDetails(controller as never)
    expect(calls).toEqual([])
  })
})
