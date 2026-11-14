// SPDX-License-Identifier: AGPL-3.0-only
import type { Unavailable } from '../format'
import { MAX_GPU_SCATTER_ROWS, MAX_TABLE_ROWS, tooManyRows, type Row } from '../tables'

// 散点规格 → ChartGPU 画法的计划（#1900）。只认一类规格：单层 point 标记、x / y 都是定量字段、可选一个名义色字段，
// 其余（多层、transform、params、条件编码、文字层……）一律不认，由调用方回落到 Vega（返回 null）。
// 认得少是有意的：ChartGPU 画不出 Vega-Lite 的整套规格，宁可回落也不静悄悄少画东西。
// 例如 `watchlist-scatter`（强弱象限）有零线、中位数虚线、象限文字、联动光晕与每点旁的名字七层，不在这一类里，仍走 Vega。

export type Field = { field: string; title?: string; format?: string }

export type ScatterPlan = {
  table: string
  height: number
  x: Field
  y: Field
  /** 直径（像素）：Vega 的 size 是面积，81 → 9。 */
  diameter: number
  color?: { field: string; domain?: readonly string[]; range?: string | readonly string[] }
  tooltip: Field[]
}

const DEFAULT_HEIGHT = 240
// plot-theme.ts 的 point.size：规格没写 size 时 Vega 取这个面积（9px 直径，≥ 8px）。
const DEFAULT_AREA = 81

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

function quantitative(value: unknown): Field | null {
  if (!isRecord(value) || value.type !== 'quantitative' || typeof value.field !== 'string') return null
  // 只认轴上的标题与格式；带 scale / bin / aggregate / timeUnit 等的不认。
  const allowed = new Set(['field', 'type', 'axis', 'title'])
  if (Object.keys(value).some((key) => !allowed.has(key))) return null
  const axis = value.axis
  if (axis !== undefined && !isRecord(axis)) return null
  if (isRecord(axis) && Object.keys(axis).some((key) => key !== 'title' && key !== 'format' && key !== 'tickCount'))
    return null
  return { field: value.field, title: text(axis?.title) ?? text(value.title), format: text(axis?.format) }
}

function colorOf(value: unknown): ScatterPlan['color'] | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value) || typeof value.field !== 'string') return null
  if (value.type !== 'nominal' && value.type !== 'ordinal') return null
  if (Object.keys(value).some((key) => !['field', 'type', 'scale', 'legend'].includes(key))) return null
  const scale = value.scale
  if (
    scale !== undefined &&
    (!isRecord(scale) || Object.keys(scale).some((key) => key !== 'domain' && key !== 'range'))
  )
    return null
  const domain = isRecord(scale) && Array.isArray(scale.domain) ? scale.domain.map(String) : undefined
  const range = isRecord(scale) ? scale.range : undefined
  if (
    range !== undefined &&
    typeof range !== 'string' &&
    !(Array.isArray(range) && range.every((c) => typeof c === 'string'))
  )
    return null
  return { field: value.field, domain, range: range as string | readonly string[] | undefined }
}

function tooltipOf(value: unknown): Field[] | null {
  if (value === undefined) return []
  const items = Array.isArray(value) ? value : [value]
  const fields: Field[] = []
  for (const item of items) {
    if (!isRecord(item) || typeof item.field !== 'string') return null
    fields.push({ field: item.field, title: text(item.title), format: text(item.format) })
  }
  return fields
}

