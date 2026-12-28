// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetCell, DatasetField, DatasetRow } from '@katanaview/market/wire/dataset'

// 自建分析页（#2783，TSP U03）的「定义 + 数据集行 → 表格行」：筛选、分组聚合、排名、排序、截前几行。纯函数，不碰 i18n、DOM 与时间，
// 金样例在 user-page-rows.vectors.json（输入与期望输出），以后搬到 Rust 照它核对。页面定义的形状与校验在 user-page.ts。
// 三种模板的口径照 TSP 的分析菜单（shy3130/tick-stock-panel，MIT，提交 ef7a9c9c，2026-12-08 读 frontend/src/pages/settings/ExtPages.tsx
// 与 backend/app/api/analysis.py，只看口径、没拷代码）：维度热度榜 = 按一个字段分组，数每组几行、再算几项指标；指标排名榜 = 按一个数值字段从大到小排；
// 明细表 = 选几列照原样列。跟 TSP 不同的地方：
// - 聚合只给平均、最大、最小，不给求和：能不能相加（成交额能、涨跌幅不能）靠字段的类型与单位推不出（不变量清单「字段语义」，#2231）；
// - 缺值（停牌没有价）不当 0：筛选里只有「有值 / 缺值」认它，排名排在最后、名次是缺的，聚合跳过它，一组全缺就是缺；
// - 截了前几行就把截掉多少交出去（total），由界面写「另有 N 行」，不悄悄截断（决策记录 0030）。
// 文字比较按码点（不按语言的排序规则）：同一份输入在任何机器、任何语言上排出同一个次序，Rust 版照样能对上。

export const PAGE_TEMPLATES = ['dimension', 'ranking', 'table', 'embed'] as const
export type PageTemplate = (typeof PAGE_TEMPLATES)[number]

export const PAGE_AGGREGATES = ['avg', 'max', 'min'] as const
export type PageAggregate = (typeof PAGE_AGGREGATES)[number]

/** 筛选的比较：数值字段用大小比较，文字用等于、包含，任何字段都能筛「有值 / 缺值」。 */
export const FILTER_OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'present', 'missing'] as const
export type FilterOp = (typeof FILTER_OPS)[number]

export type PageFilter = { field: string; op: FilterOp; value?: string | number | boolean }
export type PageMetric = { field: string; op: PageAggregate }
export type PageSort = { field: string; descending: boolean }

/**
 * 一张自建页的定义：纯数据，可以导出、导入、交给 Agent 看。字段名都是数据集声明的字段（DatasetSpec.fields 的 name）。
 * - dimension：维度热度榜，按 dimension 分组，每组一行：组名、行数、metrics 里的每一项；
 * - ranking：指标排名榜，按 rankBy 排（descending 默认从大到小），每行前面加名次，列是 columns（rankBy 不在其中就补在最后）；
 * - table：明细表，列是 columns，sort 给了就按它排。
 * - embed：URL 嵌入页，只嵌 url 那个网页，不绑数据集，下面这些筛选、排序都用不上。
 * filters 都满足才留（且）；limit 给了只留前几行，截掉的行数在结果的 total 里。
 */
export type PageDefinition = {
  name: string
  template: PageTemplate
  /** embed 不取数，是空串。 */
  dataset: string
  /** embed 用：要嵌的 https 网址，可带联动品种占位（同看板「网页」格）。 */
  url?: string
  dimension?: string
  metrics?: PageMetric[]
  rankBy?: string
  columns: string[]
  filters: PageFilter[]
  sort?: PageSort
  limit?: number
}

/** 结果里的特殊列：名次、组名、行数、指标（$avg:changePercent 这样）。以 $ 开头，不会跟数据集的字段名撞（字段名照 dataset.ts 是普通名字）。 */
export const RANK_KEY = '$rank'
export const GROUP_KEY = '$group'
export const COUNT_KEY = '$count'
export const metricKey = (metric: PageMetric): string => `$${metric.op}:${metric.field}`

export type PageColumn =
  | { key: string; kind: 'field'; field: string }
  | { key: typeof RANK_KEY; kind: 'rank' }
  | { key: typeof GROUP_KEY; kind: 'group'; field: string }
  | { key: typeof COUNT_KEY; kind: 'count' }
  | { key: string; kind: 'metric'; field: string; op: PageAggregate }

/** 变换的结果：列、行（单位是 % 的数已换成小数，同 query 的口径）、截之前一共几行（维度榜是几组）。 */
export type PageTable = { columns: PageColumn[]; rows: DatasetRow[]; total: number }

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const missing = (value: DatasetCell | undefined): boolean =>
  value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value)) || value === ''

/** 码点次序比较文字（见文件头）。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** 一条筛选：缺值只认 missing；present 是有值；大小比较只比数；等于不等于数比数、别的转成文字比。 */
export function matchFilter(row: DatasetRow, filter: PageFilter): boolean {
  const value = row[filter.field]
  if (filter.op === 'missing') return missing(value)
  if (missing(value)) return false
  if (filter.op === 'present') return true
  const given = filter.value
  if (filter.op === 'contains')
    return typeof given === 'string' && String(value).toLowerCase().includes(given.toLowerCase())
  if (filter.op === 'eq' || filter.op === 'ne') {
    const same = isNumber(value) && isNumber(given) ? value === given : String(value) === String(given)
    return filter.op === 'eq' ? same : !same
  }
  if (!isNumber(value) || !isNumber(given)) return false
  if (filter.op === 'gt') return value > given
  if (filter.op === 'gte') return value >= given
  if (filter.op === 'lt') return value < given
  return value <= given
}

