// SPDX-License-Identifier: AGPL-3.0-only
import type { Text } from '../../../i18n/text'
import type { ColumnSpec } from '../types'

// 列设置里的分组（价格、成交、财务……）：设置窗按 group 在一组列上面写一行组名、能整组勾。
// kit/types.ts 是枢纽文件，group 先用 ColumnSpec 的子类型带，以后并进 ColumnSpec 再删这个文件。

export type GroupedColumnSpec = ColumnSpec & { group?: Text }

/** 给一串列都标上同一个组。 */
export const withColumnGroup = (group: Text, specs: readonly ColumnSpec[]): GroupedColumnSpec[] =>
  specs.map((spec) => ({ ...spec, group }))

/** 这一列属于哪个组；没标的是 undefined。 */
export const columnGroupOf = (spec: ColumnSpec | undefined): Text | undefined =>
  (spec as GroupedColumnSpec | undefined)?.group
