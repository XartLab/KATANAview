// SPDX-License-Identifier: AGPL-3.0-only
import { datasetTimeZone } from '@katanaview/market/wire/cn/datasets'
import { type DatasetField } from '@katanaview/market/wire/dataset'
import { msg } from '@lingui/core/macro'
import type { Problem } from '../i18n/problem'
import { isUnavailable, staleOf, type Stale, type ValueFormat } from './format'

// 分析组件里表格的行：从函数给的一列对象里挑、排、截；没写列时按数据集的字段说明出列（#442）。纯函数。

export type TableRow = Record<string, unknown>
/**
 * 单元格怎么画（#443）：读数（默认）、徽标（颜色按值查 tones）、进度条（0 到 max）、居中条（以 0 为中线的正负条）。
 * A 股的三种（#2194，KatanaUI 的 A 股件包）：streak 连板（数或「3天2板」文字）、limitStatus 涨停状态（sealed、resealed、broken、limitDown…）、board 板块标（值是代码，画 20cm、30cm、北交所、ST）。
 */
export const CELL_ITEMS = [
  'readout',
  'badge',
  'bar',
  'centerBar',
  'streak',
  'limitStatus',
  'board',
  'seats',
  'seatName',
  'stocks',
  'spark',
  'symbol',
  'dayStrip',
] as const
/**
 * 只给内置工具用的格子（#3004「最强题材」的池子明细，目录的 Table 不收，所以不进 Agent 的说明）：
 * window 几天几板（值是「天数/板数」文字，如 3/2），themes 一排题材药丸（值是「A+B」的涨停原因，第一个是主题材）。
 */
export const POOL_CELL_ITEMS = ['window', 'themes'] as const
/**
 * signals：盘中异动的一排信号徽标（#2689，值是逗号连起来的信号编号，按优先级）。只给内置工具用，目录的 schema 不收（不进 CELL_ITEMS，
 * 给 Agent 的说明有字数上限）。
 */
export type CellItem = (typeof CELL_ITEMS)[number] | (typeof POOL_CELL_ITEMS)[number] | 'signals'
export const BADGE_TONES = ['neutral', 'up', 'down', 'warn'] as const
export type BadgeTone = (typeof BADGE_TONES)[number]

export type TableColumn = {
  key: string
  label: string
  format?: ValueFormat | 'text'
  digits?: number
  signed?: boolean
  item?: CellItem
  /** 徽标：值 → 颜色；没列的值是 neutral。 */
  tones?: Readonly<Record<string, BadgeTone>>
  /** 进度条的满格；不给是 1。 */
  max?: number
  /** 文字列的取值 → 显示的字（如 high → 高）；对不上的原样写。 */
  map?: Readonly<Record<string, string>>
  /** 数后面接这一行的哪个字段当单位（如 unit：4.3 接 % 写成 4.3%、194 接 K 写成 194K）。 */
  unitKey?: string
  /** 这一格跟这一行的哪个字段比：大于它按涨色、小于它按跌色，相等或缺一个不上色（如公布值比预期）。 */
  toneVs?: string
  /** 点这一格把它的值写进联动组的哪个通道（#444）：题材列写板块。只用在文字与徽标列上。 */
  channel?: CellChannel
  /** board 列：用这一行的哪个字段认 ST（名称以 ST 开头）；不给只按代码认板块。seats 列：弹层头上的票名字段（默认 name）；stocks 列：席位名字段（默认 seat）。 */
  nameKey?: string
  /** symbol 列：代码在这一行的哪个字段（默认 symbol）；这一列自己的值是名称。 */
  codeKey?: string
  /** 窄格收列时排在其余列前面（名称与主数之后）：这张表不能没有的列。 */
  pin?: boolean
  /** 有行但整列都缺数时隐藏。 */
  hideEmpty?: boolean
  /** 这一列顶替第一个数值列当主列（窄格里跟名称一起留到最后）。只给内置工具用，目录的 schema 不收。 */
  lead?: boolean
  /** 品种列不画圆标，只写名称（窄格里省 24px）。只给内置工具用。 */
  mark?: false
  /** 文字列最宽多少像素（超出省略号，全名在悬停提示里）；不给是表格统一的文字列上限。只给内置工具用，目录的 schema 不收。 */
  maxWidth?: number
  /**
   * window 列（几天几板）：这一行的哪个字段是连板数。几天几板就是这个连板（天数等于板数、板数等于它）时格子留空，
   * 只在真的断过板（「N天M板」）或连板列没有数（昨天涨停今天没接上的）时画；复制、导出与排序照旧用几天几板。只给内置工具用。
   */
  sameAs?: string
  /**
   * 规则上色（#2194，学 OpenBB Workspace 的 columnsDefs colorRules：#2194 的补充评论引它的 widgets.json 文档，2026-11-21 读，只学契约，没抄代码）：按这一格的数，第一条满足的生效，
   * 字用语义色调（涨、跌、弱），fill 为真时整格铺底色。不收色值。只用在数列上。
   */
  rules?: readonly ColumnRule[]
}
export const RULE_TONES = ['up', 'down', 'muted'] as const
export type RuleTone = (typeof RULE_TONES)[number]
/** 一条规则：条件（gt、gte、lt、lte 可组合，都满足才算）与色调；fill 铺底色（只有涨、跌有底色）。 */
export type ColumnRule = { gt?: number; gte?: number; lt?: number; lte?: number; tone: RuleTone; fill?: boolean }

