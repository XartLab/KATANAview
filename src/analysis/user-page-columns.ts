// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import { fieldName } from '../connections/sources/dataset-names'
import type { TableColumn } from './table-rows'
import type { PageAggregate, PageColumn, PageFilter } from './user-page-rows'

// 自建分析页（#2783）的列：pageTable 交出的列（只有字段名与种类，不带文字）→ 表格的列声明（table-rows.ts 的 TableColumn）。
// 写法跟分析组件自动出列（autoColumns）同一个口径：单位是 % 的按百分比写，名字里带 change 的带正负号、按涨跌上色（颜色由设置里的涨跌配色定，
// 表格读语义色调，不写死颜色）；别的数按大小写，A 股的表金额写成万 / 亿（DataTable 的 cn）；缺值写「—」。

/**
 * 服务报的列名是英文（市场包的 label）：分析组件已有译名的走 fieldName，这几列是快照类表格都有、那份名单里还没有的，在这里补上；
 * 都没有就用服务报的列名。
 */
const MORE_FIELD_NAMES: Readonly<Record<string, MessageDescriptor>> = {
  symbol: msg`代码`,
  name: msg`名称`,
  board: msg`板块`,
  last: msg`最新价`,
  volume: msg`成交量`,
  volumeRatio: msg`量比`,
}

/** 字段的显示名。 */
export function pageFieldName(i18n: I18n, field: DatasetField | undefined, name: string): string {
  const more = MORE_FIELD_NAMES[name]
  if (more) return i18n._(more)
  return fieldName(i18n, name, field?.label ?? name)
}

/** A 股快照的板块值是编号（main、chinext…）：写成板块名，跟板块筛选的叫法一样（panels/kit/cn-columns.ts 的 BOARD_NAME）。 */
const BOARD_VALUES: Readonly<Record<string, MessageDescriptor>> = {
  main: msg`主板`,
  chinext: msg`创业板`,
  star: msg`科创板`,
  bse: msg`北交所`,
  etf: msg`ETF`,
}
const valueMap = (i18n: I18n, field: DatasetField | undefined, name: string): Record<string, string> | undefined => {
  // 布尔字段写「是 / 否」，不写 true / false。
  if (field?.type === 'boolean')
    return {
      true: i18n._(msg({ message: '是', context: '布尔值' })),
      false: i18n._(msg({ message: '否', context: '布尔值' })),
    }
  return name === 'board'
    ? Object.fromEntries(Object.entries(BOARD_VALUES).map(([key, text]) => [key, i18n._(text)]))
    : undefined
}

const AGGREGATE_NAMES: Readonly<Record<PageAggregate, MessageDescriptor>> = {
  avg: msg({ message: '平均', context: '聚合' }),
  max: msg({ message: '最大', context: '聚合' }),
  min: msg({ message: '最小', context: '聚合' }),
}
export const aggregateName = (i18n: I18n, op: PageAggregate): string => i18n._(AGGREGATE_NAMES[op])

const FILTER_NAMES: Readonly<Record<PageFilter['op'], MessageDescriptor>> = {
  eq: msg({ message: '等于', context: '筛选' }),
  ne: msg({ message: '不等于', context: '筛选' }),
  gt: msg({ message: '大于', context: '筛选' }),
  gte: msg({ message: '不小于', context: '筛选' }),
  lt: msg({ message: '小于', context: '筛选' }),
  lte: msg({ message: '不大于', context: '筛选' }),
  contains: msg({ message: '包含', context: '筛选' }),
  present: msg({ message: '有值', context: '筛选' }),
  missing: msg({ message: '缺值（停牌等）', context: '筛选' }),
}
export const filterName = (i18n: I18n, op: PageFilter['op']): string => i18n._(FILTER_NAMES[op])

/** 单位的显示名：数据集里写的是编号（CNY、shares），界面上写成字；没列的原样。 */
const UNIT_NAMES: Readonly<Record<string, MessageDescriptor>> = {
  CNY: msg({ message: '元', context: '单位' }),
  USD: msg({ message: '美元', context: '单位' }),
  shares: msg({ message: '股', context: '单位' }),
  lots: msg({ message: '手', context: '单位' }),
  ratio: msg({ message: '比例', context: '单位' }),
}
export const unitName = (i18n: I18n, unit: string): string => {
  const known = UNIT_NAMES[unit]
  return known ? i18n._(known) : unit
}

