// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这里的话是校验与取不到的原因，写给 Agent 和定义的作者看（跟 agent-guide.ts 的目录说明同一类）、不是界面文案，不随界面语言变 */
import type { DatasetField } from '@katanaview/market/wire'
import { isUnavailable, unavailable, type Unavailable } from './format'

// 把现有函数的输出（决策记录 0039，MVP 不改它们的返回形状）统一成「一列对象」，给 transform 和 Plot 用。
// - query 的结果：{ rows, fields, … } 取 rows。
// - stats：一列对象。
// - closes 等数组：一列数，转成 { i, value } 行（i 从 0 起，旧在前）。
// 取不到的原因原样往下传。纯函数。

export type Row = Record<string, unknown>
/** transform 的输出：行加字段说明（Table 按字段说明出列，Plot、field 只用行）。 */
export type Table = { fields: DatasetField[]; rows: Row[] }

/** 每个数据输入最多几行（Plot 与 transform 共用）：再多是在拿分析组件当数据导出，画布也画不动。 */
export const MAX_TABLE_ROWS = 50_000

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 函数输出 → 行。undefined（还没到）原样返回；取不到的原因、认不出的形状、超限返回 Unavailable。 */
export function rowsOf(value: unknown): Row[] | Unavailable | undefined {
  if (value === undefined || value === null) return undefined
  if (isUnavailable(value)) return value
  let list: unknown = value
  if (isRow(value) && 'rows' in value) list = value.rows
  if (!Array.isArray(list)) return unavailable('输入不是表：要来自返回表、一列对象或一列数的平台函数')
  if (list.length > MAX_TABLE_ROWS) return unavailable(`数据超过 ${MAX_TABLE_ROWS} 行，请先在函数参数里缩小范围`)
  if (list.length > 0 && list.every((item) => typeof item === 'number'))
    return (list as number[]).map((item, i) => ({ i, value: item }))
  if (!list.every(isRow)) return unavailable('输入不是表：一列里既有对象又有别的值')
  return list
}

/** 按行里的值推字段说明：数值、布尔、文本三类，列名就是表头。 */
export function fieldsOf(rows: readonly Row[]): DatasetField[] {
  const names: string[] = []
  for (const row of rows.slice(0, 50)) for (const key of Object.keys(row)) if (!names.includes(key)) names.push(key)
  return names.map((name): DatasetField => {
    const sample = rows.find((row) => row[name] !== null && row[name] !== undefined)?.[name]
    if (typeof sample === 'number') return { name, label: name, type: 'number', role: 'value' }
    if (typeof sample === 'boolean') return { name, label: name, type: 'boolean', role: 'category' }
    return { name, label: name, type: 'text', role: 'label' }
  })
}

export const tableOf = (rows: Row[]): Table => ({ fields: fieldsOf(rows), rows })
