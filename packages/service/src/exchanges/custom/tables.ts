// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源的自定义扩展表（#3034，TSP X03）：YAML 的 tables 节里一张表 → 能力声明里的一个数据集（ext.<连接>.<表名>），
// 取数走跟 datasets 同一套请求口（query.ts 的 providerWith：rpm 排队、超时、url 守卫），映射之后过一遍 A 股清洗。
// 清洗（cleanTable）是纯函数：代码统一成「代码.场所」、单位换成元 / 股 / 百分数、时间成毫秒；认不出的行不静默丢，
// 每类原因记多少行、前几条原样（清洗统计），丢了的写进表的 source.incomplete。series 表的日期按 A 股交易日历补一句「休市日」说明，不插空行。
// 照 TSP 的扩展数据（shy3130/tick-stock-panel backend/app/services/ext_data_schema.py、ext_data.py，
// packages/tivelo-data/src/tivelo_data/http/config.py、mapper.py，提交 2eb4920c，2026-12-23 读）：response_path、field_map 的映射同它；
// 它的字段只有 dtype、百分比靠猜、代码只有 symbol_map 一种换法，这里每列都有单位与角色、写法照 formats 明说，见 config.ts 的 checkTable。

import { WireError } from '@katanaview/market/wire/protocol'
import {
  describeDataset,
  type DatasetCell,
  type DatasetField,
  type DatasetRow,
  type DatasetSpec,
  type DatasetTable,
} from '@katanaview/market/wire/dataset'
import { cnRefOf } from '@katanaview/market/cn-code'
import { isTradingDay } from '@katanaview/market/rules'
import { SH_SZ_RULES } from '@katanaview/market/rules-cn'
import { z } from 'zod'
import { decodeJson, UpstreamError } from '../http.ts'
import {
  TEMPLATE_PREFIX,
  isCodeField,
  tableDatasetId,
  tableParamNames,
  type CustomSourceConfig,
  type CustomTableConfig,
} from './config.ts'
import { buildRequest, isEmpty, NUMBER_SCALE, readSymbol, readTemplateSymbol, readTime } from './mapping.ts'
import { catalogOf, type CustomQueryOptions } from './query.ts'
import { pick } from './records.ts'

/** 清洗的原因：丢掉的（代码认不出、时间认不出、值认不出、行不是对象）、改写的（代码换了写法、单位换算了）、只记一句的（落在休市日）。 */
export const CLEAN_REASONS = [
  'symbol_unrecognized',
  'time_unparsed',
  'value_unparsed',
  'not_object',
  'symbol_normalized',
  'unit_converted',
  'closed_day',
] as const
export type CleanReason = (typeof CLEAN_REASONS)[number]

const ACTION: Readonly<Record<CleanReason, 'dropped' | 'rewritten' | 'noted'>> = {
  symbol_unrecognized: 'dropped',
  time_unparsed: 'dropped',
  value_unparsed: 'dropped',
  not_object: 'dropped',
  symbol_normalized: 'rewritten',
  unit_converted: 'rewritten',
  closed_day: 'noted',
}

/** 一条原样：哪一列（整行的问题是 null）、上游给的那一格、上游的整行。 */
export type CleanSample = { field: string | null; value: unknown; row: unknown }
export type CleanEntry = {
  reason: CleanReason
  action: 'dropped' | 'rewritten' | 'noted'
  /** 这类原因涉及几行（一行只按它的第一个问题算一次）。 */
  rows: number
  samples: CleanSample[]
}
export type CleanStats = {
  /** 上游给了几行、清洗后剩几行。 */
  input: number
  output: number
  /** 按 CLEAN_REASONS 的顺序，只列出现过的。 */
  entries: CleanEntry[]
  /**
   * series 表、按日的时间列：首尾日期之间的休市日（A 股交易日历，周末加节假日）有几天、其中工作日的节假日是哪几天。
   * 这些天没有行是正常的，不插空行；不是按日的表是 null。
   */
  closedDays: { from: string; to: string; count: number; holidays: string[] } | null
}

/** 每类原因留几条原样：给人看「被洗掉的长什么样」，三条够认出是哪种写法；起步值，待定（#3034）。 */
export const SAMPLES_PER_REASON = 3
/** 节假日最多列几天：一年的 A 股节假日（不含周末）十几天，列 20 天能放下一年的；起步值，待定（#3034）。 */
const HOLIDAYS_SHOWN = 20

