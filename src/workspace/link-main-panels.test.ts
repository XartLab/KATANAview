// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { builtInTool, type MyTool } from '../analysis/tools'
import type { PanelInstance } from '../panels/kit/types'
import type { WorkspacePane } from './model'
import { hasSymbolBlock, linkMainOf, visiblePanes } from './link-main-panels'

const widget = (
  id: string,
  kind: PanelInstance['kind'],
  group: PanelInstance['group'],
  settings: Record<string, unknown> = {},
) => ({ id, kind, group, symbol: null, config: { settings } }) as unknown as PanelInstance
const pane = (id: string, widgets: PanelInstance[], activeWidgetIndex = 0): WorkspacePane => ({
  id,
  widgets,
  activeWidgetIndex,
})

const view = (solo: string | null, hidden: string[] = [], floating: string[] = []) => ({ solo, hidden, floating })

// 看得见哪些格子的组合（#2365 审查）：solo 是最大化或窄屏单格，hidden 是收起的侧栏，floating 是移到浮窗的（一直看得见）。
describe('可见范围与主面板：收起侧栏、最大化、浮窗的组合', () => {
  const desk = [
    pane('p0', [widget('book', 'orderBook', 'A')]),
    pane('p1', [widget('details', 'symbolDetails', 'A')]),
    pane('p2', [widget('dom', 'dom', 'A')]),
    pane('p3', [widget('ticket', 'orderTicket', 'A')]),
  ]
  it.each`
    name                         | solo    | hidden          | floating        | visible                     | main
    ${'常态'}                    | ${null} | ${[]}           | ${[]}           | ${['p0', 'p1', 'p2', 'p3']} | ${'book'}
    ${'收起侧栏'}                | ${null} | ${['p0']}       | ${[]}           | ${['p1', 'p2', 'p3']}       | ${'dom'}
    ${'最大化（或窄屏单格）'}    | ${'p1'} | ${[]}           | ${[]}           | ${['p1']}                   | ${undefined}
    ${'单浮窗'}                  | ${null} | ${[]}           | ${['p2']}       | ${['p0', 'p1', 'p2', 'p3']} | ${'book'}
    ${'多浮窗'}                  | ${null} | ${[]}           | ${['p0', 'p2']} | ${['p0', 'p1', 'p2', 'p3']} | ${'book'}
    ${'收起侧栏 + 那一栏已浮出'} | ${null} | ${['p0']}       | ${['p0']}       | ${['p0', 'p1', 'p2', 'p3']} | ${'book'}
    ${'收起两栏 + 单浮窗'}       | ${null} | ${['p0', 'p2']} | ${['p2']}       | ${['p1', 'p2', 'p3']}       | ${'dom'}
    ${'最大化 + 单浮窗'}         | ${'p1'} | ${[]}           | ${['p2']}       | ${['p1', 'p2']}             | ${'dom'}
    ${'最大化 + 多浮窗'}         | ${'p1'} | ${[]}           | ${['p0', 'p2']} | ${['p0', 'p1', 'p2']}       | ${'book'}
    ${'最大化的格子自己浮出'}    | ${'p0'} | ${[]}           | ${['p0']}       | ${['p0']}                   | ${'book'}
    ${'最大化 + 收起 + 浮窗'}    | ${'p1'} | ${['p0']}       | ${['p0']}       | ${['p0', 'p1']}             | ${'book'}
  `('$name', ({ solo, hidden, floating, visible, main }) => {
    const shown = view(solo, hidden, floating)
    expect(visiblePanes(desk, shown).map((item) => item.id)).toEqual(visible)
    expect(linkMainOf(desk, shown).get('A')).toBe(main)
  })
})

describe('画布上的联动主面板（#2357）', () => {
  // 默认交易布局：图表、自选、品种详情、右下四个页签（市场深度当前）。
  const panes = [
    pane('p1', [widget('chart', 'chart', 'A')]),
    pane('p2', [widget('watch', 'watchlist', 'A')]),
    pane('p3', [widget('details', 'symbolDetails', 'A')]),
    pane('p4', [widget('dom', 'dom', 'A'), widget('pos', 'positions', 'A')]),
  ]

  it('默认交易布局：只有图表是主面板，市场深度与品种详情只留色点', () => {
    const main = linkMainOf(panes, view(null, []))
    expect(main.get('A')).toBe('chart')
    expect(hasSymbolBlock(widget('dom', 'dom', 'A'))).toBe(true)
    expect(hasSymbolBlock(widget('details', 'symbolDetails', 'A'))).toBe(false)
  })

  it('图表被别的格子最大化挡住时，看得见的那一格自己画品种框', () => {
    expect(linkMainOf(panes, view('p4', [])).get('A')).toBe('dom')
  })

  it('收起左栏时藏起来的格子不占品种框，展开后交还（#2365 审查）', () => {
    // 四格交易收起左栏：订单簿那一格藏起来，看得见的只剩品种详情（只有组工具）与下单。
    const desk = [
      pane('p0', [widget('book', 'orderBook', 'A')]),
      pane('p1', [widget('details', 'symbolDetails', 'A')]),
      pane('p2', [widget('ticket', 'orderTicket', 'A')]),
    ]
    expect(linkMainOf(desk, view(null, [])).get('A')).toBe('book')
    expect(linkMainOf(desk, view(null, ['p0'])).get('A')).toBe('ticket')
  })

  it('图表在没选中的页签里：当前页签里的面板顶上', () => {
    const hidden = [pane('p1', [widget('dom', 'dom', 'A'), widget('chart', 'chart', 'A')], 0)]
    expect(linkMainOf(hidden, view(null, [])).get('A')).toBe('dom')
  })

  it('全市场分析面板（工具没绑品种，不画品种框）排在市场深度前面：主面板是市场深度，不是分析面板', () => {
    // A 股盘面的广度工具（cn-market-breadth）只绑交易日、不绑 /symbol：AnalysisSymbolBlock 返回 null，标题栏没有品种框。
    // 它要是被选成主面板，市场深度又把品种工具让了出去（PanelToolbar），整组就没有地方能选品种（#2365 Codex P2）。
    const market = [
      pane('p1', [widget('breadth', 'analysis', 'A', { tool: 'cn-market-breadth' })]),
      pane('p2', [widget('dom', 'dom', 'A')]),
    ]
    expect(hasSymbolBlock(market[0].widgets[0])).toBe(false)
    expect(linkMainOf(market, view(null, [])).get('A')).toBe('dom')
  })

  it('分析工具绑了品种（returns-volatility 用 /symbol）照常可以是主面板', () => {
    const bound = [
      pane('p1', [widget('vol', 'analysis', 'A', { tool: 'returns-volatility' })]),
      pane('p2', [widget('dom', 'dom', 'A')]),
    ]
    expect(hasSymbolBlock(bound[0].widgets[0])).toBe(true)
    expect(linkMainOf(bound, view(null, [])).get('A')).toBe('vol')
  })

  it('「我的工具」按个人偏好里的定义看绑没绑品种', () => {
    const own = widget('my', 'analysis', 'A', { tool: 'my-tool1' })
    const tool = (id: string): MyTool => ({
      id: 'my-tool1',
      name: id,
      interval: 'D1',
      count: 100,
      definition: builtInTool(id).definition,
    })
    expect(hasSymbolBlock(own, [])).toBe(false) // 清单里没有（删了）：没有品种框
    expect(hasSymbolBlock(own, [tool('returns-volatility')])).toBe(true)
    expect(hasSymbolBlock(own, [tool('cn-market-breadth')])).toBe(false)
  })
})
