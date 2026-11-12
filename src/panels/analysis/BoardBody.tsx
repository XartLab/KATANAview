// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from 'react-grid-layout'
import {
  applyBoardAction,
  BOARD_COLS,
  boardScreenRows,
  boardText,
  boardTools,
  parseBoard,
  tileMinSize,
  type BoardAction,
} from '../../analysis/board'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { setBoardUi, useBoardUi } from './board-ui'
import { BoardFoot } from './BoardFoot'
import { BoardHead } from './BoardHead'
import { BoardLibrary } from './BoardLibrary'
import { boardToolName } from './board-tool-name'
import { BoardTile } from './BoardTile'
import 'react-grid-layout/css/styles.css'
import '../../styles/board.css'

// 看板的正文（#782，用户 2026-11-11 定「组件网格」方向）：一张 40 列的网格填满面板，每格一份分析工具。
// 布局存在面板的 board 设置里（analysis/board.ts），改布局跟改别的设置一样走 ctx.dispatch：跟着工作区存、能撤销、进 Agent 日志。
//
// 网格用 react-grid-layout（MIT）：编辑布局时拖格头换位置、拖右边与下边改大小，格子互不重叠、往上靠拢。
// 接法照 zadescoxp/order-flow-screener 的 components/GridWorkspace.tsx（Apache-2.0，2026-11-12 读；用户 2026-11-12：
// 「把参照仓库的网格工作区搬进看板」）：量容器的宽高、行高按一屏的行数分匀、只在编辑时开拖动与改大小、往上靠拢、
// 只在编辑时才把网格报回来的布局存下去。跟它不一样的地方：我们是 40 列、格子之间没有缝（一整块台面用细线分格），
// 所以间距是 0；格子排到一屏以下时我们加行、整体变矮，不出滚动条。

/** 一行最矮多少像素：格子太多时不再往下压，照参照仓库的 MIN_ROW_HEIGHT（16）。 */
const MIN_ROW_HEIGHT = 16

export function BoardBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const id = ctx.instance.id
  const ui = useBoardUi(id)
  const board = useMemo(() => parseBoard(ctx.settings.board), [ctx.settings.board])
  const [maximized, setMaximized] = useState<string | null>(null)
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true })
  const [height, setHeight] = useState(0)
  // 行高要按面板的高度分：量网格区的高，跟着面板大小变。
  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const measure = () => setHeight(element.clientHeight)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [containerRef])
  // 各格的回调要稳定（格子的上下文按它 memo），所以读最新的布局与 dispatch 走 ref；在提交之后记下，不在渲染里写 ref。
  const latest = useRef({ board, dispatch: ctx.dispatch, edit: ui.edit })
  useLayoutEffect(() => {
    latest.current = { board, dispatch: ctx.dispatch, edit: ui.edit }
  })
  const act = useCallback((action: BoardAction) => {
    const current = latest.current.board
    if (!current) return
    const next = applyBoardAction(current, action)
    if (next !== current) latest.current.dispatch({ type: 'set', key: 'board', value: boardText(next) })
  }, [])
  // 网格每次重排都会报一遍布局（挂上、面板变宽、别的格子被挤开）；只有人在编辑布局时才存。
  const onLayoutChange = useCallback(
    (next: Layout) => {
      if (!latest.current.edit) return
      act({ type: 'layout', items: next.map(({ i, x, y, w, h }) => ({ id: i, x, y, w, h })) })
    },
    [act],
  )
  const layout: Layout = useMemo(
    () =>
      (board?.tiles ?? []).map((tile) => {
        const min = tileMinSize(tile)
        return { i: tile.id, x: tile.x, y: tile.y, w: tile.w, h: tile.h, minW: min.w, minH: min.h, maxW: BOARD_COLS }
      }),
    [board],
  )
  // 格号：按阅读顺序（先上后下、同一行先左后右）从 1 编，状态条不带格头、不编号。
  const numbers = useMemo(() => {
    const ordered = (board?.tiles ?? []).filter((tile) => tile.role !== 'strip').sort((a, b) => a.y - b.y || a.x - b.x)
    return new Map(ordered.map((tile, at) => [tile.id, at + 1]))
  }, [board])
  const tools = useMemo(() => (board ? boardTools(board) : []), [board])
  // 各格取到的 A 股数据描述的最晚时刻（BoardTile 报上来）：文头的交易日没选时按它写，不写「最近交易日」这几个字。
  const [dataTimes, setDataTimes] = useState<Readonly<Record<string, number>>>({})
  const onDataTime = useCallback((tile: string, asOf: number | null) => {
    setDataTimes((current) => {
      if (asOf === null) {
        if (!(tile in current)) return current
        const { [tile]: _gone, ...rest } = current
        return rest
      }
      return current[tile] === asOf ? current : { ...current, [tile]: asOf }
    })
  }, [])
  const dataTime = useMemo(() => {
    const times = Object.values(dataTimes)
    return times.length > 0 ? Math.max(...times) : null
  }, [dataTimes])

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
  const rowHeight = Math.max(MIN_ROW_HEIGHT, Math.floor(height / boardScreenRows(board)))
  return (
    <div className={`kc-board${ui.edit ? ' is-edit' : ''}`}>
      <BoardHead preset={board.preset} tradeDate={String(ctx.settings.tradeDate ?? '')} dataTime={dataTime} />
      <div
        className="kc-board-grid"
        ref={containerRef}
        // 编辑布局时在格点上打一层点（board.css）：点距就是一列宽、一行高，拖格子时看得见往哪一格落。
        style={{ '--board-col': `${width / BOARD_COLS}px`, '--board-row': `${rowHeight}px` } as CSSProperties}
      >
        {board.tiles.length === 0 ? (
          <PanelState
            title={t`看板里还没有组件`}
            actions={<Button onClick={() => setBoardUi(id, { library: {} })}>{t`添加组件`}</Button>}
          >
            <p>{t`从组件库里挑分析工具放进来，一格一个，也可以几个叠在一格里当页签。`}</p>
          </PanelState>
        ) : mounted && width > 0 && height > 0 ? (
          <ReactGridLayout
            width={width}
            layout={layout}
            gridConfig={{ cols: BOARD_COLS, rowHeight, margin: [0, 0], containerPadding: [0, 0] }}
            dragConfig={{ enabled: ui.edit, handle: '.kc-board-tile-head', cancel: 'button', threshold: 3 }}
            resizeConfig={{ enabled: ui.edit, handles: ['se', 'e', 's'] }}
            compactor={verticalCompactor}
            onLayoutChange={onLayoutChange}
          >
            {board.tiles.map((tile) => (
              <div key={tile.id} className={`kc-board-cell${maximized === tile.id ? ' is-max' : ''}`}>
                <BoardTile
                  ctx={ctx}
                  tile={tile}
                  index={numbers.get(tile.id)}
                  edit={ui.edit}
                  maximized={maximized === tile.id}
                  onAct={act}
                  onMaximize={() => setMaximized((current) => (current === tile.id ? null : tile.id))}
                  onAddTab={() => setBoardUi(id, { library: { into: tile.id } })}
                  onDataTime={onDataTime}
                />
              </div>
            ))}
          </ReactGridLayout>
        ) : null}
      </div>
      <BoardFoot tools={tools} />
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
