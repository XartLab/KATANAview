// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { boardText, BUILT_IN_BOARDS } from '../analysis/board'
import type { ConsoleWorkspace } from './model'
import { DAY_BOARD, findDayBoard } from './open-day-board'
import { templateGroupsFor, WORKSPACE_TEMPLATES } from './templates/templates'

const boardOf = (id: string) => ({
  kind: 'analysis',
  config: { settings: { board: boardText(BUILT_IN_BOARDS.find((item) => item.id === id)!.board) } },
})
const chart = { kind: 'chart', config: { settings: {} } }
const workspace = (id: string, ...panes: unknown[][]) =>
  ({
    id,
    layout: { panes: panes.map((widgets, at) => ({ id: `${id}-p${at}`, widgets, activeWidgetIndex: 0 })) },
  }) as unknown as ConsoleWorkspace

describe('顶栏「看盘」（#3124）', () => {
  it('找得到叠在别的标签后面的那张；眼前这个工作区里有就用它，没有按标签次序找', () => {
    const list = [
      workspace('a', [chart]),
      workspace('b', [chart], [chart, boardOf(DAY_BOARD)]),
      workspace('c', [boardOf(DAY_BOARD)]),
    ]
    expect(findDayBoard(list, 'a')).toEqual({ workspaceId: 'b', paneId: 'b-p1', index: 1 })
    expect(findDayBoard(list, 'c')).toEqual({ workspaceId: 'c', paneId: 'c-p0', index: 0 })
  })

  it('别的看板不算；没开着是 null', () => {
    expect(findDayBoard([workspace('a', [boardOf('cn-overview'), chart])], 'a')).toBeNull()
  })

  it('有同编号的模板可以新建，单独一组排在 A 股各组最前', () => {
    const template = WORKSPACE_TEMPLATES.find((item) => item.id === DAY_BOARD)!
    expect(template.group).toBe('day')
    expect(templateGroupsFor('cn')[0].id).toBe('day')
    expect(templateGroupsFor('all').map((group) => group.id)).toEqual(expect.arrayContaining(['general', 'day', 'pre']))
    const ids = templateGroupsFor('all').map((group) => group.id)
    expect(ids.indexOf('day')).toBe(ids.indexOf('general') + 1)
  })
})
