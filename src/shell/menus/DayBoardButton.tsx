// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { LayoutDashboard } from 'lucide-react'
import { MAX_WORKSPACES } from '../../workspace/model'
import { DAY_BOARD, findDayBoard } from '../../workspace/open-day-board'
import { useSelector } from '@tanstack/react-store'
import type { ConsoleController } from '../../workspace/store'

/**
 * 顶栏的「看盘」（#3124，用户 2026-12-26：看板藏在模板菜单底下，找不到）：一直都在，点一下就到「盘前盘中盘后」。
 * 开着就切过去，没开才新建一个标签。落在哪一页由看板自己按北京时间定（analysis/board-clock.ts）。
 */
export function DayBoardButton({
  controller,
  workspaceId,
  onGo,
}: {
  controller: ConsoleController
  workspaceId: string
  onGo: (workspaceId: string) => void
}) {
  const { t } = useLingui()
  const workspaces = useSelector(controller.store, (state) => state.workspace.workspaces)
  const open = findDayBoard(workspaces, workspaceId)
  const full = !open && workspaces.length >= MAX_WORKSPACES
  return (
    <button
      type="button"
      className="kc-pinned-tool kc-day-board"
      aria-label={t`看盘：打开「盘前盘中盘后」`}
      title={full ? t`标签已满，关掉一个再打开` : t`打开「盘前盘中盘后」，按北京时间落在对应的一页`}
      disabled={full}
      onClick={() => {
        if (open) {
          controller.selectWidgetTab(open.workspaceId, open.paneId, open.index)
          onGo(open.workspaceId)
          return
        }
        const id = controller.createWorkspaceFromTemplate(`ws-${crypto.randomUUID()}`, DAY_BOARD)
        if (id) onGo(id)
      }}
    >
      <LayoutDashboard size={15} aria-hidden="true" />
      <span className="kc-pinned-tool-text">{t`看盘`}</span>
    </button>
  )
}