/** A 股的场所：休市日历只对它们（和没写场所的、A 股写法的代码）有意义。 */
const CN_VENUES = new Set(['XSHG', 'XSHE', 'BJSE'])

/**
 * 代码列的值 → 「代码.场所」；认不出是 null。6 位、后缀、前缀按 cn-code.ts 的代码段认交易所（北交所 920 / 8 / 4 开头都认），
 * 只收配置声明的那一种写法（写的是 suffix 就不收 sh600519）；ref 与 as_is 同标准数据集（mapping.ts 的 readSymbol）。
 */
export function readTableSymbol(text: string, format: string, venue?: string): string | null {
  const value = text.trim()
  if (format === 'code') return /^\d{6}$/.test(value) ? cnRefOf(value) : null
  if (format === 'suffix') return /^\d{6}\.(SH|SS|SZ|BJ)$/i.test(value) ? cnRefOf(value) : null
  if (format === 'prefix') return /^(sh|sz|bj)\d{6}$/i.test(value) ? cnRefOf(value) : null
  return readSymbol(value, format, venue)
}

/** 换算以后去掉浮点尾巴（0.0366 × 100 = 3.6599999999999997）：留 15 位有效数字，双精度能精确表示的上限。 */
const tidy = (value: number) => Number(value.toPrecision(15))

type Problem = { reason: CleanReason; field: string | null; value: unknown }

/** 一格：值，或者这一行该丢的原因；顺手记这一格有没有被改写。 */
function readTableCell(
  field: CustomTableConfig['fields'][number],
  value: unknown,
  format: string | undefined,
  context: { venue?: string; row: unknown; rewrites: Map<CleanReason, { field: string; value: unknown }> },
): DatasetCell | Problem {
  const fail = (reason: CleanReason): Problem => ({ reason, field: field.name, value })
  if (isCodeField(field)) {
    const templated = format?.startsWith(TEMPLATE_PREFIX)
    const ref = templated
      ? readTemplateSymbol(context.row, format!, context.venue)
      : typeof value === 'string' || typeof value === 'number'
        ? readTableSymbol(String(value), format ?? '', context.venue)
        : null
    // 代码列是这张表的键：空的、认不出的都不能留（留下来就是一行谁也查不到的数）。
    if (!ref) return fail('symbol_unrecognized')
    if (!templated && ref !== String(value).trim() && !context.rewrites.has('symbol_normalized'))
      context.rewrites.set('symbol_normalized', { field: field.name, value })
    return ref
  }
  if (isEmpty(value)) return field.role === 'time' ? fail('time_unparsed') : null
  if (field.type === 'time') {
    const time = readTime(value, format ?? '')
    return time === null || !Number.isFinite(time) ? fail('time_unparsed') : time
  }
  if (field.type === 'number') {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN
    if (!Number.isFinite(parsed)) return fail('value_unparsed')
    const scale = format ? (NUMBER_SCALE[format] ?? 1) : 1
    if (scale !== 1 && !context.rewrites.has('unit_converted'))
      context.rewrites.set('unit_converted', { field: field.name, value })
    return tidy(parsed * scale)
  }
  if (field.type === 'boolean') {
    if (value === true || value === 1 || value === '1' || value === 'true') return true
    if (value === false || value === 0 || value === '0' || value === 'false') return false
    return fail('value_unparsed')
  }
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return fail('value_unparsed')
}

const isProblem = (cell: DatasetCell | Problem): cell is Problem =>
  typeof cell === 'object' && cell !== null && 'reason' in cell

const DAY = 86_400_000
const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10)

/** 按日的 series：首尾之间的休市日。日期是那天 UTC 0 点（#193 的约定，mapping.ts 的 date / compact_date）。 */
function closedDaysOf(rows: readonly DatasetRow[], time: string): CleanStats['closedDays'] {
  const days = rows.flatMap((row) => (typeof row[time] === 'number' ? [row[time] as number] : []))
  if (days.length === 0) return null
  const from = Math.min(...days)
  const to = Math.max(...days)
  let count = 0
  const holidays: string[] = []
  for (let at = from; at <= to; at += DAY) {
    const day = isoDay(at)
    if (isTradingDay(day, SH_SZ_RULES.calendar)) continue
    count += 1
    const weekday = new Date(at).getUTCDay()
    if (weekday !== 0 && weekday !== 6 && holidays.length < HOLIDAYS_SHOWN) holidays.push(day)
  }
  return { from: isoDay(from), to: isoDay(to), count, holidays }
}