/** 列名后面带上单位：货币（金额写成万 / 亿或照价格写，单位一看便知）与百分比不带。 */
function withUnit(i18n: I18n, name: string, field: DatasetField | undefined): string {
  const unit = field?.unit
  if (!unit || ['CNY', 'USD', '%', 'ratio'].includes(unit)) return name
  const shown = unitName(i18n, unit)
  return i18n._(msg`${name}（${shown}）`)
}

/** 一个数值字段按什么写：百分比（% 已换成小数）、涨跌类带正负号上色，别的按大小。 */
function numberFormat(field: DatasetField, aggregated = false): Pick<TableColumn, 'format' | 'signed' | 'digits'> {
  if (field.unit === '%' || field.unit === 'ratio' || field.role === 'percent')
    return { format: 'percent', signed: /change/i.test(field.name) }
  // 货币与算出来的平均：一列统一两位小数（价格照大小给位数会出现 7.1 与 12.86 同列）；一百万以上仍写万 / 亿（auto 的紧凑写法不看位数）。
  const digits = aggregated || field.unit === 'CNY' || field.unit === 'USD' ? { digits: 2 } : {}
  return { format: 'auto', ...digits, ...(/change/i.test(field.name) ? { signed: true } : {}) }
}

function fieldFormat(field: DatasetField | undefined): Pick<TableColumn, 'format' | 'signed' | 'digits'> {
  if (!field || field.type === 'text' || field.type === 'boolean') return { format: 'text' }
  if (field.type === 'time') return { format: 'time' }
  return numberFormat(field)
}

/** pageTable 的列 → 表格的列声明。 */
export function pageColumns(
  i18n: I18n,
  columns: readonly PageColumn[],
  fields: readonly DatasetField[],
): TableColumn[] {
  const byName = new Map(fields.map((field) => [field.name, field]))
  return columns.map((column): TableColumn => {
    if (column.kind === 'rank')
      return { key: column.key, label: i18n._(msg`名次`), format: 'number', digits: 0, pin: true }
    if (column.kind === 'count') return { key: column.key, label: i18n._(msg`行数`), format: 'number', digits: 0 }
    const field = byName.get(column.field)
    const name = pageFieldName(i18n, field, column.field)
    if (column.kind === 'group') {
      const map = valueMap(i18n, field, column.field)
      return { key: column.key, label: name, format: 'text', ...(map ? { map } : {}) }
    }
    if (column.kind === 'metric')
      return {
        key: column.key,
        // 对象式 msg 的 values 编译时会丢，值补在描述符上（同 tools.ts 的 copyName）。
        label: withUnit(
          i18n,
          i18n._({
            ...msg({ message: '{op}{name}', context: '聚合列名' }),
            values: { op: aggregateName(i18n, column.op), name },
          }),
          field,
        ),
        ...(field ? numberFormat(field, column.op === 'avg') : { format: 'auto' }),
      }
    const map = valueMap(i18n, field, column.field)
    return {
      key: column.key,
      label: withUnit(i18n, name, field),
      ...fieldFormat(field),
      ...(map ? { map } : {}),
    }
  })
}

/** 一个数最多几位小数（看它的十进制写法，最多 4 位）。 */
const fractionDigits = (value: number): number => {
  const text = String(Math.abs(value))
  if (text.includes('e')) return 4
  const dot = text.indexOf('.')
  return dot < 0 ? 0 : Math.min(4, text.length - dot - 1)
}

/**
 * 没定小数位的数列（无单位的读数，如 RPS、量比）按这一列实际的数统一位数：95 与 99.5 同列时都写一位（95.0、99.5），小数点对齐；
 * 一百万以上的走万 / 亿或紧凑写法，不受影响。纯函数。
 */
export function fitDigits(
  columns: readonly TableColumn[],
  rows: readonly Readonly<Record<string, unknown>>[],
): TableColumn[] {
  return columns.map((column) => {
    if (column.format !== 'auto' || column.digits !== undefined) return column
    let digits = 0
    for (const row of rows) {
      const value = row[column.key]
      if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e6)
        digits = Math.max(digits, fractionDigits(value))
    }
    return { ...column, digits }
  })
}