/** 这个数落在哪条规则：第一条满足的；不是有限数、没有满足的是 undefined。纯函数。 */
export function ruleFor(rules: readonly ColumnRule[] | undefined, value: unknown): ColumnRule | undefined {
  if (!rules || typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return rules.find(
    (rule) =>
      (rule.gt === undefined || value > rule.gt) &&
      (rule.gte === undefined || value >= rule.gte) &&
      (rule.lt === undefined || value < rule.lt) &&
      (rule.lte === undefined || value <= rule.lte),
  )
}
/** 一格能写的联动通道：板块与交易日；品种一般走行的 link，营业部 Top5 那一格的票名小块（#2663）写品种。 */
export const CELL_CHANNELS = ['sector', 'tradeDate', 'symbol'] as const
export type CellChannel = (typeof CELL_CHANNELS)[number]
/** 点了一格：通道与那一格的值。 */
export type CellPick = {
  onPick: (channel: CellChannel, value: string) => void
  label: (channel: CellChannel, value: string) => string
}
/** 信号徽标能点时（只看这一类）：正选中的那类，和点一枚做什么。 */
export type TagPick = { pressed: string | null; press: (id: string) => void }
export type TableOrder = { sortBy?: string; descending?: boolean; absolute?: boolean; limit?: number }

const isRow = (value: unknown): value is TableRow =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * sortBy 按哪一列排（数字比数字，别的比文字；没有值的排最后，不管升降）；absolute 按绝对值排（「最极端的几个」）；
 * limit 只留前几行。不是对象的行扔掉。
 */
export function tableRows(rows: unknown, { sortBy, descending, absolute, limit }: TableOrder = {}): TableRow[] {
  const list = Array.isArray(rows) ? rows.filter(isRow) : []
  if (sortBy) {
    const key = (row: TableRow): number | string | null => {
      const value = row[sortBy]
      if (typeof value === 'number' && Number.isFinite(value)) return absolute ? Math.abs(value) : value
      return typeof value === 'string' ? value : null
    }
    list.sort((a, b) => {
      const x = key(a)
      const y = key(b)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
      return descending ? -order : order
    })
  }
  return limit !== undefined && limit >= 0 ? list.slice(0, Math.floor(limit)) : list
}

/** 表格要画的：行、字段说明（取表的函数给的，没有是 null）、取不到的原因（取到了是 null）。 */
export type TableData = {
  rows: TableRow[]
  fields: readonly DatasetField[] | null
  reason: string | Problem | null
  /** 表是停住的（最后一次的结果）：停在什么时候和为什么（决策记录 0037）。 */
  stale: Stale | null
  /** 这张表的钟点属于哪个交易所时区（A 股的数据集是 Asia/Shanghai）；没有的跟全局显示时区。画时刻的组件经 time/zone.ts 的 datasetZone 解析。 */
  exchangeZone: string | null
  /** 这张表是 A 股的数据集（cn.*）：金额与紧凑写法写成万 / 亿（#2194）；别的市场、算出来的表（transform 的输出没有数据集名）是 false。 */
  cn: boolean
}

/** 数据集编号是 A 股的（cn.*）。 */
export const isCnDataset = (dataset: unknown): boolean => typeof dataset === 'string' && dataset.startsWith('cn.')

const fieldsOf = (value: unknown): readonly DatasetField[] | null =>
  Array.isArray(value) ? (value as DatasetField[]) : null

/** query 结果里写的这张表缺什么（source.incomplete）；没缺、或不是 query 结果的是 null。 */
export function missingOf(value: unknown): string | null {
  const why = (value as { source?: { incomplete?: unknown } } | null | undefined)?.source?.incomplete
  return typeof why === 'string' && why !== '' ? why : null
}

/**
 * rows 绑的值：一列对象（stats 这类），query 的结果（带 fields 与 rows），或者取不到（带原因，取表的还带字段说明）。
 */
export function tableData(value: unknown, order: TableOrder = {}): TableData {
  if (isUnavailable(value))
    return {
      rows: [],
      fields: value.fields ?? null,
      reason: value.unavailable,
      stale: null,
      exchangeZone: null,
      cn: false,
    }
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && 'rows' in value)
    return {
      rows: tableRows(value.rows, order),
      fields: 'fields' in value ? fieldsOf(value.fields) : null,
      reason: null,
      stale: staleOf(value),
      exchangeZone: 'dataset' in value && typeof value.dataset === 'string' ? datasetTimeZone(value.dataset) : null,
      cn: 'dataset' in value && isCnDataset(value.dataset),
    }
  return { rows: tableRows(value, order), fields: null, reason: null, stale: null, exchangeZone: null, cn: false }
}

