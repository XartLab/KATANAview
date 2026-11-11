// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { Flag } from 'lucide-react'
import { useRef, type PointerEvent } from 'react'
import type { ColumnId } from '../kit/watchlist-model'
import type { WatchlistSort } from '../kit/watchlists'

// 自选表的列头：点一下排序（一次性：排好的顺序存进列表，行情变了不重排），再点反过来，第三下回到自定义顺序（排序前的顺序）。
// 品种一格里多一个小旗钮，点它按旗标排（有旗的在前，颜色按右键菜单里那排色点的次序），再点回到自定义顺序。
// 数值列的右边缘能拖：改这一列的宽（存在面板的列设置里，设置窗里的「重置」会还原）。列宽的拖法没有照抄哪家，是自选表的需要：
// 原版自选（tradingview.com/chart，2026-11-11 实操）列宽是固定的、不能拖，待核对是否登录后才有。

type Props = {
  columns: readonly { id: string }[]
  sort: WatchlistSort | null
  hidden: boolean
  label: (column: string) => string
  /** 列头悬停里写的口径：这几列是 24 小时滚动的，不占列头。 */
  caliber: (column: string) => string
  onSort: (column: ColumnId | 'flag') => void
  /** 拖列的右边缘改宽（像素）。 */
  onResize: (column: string, width: number) => void
  /** 现在显示的宽（像素）。 */
  widthOf: (column: string) => number
}

export function WatchlistColumnHeader({ columns, sort, hidden, label, caliber, onSort, onResize, widthOf }: Props) {
  const drag = useRef<{ column: string; x: number; width: number } | null>(null)
  const start = (event: PointerEvent<HTMLElement>, column: string) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { column, x: event.clientX, width: widthOf(column) }
  }
  const move = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current
    if (current) onResize(current.column, Math.max(48, Math.round(current.width + (event.clientX - current.x))))
  }
  return (
    <div role="row" aria-rowindex={1} className="kc-wl-head" hidden={hidden}>
      {columns.map((column) => {
        const sorted = sort?.column === column.id ? sort : null
        const columnId = column.id as ColumnId
        return (
          <div
            key={column.id}
            role="columnheader"
            aria-sort={sorted ? (sorted.descending ? 'descending' : 'ascending') : 'none'}
            className={`kc-wl-col${column.id === 'symbol' ? '' : ' is-end'}`}
          >
            <button
              type="button"
              className={sorted ? 'is-sorted' : undefined}
              onClick={() => onSort(columnId)}
              title={
                caliber(column.id)
                  ? t({
                      message: `${label(column.id)}（${caliber(column.id)}）：点一下排序，再点反过来，第三下回到自定义顺序`,
                      context: 'tooltip',
                    })
                  : t({
                      message: `${label(column.id)}：点一下排序，再点反过来，第三下回到自定义顺序`,
                      context: 'tooltip',
                    })
              }
            >
              {label(column.id)}
              {sorted && (
                <span className="kc-sort-mark" aria-hidden="true">
                  {sorted.descending ? '▼' : '▲'}
                </span>
              )}
            </button>
            {column.id === 'symbol' && (
              <button
                type="button"
                className={`kc-wl-col-flag${sort?.column === 'flag' ? ' is-sorted' : ''}`}
                aria-label={t`按旗标排序`}
                title={t({ message: '按旗标排序：有旗的在前；再点回到自定义顺序', context: 'tooltip' })}
                onClick={() => onSort('flag')}
              >
                <Flag aria-hidden="true" />
              </button>
            )}
            {column.id !== 'symbol' && (
              <span
                className="kc-wl-col-grip"
                role="separator"
                aria-orientation="vertical"
                aria-label={t`拖动改${label(column.id)}的列宽`}
                onPointerDown={(event) => start(event, column.id)}
                onPointerMove={move}
                onPointerUp={() => (drag.current = null)}
                onPointerCancel={() => (drag.current = null)}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
