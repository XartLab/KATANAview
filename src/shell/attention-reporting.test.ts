// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { orderTicketFocused, type FocusState } from './attention-reporting'

const pane = (id: string, kinds: string[], active = 0) => ({
  id,
  widgets: kinds.map((kind) => ({ kind })),
  activeWidgetIndex: kinds.length === 0 ? -1 : active,
})
const state = (focusedPaneId: string, ...panes: ReturnType<typeof pane>[]): FocusState => ({
  workspace: { activeWorkspaceId: 'tab-1', workspaces: [{ id: 'tab-1', layout: { focusedPaneId, panes } }] },
})

describe('下单面板有没有焦点', () => {
  it('有焦点的格子当前页签是下单面板才算；焦点在别的格子、或页签不是它，都不算', () => {
    const panes = [pane('p1', ['chart']), pane('p2', ['dom', 'orderTicket'], 1)]
    expect(orderTicketFocused(state('p2', ...panes))).toBe(true)
    expect(orderTicketFocused(state('p1', ...panes))).toBe(false)
    expect(orderTicketFocused(state('p2', pane('p1', ['chart']), pane('p2', ['dom', 'orderTicket'], 0)))).toBe(false)
  })

  it('空的格子、找不到的格子没有面板：不算', () => {
    expect(orderTicketFocused(state('p1', pane('p1', [])))).toBe(false)
    expect(orderTicketFocused(state('nope', pane('p1', ['orderTicket'])))).toBe(false)
  })

  it('按当前工作区看，别的工作区里的下单面板不算', () => {
    const other = { id: 'tab-2', layout: { focusedPaneId: 'p1', panes: [pane('p1', ['orderTicket'])] } }
    const current = state('p1', pane('p1', ['chart']))
    expect(
      orderTicketFocused({ workspace: { ...current.workspace, workspaces: [...current.workspace.workspaces, other] } }),
    ).toBe(false)
  })
})