/** 按一列排：数比数、文字按码点；缺值总在最后（不管升降）；相等的保持原来的次序（Array.prototype.sort 是稳定的）。 */
function sortRows(rows: DatasetRow[], key: string, descending: boolean): DatasetRow[] {
  return [...rows].sort((a, b) => {
    const x = a[key]
    const y = b[key]
    const xm = missing(x)
    const ym = missing(y)
    if (xm || ym) return xm === ym ? 0 : xm ? 1 : -1
    const order = isNumber(x) && isNumber(y) ? x - y : compareText(String(x), String(y))
    return descending ? -order : order
  })
}

/** 单位是 % 的字段（3.66 表示 3.66%）：输出时换成小数，表格按百分比写；别的原样。 */
const percentFields = (fields: readonly DatasetField[]): ReadonlySet<string> =>
  new Set(fields.filter((field) => field.type === 'number' && field.unit === '%').map((field) => field.name))
const toRatio = (value: DatasetCell | undefined): DatasetCell => (isNumber(value) ? value / 100 : (value ?? null))

function aggregate(values: readonly number[], op: PageAggregate): number | null {
  if (values.length === 0) return null
  if (op === 'max') return Math.max(...values)
  if (op === 'min') return Math.min(...values)
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

const cut = (rows: DatasetRow[], limit: number | undefined): DatasetRow[] =>
  limit !== undefined && Number.isInteger(limit) && limit > 0 ? rows.slice(0, limit) : rows

/**
 * 定义 + 数据集的字段与行 → 表格。不校验定义（先过 user-page.ts 的 checkPage）：写错的字段名在这里就是一列缺值，不抛错。
 * carry：没勾成列也留在行里的字段（联动要的品种代码、名称）；汇总表没有单只的行，不带。
 */
export function pageTable(
  definition: PageDefinition,
  fields: readonly DatasetField[],
  input: readonly DatasetRow[],
  carry: readonly string[] = [],
): PageTable {
  const percent = percentFields(fields)
  const kept = input.filter((row) => definition.filters.every((filter) => matchFilter(row, filter)))

  if (definition.template === 'dimension') {
    const dimension = definition.dimension ?? ''
    const metrics = definition.metrics ?? []
    const groups = new Map<string, { value: DatasetCell; rows: DatasetRow[] }>()
    // 缺值的那一组键用一个字段值写不出来的串，跟「—」这样的真实文字分开。
    const NONE = '\u0000none'
    for (const row of kept) {
      const value = row[dimension]
      const key = missing(value) ? NONE : String(value)
      const group = groups.get(key) ?? { value: missing(value) ? null : (value ?? null), rows: [] }
      group.rows.push(row)
      groups.set(key, group)
    }
    const built: DatasetRow[] = Array.from(groups.values(), (group) => {
      const out: DatasetRow = { [GROUP_KEY]: group.value, [COUNT_KEY]: group.rows.length }
      for (const metric of metrics) {
        const values = group.rows.map((row) => row[metric.field]).filter(isNumber)
        const value = aggregate(values, metric.op)
        out[metricKey(metric)] = percent.has(metric.field) ? toRatio(value) : value
      }
      return out
    })
    // 组名先按码点排好（缺值组最后），再按选的列排：排序稳定，同数的组次序在哪台机器上都一样。
    const named = sortRows(built, GROUP_KEY, false)
    const sort = definition.sort ?? { field: COUNT_KEY, descending: true }
    const rows = sortRows(named, sort.field, sort.descending)
    return {
      columns: [
        { key: GROUP_KEY, kind: 'group', field: dimension },
        { key: COUNT_KEY, kind: 'count' },
        ...metrics.map((metric): PageColumn => ({ key: metricKey(metric), kind: 'metric', ...metric })),
      ],
      rows: cut(rows, definition.limit),
      total: rows.length,
    }
  }

  const shown =
    definition.template === 'ranking' && definition.rankBy && !definition.columns.includes(definition.rankBy)
      ? [...definition.columns, definition.rankBy]
      : definition.columns
  const project = (row: DatasetRow): DatasetRow =>
    Object.fromEntries(
      [...new Set([...shown, ...carry])].map(
        (field) => [field, percent.has(field) ? toRatio(row[field]) : (row[field] ?? null)] as const,
      ),
    )
  const fieldColumns = shown.map((field): PageColumn => ({ key: field, kind: 'field', field }))

  if (definition.template === 'ranking') {
    const rankBy = definition.rankBy ?? ''
    const descending = definition.sort?.descending ?? true
    const sorted = sortRows(kept, rankBy, descending)
    // 名次照竞赛排名（1、2、2、4）：同数同名次；缺值没有名次。
    let rank = 0
    let previous: number | null = null
    const rows = sorted.map((row, index) => {
      const value = row[rankBy]
      let place: number | null = null
      if (isNumber(value)) {
        if (previous === null || value !== previous) rank = index + 1
        previous = value
        place = rank
      }
      return { [RANK_KEY]: place, ...project(row) }
    })
    return {
      columns: [{ key: RANK_KEY, kind: 'rank' }, ...fieldColumns],
      rows: cut(rows, definition.limit),
      total: rows.length,
    }
  }

  const ordered = definition.sort ? sortRows(kept, definition.sort.field, definition.sort.descending) : kept
  const rows = ordered.map(project)
  return { columns: fieldColumns, rows: cut(rows, definition.limit), total: rows.length }
}