/** 这份规格能不能走 ChartGPU 的散点；能就给计划，不能给 null。 */
export function scatterPlan(spec: Record<string, unknown>): ScatterPlan | null {
  const layers = spec.layer
  const unit = Array.isArray(layers) ? (layers.length === 1 && isRecord(layers[0]) ? layers[0] : null) : spec
  if (!unit) return null
  // 外层只许有 data / height / width / title 与（单层时的）layer；有 params、transform、config 等的不认。
  const outer = new Set(['data', 'height', 'width', 'layer', 'mark', 'encoding', 'title', 'description'])
  if (Object.keys(spec).some((key) => !outer.has(key))) return null
  if (Array.isArray(layers) && Object.keys(unit).some((key) => key !== 'mark' && key !== 'encoding')) return null
  const mark = unit.mark
  const markType = typeof mark === 'string' ? mark : isRecord(mark) ? mark.type : undefined
  if (markType !== 'point') return null
  // 点的外观只认「实心」；别的标记属性（size、opacity、shape……）不认，规格得写在 encoding.size 里才算。
  if (isRecord(mark) && Object.keys(mark).some((key) => key !== 'type' && key !== 'filled')) return null
  if (isRecord(mark) && mark.filled === false) return null
  const data = isRecord(spec.data) ? spec.data : isRecord(unit.data) ? unit.data : null
  if (!data || typeof data.name !== 'string' || Object.keys(data).length !== 1) return null
  const encoding = unit.encoding
  if (!isRecord(encoding)) return null
  if (Object.keys(encoding).some((key) => !['x', 'y', 'color', 'size', 'tooltip'].includes(key))) return null
  const x = quantitative(encoding.x)
  const y = quantitative(encoding.y)
  if (!x || !y) return null
  const color = colorOf(encoding.color)
  if (color === null) return null
  const tooltip = tooltipOf(encoding.tooltip)
  if (tooltip === null) return null
  let area = DEFAULT_AREA
  if (encoding.size !== undefined) {
    const size = encoding.size
    if (!isRecord(size) || Object.keys(size).length !== 1 || typeof size.value !== 'number' || !(size.value > 0))
      return null
    area = size.value
  }
  const height = typeof spec.height === 'number' && spec.height > 0 ? spec.height : DEFAULT_HEIGHT
  return { table: data.name, height, x, y, diameter: Math.sqrt(area), color: color ?? undefined, tooltip }
}

export type Group = {
  /** 色字段的值（没有色字段时是空串）。 */
  key: string
  /** 画出去的点对应的行，按 data 顺序（悬停时用 dataIndex 找回这一行）。 */
  rows: Row[]
  /** [x0, y0, x1, y1, …] */
  points: Float32Array
}

/** 按色字段分组；x 或 y 不是有限数的行不画（Vega 也不画）。组的顺序：规格写了 domain 就按它，没写按首次出现。 */
export function groupRows(plan: ScatterPlan, rows: readonly Row[]): Group[] {
  const groups = new Map<string, Row[]>()
  for (const name of plan.color?.domain ?? []) groups.set(name, [])
  const colorField = plan.color?.field
  for (const row of rows) {
    const x = row[plan.x.field]
    const y = row[plan.y.field]
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue
    const key = colorField === undefined ? '' : String(row[colorField])
    let list = groups.get(key)
    if (!list) {
      // domain 写了但这个值不在里面：Vega 会把它染成未知色，这里也单独成一组，取调色板里的下一档。
      list = []
      groups.set(key, list)
    }
    list.push(row)
  }
  return [...groups]
    .filter(([, list]) => list.length > 0)
    .map(([key, list]) => {
      const points = new Float32Array(list.length * 2)
      list.forEach((row, i) => {
        points[i * 2] = row[plan.x.field] as number
        points[i * 2 + 1] = row[plan.y.field] as number
      })
      return { key, rows: list, points }
    })
}

/** Plot 的数据输入最多几行：只有走 ChartGPU 的散点（有计划且 WebGPU 可用）放开，别的一律照旧（#1922）。 */
export const tableRowLimit = (plan: ScatterPlan | null, gpu: boolean) =>
  plan && gpu ? MAX_GPU_SCATTER_ROWS : MAX_TABLE_ROWS

/** 交给 Vega 画之前的检查：ChartGPU 放开的行数 Vega 画不动，回落时超过 50_000 行照旧写原因、不画（#1922）。 */
export const vegaRowsProblem = (rows: readonly Row[] | undefined): Unavailable | null =>
  rows && rows.length > MAX_TABLE_ROWS ? tooManyRows(MAX_TABLE_ROWS) : null