/**
 * 上游响应（解出的 JSON）→ 清洗后的标准行与清洗统计。response_path 那里不是数组是 format_changed（整张表对不上配置）；
 * 一行有问题只丢这一行，记进统计。列的顺序照配置的 fields。
 */
export function cleanTable(
  table: CustomTableConfig,
  payload: unknown,
  venue?: string,
): { rows: DatasetRow[]; stats: CleanStats } {
  const list = pick(payload, table.response_path)
  if (!Array.isArray(list))
    throw new UpstreamError(
      `自定义数据源的响应对不上配置：response_path「${table.response_path}」那里不是数组`,
      'format_changed',
    )
  const sources = new Map(Object.entries(table.field_map).map(([upstream, target]) => [target, upstream]))
  const tally = new Map<CleanReason, CleanEntry>()
  const note = (reason: CleanReason, sample: CleanSample) => {
    const entry = tally.get(reason) ?? { reason, action: ACTION[reason], rows: 0, samples: [] }
    entry.rows += 1
    if (entry.samples.length < SAMPLES_PER_REASON) entry.samples.push(sample)
    tally.set(reason, entry)
  }
  const rows: DatasetRow[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      note('not_object', { field: null, value: item, row: item })
      continue
    }
    const rewrites = new Map<CleanReason, { field: string; value: unknown }>()
    const row: DatasetRow = {}
    let problem: Problem | null = null
    for (const field of table.fields) {
      const upstream = sources.get(field.name)
      const cell = readTableCell(
        field,
        upstream === undefined ? undefined : pick(item, upstream),
        table.formats[field.name],
        {
          venue,
          row: item,
          rewrites,
        },
      )
      if (isProblem(cell)) {
        problem = cell
        break
      }
      row[field.name] = cell
    }
    if (problem) {
      note(problem.reason, { field: problem.field, value: problem.value, row: item })
      continue
    }
    for (const [reason, first] of rewrites) note(reason, { ...first, row: item })
    rows.push(row)
  }
  // 休市日的说明：只对按日的 series（时间列写法是 date / compact_date）、A 股场所。
  const time = table.fields.find((field) => field.role === 'time' && field.type === 'time')
  const daily = time && (table.formats[time.name] === 'date' || table.formats[time.name] === 'compact_date')
  const cn = venue === undefined || CN_VENUES.has(venue)
  const closedDays = table.shape === 'series' && daily && cn ? closedDaysOf(rows, time.name) : null
  if (closedDays && time)
    for (const row of rows) {
      const at = row[time.name]
      if (typeof at === 'number' && !isTradingDay(isoDay(at), SH_SZ_RULES.calendar))
        note('closed_day', { field: time.name, value: isoDay(at), row })
    }
  const entries = CLEAN_REASONS.flatMap((reason) => tally.get(reason) ?? [])
  return { rows, stats: { input: list.length, output: rows.length, entries, closedDays } }
}

/** 丢了行时表的 source.incomplete：每类原因几行（决策记录 0034：服务里的中文只放在 Error 的参数里，同 ashare/pools.ts 的 outsideNote）。 */
export function incompleteOf(stats: CleanStats): string | null {
  const parts = stats.entries.flatMap((entry) => {
    if (entry.action !== 'dropped') return []
    const n = entry.rows
    switch (entry.reason) {
      case 'symbol_unrecognized':
        return [new Error(`${n} 行代码认不出`).message]
      case 'time_unparsed':
        return [new Error(`${n} 行时间认不出`).message]
      case 'value_unparsed':
        return [new Error(`${n} 行有值认不出`).message]
      default:
        return [new Error(`${n} 行不是对象`).message]
    }
  })
  return parts.length > 0 ? new Error(`清洗时丢了 ${parts.join('，')}`).message : null
}

const DAY_TEXT = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** 扩展表的参数（都可不写）：交易日、品种（代码.场所）、起止日。市场级的表没有品种。 */
export function tableParams(table: Pick<CustomTableConfig, 'market_level'>) {
  const all = {
    date: DAY_TEXT.optional(),
    symbol: z.string().min(1).max(64).optional(),
    startDate: DAY_TEXT.optional(),
    endDate: DAY_TEXT.optional(),
  }
  const names = tableParamNames(table) as (keyof typeof all)[]
  return z.object(Object.fromEntries(names.map((name) => [name, all[name]]))).strict()
}

/** 表的字段 → 线上的字段说明（没写单位的不带 unit 键）。 */
const fieldsOf = (table: CustomTableConfig): DatasetField[] =>
  table.fields.map(({ unit, ...field }) => (unit ? { ...field, unit } : field))

