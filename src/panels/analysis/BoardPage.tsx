// SPDX-License-Identifier: AGPL-3.0-only
import { memo, useDeferredValue, useLayoutEffect, useState, type ComponentProps } from 'react'
import ReactGridLayout, { verticalCompactor, type Layout } from 'react-grid-layout'
import type { BoardTile as Tile } from '../../analysis/board'
import { createPageGate, PageGateContext } from '../kit/analysis-body/page-gate'
import { BoardTile } from './BoardTile'

type Props = {
  tiles: readonly Tile[]
  layout: Layout
  width: number
  cols: number
  rowHeight: number
  gap: number
  editable: boolean
  onLayoutChange: (layout: Layout) => void
  /** 格号；不编号的看板不给。 */
  numbers?: ReadonlyMap<string, number>
  maximized: string | null
} & Pick<ComponentProps<typeof BoardTile>, 'ctx' | 'edit' | 'onAct' | 'onMaximize' | 'onAddTab' | 'themes' | 'stock'>

/** 看板的一页。切走后留着（board-keep.ts）：不占地方、不重画，取数停在门外（page-gate.ts）。 */
export function BoardPage({ shown, ...props }: Props & { shown: boolean }) {
  const [gate] = useState(createPageGate)
  useLayoutEffect(() => gate.open(shown), [gate, shown])
  // 切回来先把留着的原样亮出来，各格随后在过渡里对上新的设置：一起做的话这一帧要一百多毫秒。
  const caughtUp = useDeferredValue(shown)
  return (
    <div className="kc-board-page" data-shown={shown} aria-hidden={!shown || undefined}>
      <PageGateContext value={gate}>
        <PageGrid {...props} shown={shown && caughtUp} />
      </PageGateContext>
    </div>
  )
}

const PageGrid = memo(
  function PageGrid(props: Props & { shown: boolean }) {
    const { width, cols, rowHeight, gap, editable, maximized, numbers } = props
    return (
      <ReactGridLayout
        width={width}
        layout={props.layout}
        gridConfig={{ cols, rowHeight, margin: [gap, gap], containerPadding: [gap, gap] }}
        dragConfig={{ enabled: editable, handle: '.kc-board-tile-head', cancel: 'button', threshold: 3 }}
        resizeConfig={{ enabled: editable, handles: ['se', 'e', 's'] }}
        compactor={verticalCompactor}
        onLayoutChange={props.onLayoutChange}
      >
        {props.tiles.map((tile) => (
          <div key={tile.id} className={`kc-board-cell${maximized === tile.id ? ' is-max' : ''}`}>
            <BoardTile
              ctx={props.ctx}
              tile={tile}
              index={numbers?.get(tile.id)}
              edit={props.edit}
              maximized={maximized === tile.id}
              onAct={props.onAct}
              onMaximize={props.onMaximize}
              onAddTab={props.onAddTab}
              themes={props.themes}
              stock={props.stock}
            />
          </div>
        ))}
      </ReactGridLayout>
    )
  },
  // 切走的页停在切走前那一次画的样子：父级给的是别的页的格子。
  (_, next) => !next.shown,
)
