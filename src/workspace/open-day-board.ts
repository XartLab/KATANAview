// SPDX-License-Identifier: AGPL-3.0-only
import { isBoardPanel, parseBoard } from '../analysis/board'
import type { ConsoleWorkspace, PaneId } from './model'

/** 顶栏「看盘」打开的那张看板（#3124）：内置看板与模板是同一个编号。 */
export const DAY_BOARD = 'cn-review'

export type OpenBoard = { workspaceId: string; paneId: PaneId; index: number }

/** 开着的「盘前盘中盘后」在哪：先看眼前这个工作区，再按标签的次序找；没开着是 null。 */
export function findDayBoard(workspaces: readonly ConsoleWorkspace[], currentId: string): OpenBoard | null {
  const ordered = [...workspaces].sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId))
  for (const { id, layout } of ordered)
    for (const pane of layout.panes)
      for (const [index, { kind, config }] of pane.widgets.entries())
        if (kind === 'analysis' && isBoardPanel(config.settings))
          if (parseBoard(config.settings.board)?.preset === DAY_BOARD)
            return { workspaceId: id, paneId: pane.id, index }
  return null
}
