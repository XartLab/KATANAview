// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  alertChartTarget,
  focusedPanelOwnsTyping,
  openSymbolDetails,
  placeWizardChart,
  SYMBOL_VIEWS,
  wizardKey,
  wizardTarget,
} from './keyboard-wizard'
import { isPanelKind } from '../../panels/catalog'
import { PANELS } from '../../panels/kit/points'
import { plugins } from '../../panels/registry'
import type { ConsoleWorkspace } from '../../workspace/model'
import type { PanelInstance } from '../../panels/kit/types'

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

describe('focusedPanelOwnsTyping：自己拿敲字键的面板（研究白板，#2271）', () => {
  it('焦点格子当前是研究白板：敲字留给它；换到别的面板或别的格子就不是', () => {
    const board = widget('w', 'whiteboard', null, null)
    const chart = widget('c', 'chart', 'A.XSHG', 'A')
    expect(focusedPanelOwnsTyping(workspace([{ id: 'p1', widgets: [board] }], 'p1'))).toBe(true)
    expect(focusedPanelOwnsTyping(workspace([{ id: 'p1', widgets: [chart] }], 'p1'))).toBe(false)
    const both = [
      { id: 'p1', widgets: [board] },
      { id: 'p2', widgets: [chart] },
    ]
    expect(focusedPanelOwnsTyping(workspace(both, 'p2'))).toBe(false)
    expect(focusedPanelOwnsTyping(workspace(both, 'p1'))).toBe(true)
  })
})

describe('wizardTarget：敲出来的品种换给谁', () => {
  const chart = widget('c', 'chart', 'A.XSHG', 'A')
  const list = widget('l', 'watchlist', null, null)
  const board = widget('b', 'analysis', '000001.XSHE', 'A')
  it('焦点格子里的面板是画品种的（图表、盘口……）就是它', () => {
    expect(wizardTarget(workspace([{ id: 'p1', widgets: [chart] }], 'p1'))?.id).toBe('c')
    expect(wizardTarget(workspace([{ id: 'p1', widgets: [widget('d', 'dom', null, 'A')] }], 'p1'))?.id).toBe('d')
  })
  it('焦点在逐笔成交带、各价位成交上敲字，换的是它，不是别处的图表（#2289 审查：名单漏了这两个）', () => {
    for (const kind of ['smartTape', 'allPrices']) {
      const ws = workspace(
        [
          { id: 'p1', widgets: [chart] },
          { id: 'p2', widgets: [widget('t', kind, null, null)] },
        ],
        'p2',
      )
      expect(wizardTarget(ws)?.id, kind).toBe('t')
    }
  })
  it('焦点在自选、看板这类不画某个品种的面板上（哪怕在联动组里、带着品种），退到第一张图表', () => {
    const ws = workspace(
      [
        { id: 'p1', widgets: [chart] },
        { id: 'p2', widgets: [board] },
      ],
      'p2',
    )
    expect(wizardTarget(ws)?.id).toBe('c')
    const ws2 = workspace(
      [
        { id: 'p1', widgets: [chart] },
        { id: 'p2', widgets: [list] },
      ],
      'p2',
    )
    expect(wizardTarget(ws2)?.id).toBe('c')
  })
  it('一张图表都没有：退到第一个画品种的面板', () => {
    const details = widget('s', 'symbolDetails', null, 'A')
    const ws = workspace(
      [
        { id: 'p1', widgets: [list] },
        { id: 'p2', widgets: [details] },
      ],
      'p1',
    )
    expect(wizardTarget(ws)?.id).toBe('s')
  })
  it('画品种的面板一个都没有就是 null（检索照弹，选中后开图表）：全是看板的「A 股盘面」', () => {
    expect(wizardTarget(workspace([{ id: 'p2', widgets: [list, board] }], 'p2'))).toBeNull()
  })
})

