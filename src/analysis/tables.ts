// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { DatasetField } from '@katanaview/market/wire/dataset'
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

/**
 * 走 ChartGPU 的散点（WebGPU 可用且规格是 gpu/scatter-plan.ts 认得的单层散点）每个数据输入最多几行（#1922）。
 * 依据：2026-11-14 在本机真 Chrome（WebGPU，开发服务器）里实测 ChartGPU 散点 1e6 行、两个色系列、3 个字段：
 * 建图到两帧后 144 ms（1e5 行含首次编译着色器 555 ms），JS 堆 +52 MB（行对象）+14 MB（图），
 * 显存没有读数（浏览器不给）。再往上行对象本身就吃数百 MB 堆，所以取实测过的 1e6。
 */
export const MAX_GPU_SCATTER_ROWS = 1_000_000

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 超过上限的原因（同名遮住导出的常量：占位符名不变，译文 en.po 照用）。 */
export function tooManyRows(limit: number): Unavailable {
  const MAX_TABLE_ROWS = limit
  return unavailable(msg`数据超过 ${MAX_TABLE_ROWS} 行，请先在函数参数里缩小范围`)
}

/** 函数输出 → 行。undefined（还没到）原样返回；取不到的原因、认不出的形状、超限返回 Unavailable。 */
export function rowsOf(value: unknown, limit = MAX_TABLE_ROWS): Row[] | Unavailable | undefined {
  if (value === undefined || value === null) return undefined
  if (isUnavailable(value)) return value
  let list: unknown = value
  if (isRow(value) && 'rows' in value) list = value.rows
  if (!Array.isArray(list)) return unavailable(msg`输入不是表：要来自返回表、一列对象或一列数的平台函数`)
  if (list.length > limit) return tooManyRows(limit)
  if (list.length > 0 && list.every((item) => typeof item === 'number'))
    return (list as number[]).map((item, i) => ({ i, value: item }))
  if (!list.every(isRow)) return unavailable(msg`输入不是表：一列里既有对象又有别的值`)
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