/** 没有行时写在那里的话：有原因写原因；rows 绑的函数还没回来写「正在读取」；空着就是取到了、没有行（ReasonText 写「没有数据」）。 */
export const lackOf = (rows: unknown, data: TableData): string | Problem | null =>
  data.reason ?? (rows === undefined ? msg`正在读取` : null)

/**
 * 没写列时按字段说明出列：文本原样写；时间按显示时区；比例（单位 ratio，query 已把「%」换成小数）按百分比，
 * 名字里带 change 的带正负号、按涨跌上色，别的（换手、振幅）不带；其余数值按大小写，表头带单位。
 */
export function autoColumns(fields: readonly DatasetField[]): TableColumn[] {
  return fields.map((field): TableColumn => {
    if (field.type === 'time') return { key: field.name, label: field.label, format: 'time' }
    if (field.type !== 'number') return { key: field.name, label: field.label, format: 'text' }
    if (field.unit === 'ratio' || field.role === 'percent')
      return { key: field.name, label: field.label, format: 'percent', signed: /change/i.test(field.name) }
    return { key: field.name, label: field.unit ? `${field.label} (${field.unit})` : field.label, format: 'auto' }
  })
}

/** 只留 field 的值在 values 里的行（筛选药丸选中的）；values 是空的或没给不筛。 */
export function filterRows(rows: readonly TableRow[], field: string | undefined, values: unknown): TableRow[] {
  if (!field || !Array.isArray(values) || values.length === 0) return [...rows]
  return rows.filter((row) => values.includes(row[field]))
}

/** 居中条的刻度：这一列绝对值最大的数（全是 0 或没有数时是 1）。 */
export function columnScale(rows: readonly TableRow[], key: string): number {
  let max = 0
  for (const row of rows) {
    const value = row[key]
    if (typeof value === 'number' && Number.isFinite(value)) max = Math.max(max, Math.abs(value))
  }
  return max || 1
}

/** 东方财富涨停池的行业最多给四个汉字（汽车零部件写成「汽车零部」）。2026-12-26 核对：124 个申万二级截到四个字没有重名的。 */
const INDUSTRY_CUT = 4

/** 只留 field 等于 value 的行；按行业筛时，上游截到四个字的也算同一个。没给字段或值就不筛。 */
export function matchRows(rows: readonly TableRow[], field: string | undefined, value: string): TableRow[] {
  if (!field || !value) return [...rows]
  const cut = field === 'industry' ? value.slice(0, INDUSTRY_CUT) : value
  return rows.filter((row) => row[field] === value || row[field] === cut)
}
