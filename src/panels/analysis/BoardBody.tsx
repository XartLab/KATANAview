// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { applyBoardAction, BOARD_COLS, boardRows, boardText, parseBoard, type BoardAction } from '../../analysis/board'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { setBoardUi, useBoardUi } from './board-ui'
import { BoardLibrary } from './BoardLibrary'
import { boardToolName } from './board-tool-name'
import { BoardTile } from './BoardTile'
import '../../styles/board.css'

// 看板的正文（#782，用户 2026-11-11 定「组件网格」方向）：一张 40 列的网格填满面板，每格一份分析工具。
// 布局存在面板的 board 设置里（analysis/board.ts），改布局跟改别的设置一样走 ctx.dispatch：跟着工作区存、能撤销、进 Agent 日志。

export function BoardBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const id = ctx.instance.id
  const ui = useBoardUi(id)
  const board = useMemo(() => parseBoard(ctx.settings.board), [ctx.settings.board])
  const [maximized, setMaximized] = useState<string | null>(null)
  // 各格的回调要稳定（格子的上下文按它 memo），所以读最新的布局与 dispatch 走 ref；在提交之后记下，不在渲染里写 ref。
  const latest = useRef({ board, dispatch: ctx.dispatch })
  useLayoutEffect(() => {
    latest.current = { board, dispatch: ctx.dispatch }
  })
  const act = useCallback((action: BoardAction) => {
    const current = latest.current.board
    if (!current) return
    const next = applyBoardAction(current, action)
    if (next !== current) latest.current.dispatch({ type: 'set', key: 'board', value: boardText(next) })
  }, [])

  if (!board) {
    return (
      <PanelState title={t`看板的布局读不出来`}>
        <p>{t`存着的布局不是看板认得的写法。在工具条的「工具」里换成一份内置工具，或者重新从模板新建。`}</p>
      </PanelState>
    )
  }
  const library = ui.library
  const target = library?.into ? board.tiles.find((tile) => tile.id === library.into) : undefined
  const used = new Set((target ? [target] : board.tiles).flatMap((tile) => tile.tools))
  return (
    <div className={`kc-board${ui.edit ? ' is-edit' : ''}`}>
      {board.tiles.length === 0 ? (
        <PanelState
          title={t`看板里还没有组件`}
          actions={<Button onClick={() => setBoardUi(id, { library: {} })}>{t`添加组件`}</Button>}
        >
          <p>{t`从组件库里挑分析工具放进来，一格一个，也可以几个叠在一格里当页签。`}</p>
        </PanelState>
      ) : (
        <div
          className="kc-board-grid"
          style={{
            gridTemplateColumns: `repeat(${BOARD_COLS}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${boardRows(board)}, minmax(0, 1fr))`,
          }}
        >
          {board.tiles.map((tile) => (
            <BoardTile
              key={tile.id}
              ctx={ctx}
              tile={tile}
              edit={ui.edit}
              maximized={maximized === tile.id}
              onAct={act}
              onMaximize={() => setMaximized((current) => (current === tile.id ? null : tile.id))}
              onAddTab={() => setBoardUi(id, { library: { into: tile.id } })}
            />
          ))}
        </div>
      )}
      {library ? (
        <BoardLibrary
          used={used}
          into={target ? boardToolName(target.tools[target.active] ?? target.tools[0]) : undefined}
          onAdd={(tool) => {
            act({ type: 'add', tool, ...(target ? { into: target.id } : {}) })
            // 往一格里叠页签是一次一个；新开格子可以连着加几个，抽屉留着。
            if (target) setBoardUi(id, { library: null })
          }}
          onClose={() => setBoardUi(id, { library: null })}
        />
      ) : null}
    </div>
  )
}