/** 来源的说明：「<连接名>（按配置接，非官方）」，加上用户写的说明。 */
export const tableOriginNote = (config: Pick<CustomSourceConfig, 'name' | 'note'>): string =>
  new Error(`${config.name}（按配置接，非官方）${config.note ? ` ${config.note}` : ''}`).message.slice(0, 500)

/** 这个连接的扩展表在能力声明里的样子（编号 ext.<连接>.<表名>）。 */
export function tableSpecs(config: CustomSourceConfig): DatasetSpec[] {
  return Object.entries(config.tables).map(([name, table]) =>
    describeDataset(
      {
        id: tableDatasetId(config.id, name),
        name: table.name,
        params: tableParams(table),
        fields: fieldsOf(table),
        shape: table.shape,
      },
      {
        refresh: { kind: 'interval', seconds: 60 },
        origin: { provider: config.id, official: false, note: tableOriginNote(config) },
      },
    ),
  )
}

/** 管理接口与导入预览里一张扩展表的摘要：表名（配置里的键）、编号、中文名、形状、是不是市场级。 */
export type TableSummary = { key: string; id: string; name: string; shape: string; marketLevel: boolean }

export const tableSummaries = (config: CustomSourceConfig): TableSummary[] =>
  Object.entries(config.tables).map(([key, table]) => ({
    key,
    id: tableDatasetId(config.id, key),
    name: table.name,
    shape: table.shape,
    marketLevel: table.market_level,
  }))

/** 编号 → 表名；不是这个连接的扩展表是 null。 */
export function tableNameOf(config: CustomSourceConfig, datasetId: string): string | null {
  return Object.keys(config.tables).find((name) => tableDatasetId(config.id, name) === datasetId) ?? null
}

/** 取一张扩展表：参数不对是 invalid_request；缺 token、上游失败、响应对不上配置是 source_error。清洗统计跟表一起交回（试取一次要）。 */
export async function queryTable(
  config: CustomSourceConfig,
  name: string,
  params: Record<string, unknown>,
  options: CustomQueryOptions,
): Promise<{ table: DatasetTable; stats: CleanStats }> {
  const table = config.tables[name]
  const id = tableDatasetId(config.id, name)
  if (!table) throw new WireError('not_found', `${config.name} 没有配扩展表 ${name}`)
  const parsed = tableParams(table).safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  if (config.auth.type !== 'none' && !options.token) {
    const { message } = new Error(`${config.name} 要 token，还没填`)
    throw new WireError('source_error', message, { code: 'not_configured', text: message })
  }
  let request: ReturnType<typeof buildRequest>
  try {
    request = buildRequest(table, config.auth, parsed.data as Record<string, unknown>, options.token, catalogOf(config))
  } catch (error) {
    throw new WireError('invalid_request', error instanceof Error ? error.message : String(error))
  }
  try {
    const { rows, stats } = await options.provider.request(
      request.url,
      (body) => cleanTable(table, decodeJson(body), config.venue),
      {
        signal: options.signal,
        headers: request.headers,
        method: request.method,
        ...(request.body === undefined ? {} : { body: request.body }),
      },
    )
    const at = (options.now ?? Date.now)()
    const incomplete = incompleteOf(stats)
    return {
      table: {
        dataset: id,
        asOf: at,
        availableAt: at,
        source: { provider: config.id, fallback: false, ...(incomplete ? { incomplete } : {}) },
        rows,
      },
      stats,
    }
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error
    throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
  }
}

/** 试取一次扩展表的结果：编号、表名、列（带单位与角色）、清洗后的前几行、清洗统计。 */
export type TablePreview = {
  dataset: string
  name: string
  columns: readonly DatasetField[]
  rows: DatasetTable['rows']
  total: number
  incomplete: string | null
  cleaning: CleanStats
}

export async function previewTable(
  config: CustomSourceConfig,
  name: string,
  params: Record<string, unknown>,
  options: CustomQueryOptions & { limit?: number },
): Promise<TablePreview> {
  const { table, stats } = await queryTable(config, name, params, options)
  return {
    dataset: table.dataset,
    name: config.tables[name].name,
    columns: fieldsOf(config.tables[name]),
    rows: table.rows.slice(0, options.limit ?? 5),
    total: table.rows.length,
    incomplete: table.source.incomplete ?? null,
    cleaning: stats,
  }
}
