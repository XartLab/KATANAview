// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  SUMMARY_COLUMNS,
  SUMMARY_LABEL,
  formatAmount,
  formatChange,
  formatFunding,
  nextStat,
  summarize,
  type ColumnId,
  type SummaryStat,
  type WatchRow,
} from '../kit/watchlist-model'

// 自选表尾的汇总行（从 WatchlistTable 拆出来，行为不变）：点 Σ 换 Min、Max、Avg、Median。

type Props = {
  columns: readonly { id: string }[]
  rows: readonly WatchRow[]
  stat: SummaryStat
  rowCount: number
  onStat: (next: SummaryStat) => void
}

export function WatchlistSummaryRow({ columns, rows, stat, rowCount, onStat }: Props) {
  return (
    <div role="row" aria-rowindex={rowCount} className="kc-wl-sum">
      {columns.map((column) => {
        const columnId = column.id as ColumnId
        if (columnId === 'symbol')
          return (
            <div key={column.id} role="gridcell" className="kc-wl-symbol">
              <button
                type="button"
                className="kc-wl-sum-stat"
                title={t({ message: '汇总方式：点一下换 Min、Max、Avg、Median', context: 'tooltip' })}
                onClick={(event) => {
                  event.stopPropagation()
                  onStat(nextStat(stat))
                }}
              >
                Σ {SUMMARY_LABEL[stat]}
              </button>
            </div>
          )
        const value = SUMMARY_COLUMNS.includes(columnId) ? summarize(rows, columnId, stat) : null
        const text =
          value === null
            ? '—'
            : columnId === 'change'
              ? formatChange(value)
              : columnId === 'funding'
                ? formatFunding(value)
                : formatAmount(value)
        return (
          <div key={column.id} role="gridcell" className="kc-wl-num">
            <span className="kc-wl-value">{text}</span>
          </div>
        )
      })}
    </div>
  )
}
