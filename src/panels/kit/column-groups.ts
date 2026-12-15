// SPDX-License-Identifier: AGPL-3.0-only
import type { Text } from '../../i18n/text'
import type { ColumnSpec } from './types'

// 列设置里的分组（#2851，照 TSP 自选「列」设置的分组：价格、成交、财务……，frontend/src/lib/watchlist-columns.ts 的 COLUMN_GROUPS，ee36b0f）：
// 一组列在设置窗里上面有一行组名，能整组勾。分组只管设置窗怎么排，不管表怎么画。
// 分组本该是 ColumnSpec 的一个字段，但 kit/types.ts 是枢纽文件（AGENTS.md「枢纽文件串行」），这次不改它：
// 用 ColumnSpec 的子类型带上 group，设置窗按它读。以后改枢纽时把 group 并进 ColumnSpec，这个文件就删掉（PR #2851 里记着）。

export type GroupedColumnSpec = ColumnSpec & { group?: Text }

/** 给一串列都标上同一个组。 */
export const withColumnGroup = (group: Text, specs: readonly ColumnSpec[]): GroupedColumnSpec[] =>
  specs.map((spec) => ({ ...spec, group }))

/** 这一列属于哪个组；没标的是 undefined。 */
export const columnGroupOf = (spec: ColumnSpec | undefined): Text | undefined =>
  (spec as GroupedColumnSpec | undefined)?.group
