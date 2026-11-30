// SPDX-License-Identifier: AGPL-3.0-only
import type { GridColumn } from '@katana-ui/react/blocks'
import {
  BOARD_LIMIT_PERCENT,
  BoardMark,
  LIMIT_STATUS_ORDER,
  LimitStatus,
  StreakBadge,
  streakSortKey,
  streakText,
  type CnLabels,
  type LimitStatusKey,
} from '@katana-ui/react/cn'
import type { ReactNode } from 'react'
import { plainText } from '../format'
import { boardOf, streakOf } from '../cn-pieces'
import type { TableColumn, TableRow } from '../table-rows'

// 目录表格的 A 股列（#2194）：连板（streak）、涨停状态（limitStatus）、板块标（board）。
// 钉住的 KatanaUI（2bd1bc2）的 DataGrid 有 streak 与 limitStatus 两种列类型，没有 board 与 cnAmount（KatanaUI#151，在 v0.4.0 里）；
// 这三种这里统一画成 custom 列：值认不出时（人气榜的标签「持续上榜」不是连板、梯队的状态「没涨停」不是涨停状态）照原文写、不写「—」，原生列类型做不到这一点。
// 升到 KatanaUI v0.4.0 后 board 换成原生 board 列、金额换成原生 cnAmount 列（#2352）：改这个文件与 analysis/format.ts 的 cnAmountText 两处。

type Item = { row: TableRow }

const isLimitStatus = (value: string): value is LimitStatusKey =>
  (LIMIT_STATUS_ORDER as readonly string[]).includes(value)

/** A 股三种列的 DataGrid 列；不是这三种返回 null（由 DataTable 照原样画）。linked 是联动按钮的包装（点这一格写联动通道）。 */
export function cnItemColumn<R extends Item>(
  column: TableColumn,
  labels: CnLabels,
  linked: (content: ReactNode, text: string) => ReactNode,
): GridColumn<R> | null {
  const read = (item: R): unknown => item.row[column.key]
  if (column.item === 'streak') {
    return {
      id: column.key,
      type: 'custom',
      text: (item) => {
        const streak = streakOf(read(item))
        return streak === null ? plainText(read(item)) : streakText(streak, labels.streak)
      },
      sort: (item) => streakSortKey(streakOf(read(item))),
      cell: (item) => {
        const streak = streakOf(read(item))
        const text = plainText(read(item))
        if (streak !== null) return linked(<StreakBadge streak={streak} labels={labels.streak} />, text)
        return text || '—'
      },
    }
  }
  if (column.item === 'limitStatus') {
    const written = (item: R) => {
      const value = plainText(read(item))
      return column.map?.[value] ?? value
    }
    return {
      id: column.key,
      type: 'custom',
      text: (item) => {
        const value = plainText(read(item))
        return isLimitStatus(value) ? labels.limitStatus.status[value] : written(item)
      },
      sort: (item) => {
        const value = plainText(read(item))
        return isLimitStatus(value) ? LIMIT_STATUS_ORDER.indexOf(value) : undefined
      },
      cell: (item) => {
        const value = plainText(read(item))
        if (isLimitStatus(value)) return linked(<LimitStatus status={value} labels={labels.limitStatus} />, value)
        // 不是涨停状态的（梯队里昨天的票今天没接上：没涨停）写成淡字，不画胶囊。
        return written(item) ? <span className="kc-an-cell-muted">{written(item)}</span> : '—'
      },
    }
  }
  if (column.item === 'board') {
    const kind = (item: R) => boardOf(read(item), column.nameKey ? item.row[column.nameKey] : undefined)
    return {
      id: column.key,
      type: 'custom',
      // 复制与导出写板块名（主板也写），屏幕上主板不画标（BoardMark 的默认）。
      text: (item) => {
        const value = kind(item)
        return value === null ? '' : labels.board.kind[value]
      },
      sort: (item) => {
        const value = kind(item)
        return value === null ? undefined : BOARD_LIMIT_PERCENT[value]
      },
      cell: (item) => <BoardMark kind={kind(item)} labels={labels.board} />,
    }
  }
  return null
}
