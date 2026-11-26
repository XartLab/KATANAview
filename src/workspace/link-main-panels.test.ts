// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PanelInstance } from '../panels/kit/types'
import type { WorkspacePane } from './model'
import { hasSymbolBlock, linkMainOf } from './link-main-panels'

const widget = (id: string, kind: PanelInstance['kind'], group: PanelInstance['group']) =>
  ({ id, kind, group, symbol: null, config: { settings: {} } }) as unknown as PanelInstance
const pane = (id: string, widgets: PanelInstance[], activeWidgetIndex = 0): WorkspacePane => ({
  id,
  widgets,
  activeWidgetIndex,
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
    const main = linkMainOf(panes, null)
    expect(main.get('A')).toBe('chart')
    expect(hasSymbolBlock(widget('dom', 'dom', 'A'))).toBe(true)
    expect(hasSymbolBlock(widget('details', 'symbolDetails', 'A'))).toBe(false)
  })

  it('图表被别的格子最大化挡住时，看得见的那一格自己画品种框', () => {
    expect(linkMainOf(panes, 'p4').get('A')).toBe('dom')
  })

  it('图表在没选中的页签里：当前页签里的面板顶上', () => {
    const hidden = [pane('p1', [widget('dom', 'dom', 'A'), widget('chart', 'chart', 'A')], 0)]
    expect(linkMainOf(hidden, null).get('A')).toBe('dom')
  })
})
