// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PanelInstance } from '../panels/kit/types'
import { currentSymbol } from './current-symbol'
import type { ConsoleWorkspace } from './model'

const widget = (id: string, symbol: string | null) => ({ id, kind: 'chart', symbol }) as unknown as PanelInstance
const workspace = (panes: { id: string; widgets: PanelInstance[]; active?: number }[], focused: string) =>
  ({
    layout: {
      panes: panes.map((pane) => ({ id: pane.id, widgets: pane.widgets, activeWidgetIndex: pane.active ?? 0 })),
      focusedPaneId: focused,
    },
  }) as unknown as ConsoleWorkspace

describe('工作区里在看的品种', () => {
  it('发起的面板自己有品种就用它', () => {
    const own = widget('a', 'BTC.OKX')
    expect(currentSymbol(workspace([{ id: 'p1', widgets: [widget('b', 'ETH.OKX')] }], 'p1'), own)).toBe('BTC.OKX')
  })

  it('自己没有：取焦点格的活动面板，其次是别的格', () => {
    const none = widget('run', null)
    const ws = workspace(
      [
        { id: 'p1', widgets: [none] },
        { id: 'p2', widgets: [widget('x', 'ETH.OKX'), widget('y', 'SOL.OKX')], active: 1 },
        { id: 'p3', widgets: [widget('z', 'XRP.OKX')] },
      ],
      'p2',
    )
    expect(currentSymbol(ws, none)).toBe('SOL.OKX')
    expect(currentSymbol({ ...ws, layout: { ...ws.layout, focusedPaneId: 'p3' } }, none)).toBe('XRP.OKX')
  })

  it('一个品种都没有是 null，不编一个', () => {
    const none = widget('run', null)
    expect(currentSymbol(workspace([{ id: 'p1', widgets: [none] }], 'p1'), none)).toBeNull()
  })
})
