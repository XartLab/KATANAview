// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ColumnId } from '../kit/watchlist-model'
import type { WatchlistSort } from '../kit/watchlists'

// 自选表的列头（从 WatchlistTable 拆出来，行为不变）：点一下排序，再点反过来，第三下回到加进来的顺序。

type Props = {
  columns: readonly { id: string }[]
  sort: WatchlistSort | null
  hidden: boolean
  label: (column: string) => string
  /** 列头悬停里写的口径：这几列是 24 小时滚动的，不占列头。 */
  caliber: (column: string) => string
  onSort: (column: ColumnId) => void
}

export function WatchlistColumnHeader({ columns, sort, hidden, label, caliber, onSort }: Props) {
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
                      message: `${label(column.id)}（${caliber(column.id)}）：点一下排序，再点反过来，第三下回到加进来的顺序`,
                      context: 'tooltip',
                    })
                  : t({
                      message: `${label(column.id)}：点一下排序，再点反过来，第三下回到加进来的顺序`,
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
          </div>
        )
      })}
    </div>
  )
}
