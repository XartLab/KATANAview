// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { formatValue, type ValueFormat } from '../../analysis/format'
import { decodeScreenState, NUMBER_OPS, type ScreenCondition, type ScreenOp, type ScreenState } from '../kit/screens'

// 筛选器（#705）的纯逻辑：字段、条件、列组合、导出的行。数据是标准数据集 crypto.tickers（决策记录 0030；字段与单位见
// @katanaview/market/wire 的 crypto.ts），涨跌幅、资金费率是百分数（3.66 表示 3.66%），阈值也按百分数填，跟用户看到的一样。
// 筛选条照 TradingView 筛选器的 Filter panel（加条件、手动阈值、重置），列组合照它的 Column sets（2026-10-26 读帮助页
// 「TradingView Screeners walkthrough」）。

export const SCREENER_DATASET = 'crypto.tickers'

export type ScreenerField = {
  id: string
  kind: 'text' | 'number'
  format: ValueFormat | 'text'
  /** 百分数的位数（资金费率要四位）。 */
  digits?: number
  width: number
}

export const SCREENER_FIELDS: readonly ScreenerField[] = [
  { id: 'symbol', kind: 'text', format: 'text', width: 150 },
  { id: 'base', kind: 'text', format: 'text', width: 80 },
  { id: 'product', kind: 'text', format: 'text', width: 70 },
  { id: 'last', kind: 'number', format: 'price', width: 110 },
  { id: 'changePercent', kind: 'number', format: 'percent', width: 90 },
  { id: 'high', kind: 'number', format: 'price', width: 110 },
  { id: 'low', kind: 'number', format: 'price', width: 110 },
  { id: 'quoteVolume', kind: 'number', format: 'compact', width: 100 },
  { id: 'fundingRate', kind: 'number', format: 'percent', digits: 4, width: 90 },
]
const BY_ID = new Map(SCREENER_FIELDS.map((field) => [field.id, field]))
export const screenerField = (id: string): ScreenerField | undefined => BY_ID.get(id)

/** 字段给人看的名字（翻译在调用时取）。 */
export function fieldLabel(id: string): string {
  switch (id) {
    case 'symbol':
      return t`品种`
    case 'base':
      return t`币种`
    case 'product':
      return t`类型`
    case 'last':
      return t`最新价`
    case 'changePercent':
      return t`24h 涨跌`
    case 'high':
      return t`24h 最高`
    case 'low':
      return t`24h 最低`
    case 'quoteVolume':
      return t`24h 成交额`
    case 'fundingRate':
      return t`资金费率`
    default:
      return id
  }
}

export const opLabel = (op: ScreenOp): string => ({ gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', neq: '≠' })[op]

/** 「类型」列的值写成人话：spot 现货、perp 永续；别的原样。 */
export function categoryText(field: string, value: string): string {
  if (field !== 'product') return value
  return value === 'spot' ? t`现货` : value === 'perp' ? t`永续` : value
}

/** 一格的显示：数按字段的写法（百分数换成小数交给 formatValue），文字原样；没有值写「—」。 */
export function cellText(field: string, value: DatasetRow[string] | undefined): { text: string; tone?: 'up' | 'down' } {
  const spec = BY_ID.get(field)
  if (!spec || spec.format === 'text') return { text: typeof value === 'string' ? categoryText(field, value) : '—' }
  if (typeof value !== 'number') return { text: '—' }
  const formatted = formatValue(spec.format === 'percent' ? value / 100 : value, spec.format, { digits: spec.digits })
  return { text: formatted.text, tone: formatted.tone }
}

/** 条件写成一枚标签上的字：「24h 涨跌 > 5%」。 */
export function conditionText(condition: ScreenCondition): string {
  const spec = BY_ID.get(condition.field)
  const value =
    typeof condition.value === 'number'
      ? `${condition.value}${spec?.format === 'percent' ? '%' : ''}`
      : categoryText(condition.field, condition.value)
  return `${fieldLabel(condition.field)} ${opLabel(condition.op)} ${value}`
}

/** 一行满不满足一个条件：数字列的格是空的（比如现货的资金费率）不满足任何数字条件；文字比较不分大小写。 */
export function matches(row: DatasetRow, condition: ScreenCondition): boolean {
  const cell = row[condition.field]
  if (NUMBER_OPS.includes(condition.op)) {
    if (typeof cell !== 'number' || typeof condition.value !== 'number') return false
    const threshold = condition.value
    if (condition.op === 'gt') return cell > threshold
    if (condition.op === 'gte') return cell >= threshold
    if (condition.op === 'lt') return cell < threshold
    return cell <= threshold
  }
  const same = String(cell ?? '').toLowerCase() === String(condition.value).toLowerCase()
  return condition.op === 'eq' ? same : !same
}

/** 所有条件都满足的行（条件之间是「且」，照 TradingView 的筛选条）；保持数据源给的次序，排序交给表格。 */
export const filterRows = (rows: readonly DatasetRow[], conditions: readonly ScreenCondition[]): DatasetRow[] =>
  rows.filter((row) => conditions.every((condition) => matches(row, condition)))

/**
 * 按「字段:asc|desc」排（数据表的排序设置，data-table-model 的写法）：数字按大小、文字按字（数字部分按数比）；
 * 空的格不管正序倒序都排在最后（照 TradingView：没有资金费率的现货不会排到费率最低的前面）。认不出的排序原样返回。
 * 表格、导出的 CSV 用的都是这个次序。
 */
export function sortRows(rows: readonly DatasetRow[], sort: string): DatasetRow[] {
  const [field, direction] = sort.split(':')
  const spec = BY_ID.get(field)
  if (!spec || (direction !== 'asc' && direction !== 'desc')) return [...rows]
  const sign = direction === 'desc' ? -1 : 1
  const present = (cell: DatasetRow[string] | undefined) =>
    spec.kind === 'number' ? typeof cell === 'number' && Number.isFinite(cell) : typeof cell === 'string'
  return rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) => {
      const left = a.row[field]
      const right = b.row[field]
      if (!present(left) || !present(right)) return present(left) ? -1 : present(right) ? 1 : a.at - b.at
      const order =
        spec.kind === 'number'
          ? (left as number) - (right as number)
          : String(left).localeCompare(String(right), 'en', { numeric: true })
      return order === 0 ? a.at - b.at : sign * order
    })
    .map((item) => item.row)
}