describe('SYMBOL_VIEWS', () => {
  it('名单里每个 kind 都在面板目录里（PanelKind 是 string，改名不会编译报错）', () => {
    const unknown = [...SYMBOL_VIEWS].filter((kind) => !isPanelKind(kind))
    expect(unknown).toEqual([])
  })

  it('登记的面板里工具条上有「品种」的（用户能给它选品种），都在名单里，除非这里写了不算的理由', () => {
    // 新面板带上品种块就得在名单里表态，免得再像 smartTape、allPrices 那样漏掉（#2289 审查）。
    // 工具条上没有「品种」、跟联动组走品种的面板（品种详情、下单面板）这条查不到，靠名单手写。
    const notViews: Record<string, string> = {
      analysis:
        '看板与盘面类工具看的是全市场，按联动品种算的工具才出品种框（analysis/spec.tsx 的 notBoard），面板这一级不算',
      alerts: '列的是账户的全部告警，品种只决定「新建」建在哪个品种上（alerts/spec.tsx）',
      extensionWidget: '第三方部件，画不画这个品种由部件自己定，宿主看不出',
    }
    const missing = plugins
      .items(PANELS)
      .map(({ value }) => value)
      .filter((spec) => spec.tools?.some((tool) => tool.id === 'symbol'))
      .map((spec) => spec.kind)
      .filter((kind) => !SYMBOL_VIEWS.has(kind) && !(kind in notViews))
    expect(missing).toEqual([])
  })
})

describe('placeWizardChart：没有可换的面板时开一张图表放上品种', () => {
  it('开图表、再给它品种', () => {
    const controller = {
      showPanel: vi.fn(() => ({ ok: true as const, id: 'new' })),
      panelAction: vi.fn(() => ({ ok: true as const })),
    }
    expect(placeWizardChart(controller as never, '600519.XSHG')).toBeNull()
    expect(controller.showPanel).toHaveBeenCalledWith('chart')
    expect(controller.panelAction).toHaveBeenCalledWith('new', { type: 'symbol', symbol: '600519.XSHG' })
  })
  it('开不了就把原因交回去（窗口留着，不吞）', () => {
    const controller = {
      showPanel: vi.fn(() => ({ ok: false as const, message: '放不下' })),
      panelAction: vi.fn(),
    }
    expect(placeWizardChart(controller as never, '600519.XSHG')).toBe('放不下')
    expect(controller.panelAction).not.toHaveBeenCalled()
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

  it('没有可取的品种（没有画品种的面板，或它还没选品种）：什么也不开，不开出一张空的详情（#2289 审查）', () => {
    const none = setup([widget('l', 'watchlist', null, null)], widget('n', 'symbolDetails', null, null))
    expect(openSymbolDetails(none.controller as never)).toBeNull()
    expect(none.controller.showPanel).not.toHaveBeenCalled()
    expect(none.controller.placePanel).not.toHaveBeenCalled()
    const empty = setup([widget('c', 'chart', null, 'A')], widget('n', 'symbolDetails', null, null))
    expect(openSymbolDetails(empty.controller as never)).toBeNull()
    expect(empty.controller.showPanel).not.toHaveBeenCalled()
    expect(empty.controller.placePanel).not.toHaveBeenCalled()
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

describe('alertChartTarget：Alt+A 在焦点不在图里时落到哪张图', () => {
  it('焦点格子当前是图就是它；不是就取第一张有品种的图；没有图是 null', () => {
    const a = widget('a', 'chart', 'BTC', null)
    const b = widget('b', 'chart', 'ETH', null)
    expect(
      alertChartTarget(
        workspace(
          [
            { id: 'p1', widgets: [a] },
            { id: 'p2', widgets: [b] },
          ],
          'p2',
        ),
      ),
    ).toBe(b)
    expect(
      alertChartTarget(
        workspace(
          [
            { id: 'p1', widgets: [widget('w', 'watchlist', null, null)] },
            { id: 'p2', widgets: [a] },
          ],
          'p1',
        ),
      ),
    ).toBe(a)
    expect(alertChartTarget(workspace([{ id: 'p1', widgets: [widget('c', 'chart', null, null)] }], 'p1'))).toBeNull()
  })
})
