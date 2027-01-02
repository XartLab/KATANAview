// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, type ReactNode } from 'react'
import { Check, Columns2, Columns3, Columns4, LayoutGrid, Pencil, Plus, RotateCcw } from 'lucide-react'
import { boardText, parseBoard, type Board } from '../../analysis/board'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { columnLayout, templateLayout } from './board-layout'
import { useClockBoard } from './use-clock-board'
import type { MenuEntry, PanelContext } from '../kit/types'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { setBoardUi, useBoardUi } from './board-ui'

export function BoardTools({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const id = ctx.instance.id
  const ui = useBoardUi(id)
  const stored = useMemo(() => parseBoard(ctx.settings.board), [ctx.settings.board])
  const board = useClockBoard(stored, ctx.settings.tradeDate)
  const entries: MenuEntry[] = []
  function choice(label: string, icon: ReactNode, next: Board | null) {
    if (!next) return
    entries.push({
      type: 'item',
      label,
      icon,
      checked: next === board,
      onSelect: () => {
        setBoardUi(id, { edit: false })
        if (next !== board) ctx.dispatch({ type: 'set', key: 'board', value: boardText(next) })
      },
    })
  }
  if (board) {
    choice(t`两列`, <Columns2 />, columnLayout(board, 2))
    choice(t`三列`, <Columns3 />, columnLayout(board, 3))
    choice(t`四列`, <Columns4 />, columnLayout(board, 4))
    choice(t`恢复模板布局`, <RotateCcw />, templateLayout(board))
  }
  if (entries.length) entries.push({ type: 'separator' })
  entries.push({
    type: 'item',
    label: ui.edit ? t`完成编辑` : t`编辑格子`,
    icon: ui.edit ? <Check /> : <Pencil />,
    onSelect: () => setBoardUi(id, { edit: !ui.edit }),
  })
  return (
    <>
      <ToolButton
        label={t`添加组件`}
        pressed={ui.library !== null}
        title={t({ message: '从组件库往看板里加一格', context: 'tooltip' })}
        onClick={() => setBoardUi(id, { library: ui.library ? null : {} })}
      >
        <Plus aria-hidden="true" />
      </ToolButton>
      <DropdownTool
        title={t`看板布局`}
        className={ui.edit ? 'is-on' : undefined}
        label={<LayoutGrid aria-hidden="true" />}
        entries={entries}
      />
    </>
  )
}