/** 导出 CSV 的表头：列名带单位（百分数写 %，价格与成交额写 USDT），不翻成别的写法。 */
export function csvHeader(field: string): string {
  const spec = BY_ID.get(field)
  const unit = spec?.format === 'percent' ? '%' : spec?.kind === 'number' ? 'USDT' : ''
  return unit ? `${fieldLabel(field)} (${unit})` : fieldLabel(field)
}

/** 导出 CSV 的一格：数原样（不加千分位、不缩写，方便表格软件再算），文字原样，空的留空。 */
export function csvCell(field: string, row: DatasetRow): string {
  const cell = row[field]
  return cell === null || cell === undefined ? '' : String(cell)
}

/** 预设的列组合（照 TradingView 的 Column sets：概览、表现……）：选了就换成这几列、这个顺序。 */
export const COLUMN_SETS: readonly { id: string; columns: readonly string[] }[] = [
  { id: 'overview', columns: ['symbol', 'product', 'last', 'changePercent', 'quoteVolume', 'fundingRate'] },
  { id: 'performance', columns: ['symbol', 'last', 'changePercent', 'high', 'low', 'quoteVolume'] },
  { id: 'all', columns: SCREENER_FIELDS.map((field) => field.id) },
]
export const DEFAULT_COLUMNS = COLUMN_SETS[0].columns

export function columnSetLabel(id: string): string {
  return id === 'overview' ? t`概览` : id === 'performance' ? t`表现` : t`全部列`
}

/** 预设的方案（照 TradingView 的 Popular screens，只放数据集里有的字段）：条件 + 列 + 排序。 */
export function presetScreens(): { name: string; state: ScreenState }[] {
  return [
    {
      name: t`今日涨幅榜`,
      state: { conditions: [{ field: 'changePercent', op: 'gt', value: 5 }], columns: [], sort: 'changePercent:desc' },
    },
    {
      name: t`今日跌幅榜`,
      state: { conditions: [{ field: 'changePercent', op: 'lt', value: -5 }], columns: [], sort: 'changePercent:asc' },
    },
    {
      name: t`成交额最大`,
      state: { conditions: [], columns: [], sort: 'quoteVolume:desc' },
    },
    {
      name: t`资金费率为负的永续`,
      state: { conditions: [{ field: 'fundingRate', op: 'lt', value: 0 }], columns: [], sort: 'fundingRate:asc' },
    },
  ]
}

/** 面板设置里存的条件（JSON）读回来：形状不对的丢掉（跟方案同一套校验），坏了当没有条件。 */
export function parseConditions(text: unknown): ScreenCondition[] {
  try {
    return decodeScreenState({ conditions: JSON.parse(typeof text === 'string' && text ? text : '[]') }).conditions
  } catch {
    return []
  }
}
