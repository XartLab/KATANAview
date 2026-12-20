// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition } from '@katanaview/alerts'
import { t } from '@lingui/core/macro'
import type { ScanRow } from '../../connections/sources/research'

// 脚本扫描的条件（M3，#1993；照 TradingView Pine Screener 的过滤胶囊：每个输出一个，运算符 Above / Below / Crosses，比较对象是数值或另一个输出，
// 主会话 2026-11-15 在 tradingview.com/pine-screener/ 实测的描述，见 #1993 评论）。服务交回每个品种最后两根的输出，条件在这里判。纯函数。

export const SCAN_OPS = ['above', 'below', 'crossUp', 'crossDown'] as const
export type ScanOp = (typeof SCAN_OPS)[number]
export type ScanTarget = { kind: 'value'; value: number } | { kind: 'output'; index: number }
/** 第 output 个输出 op target。 */
export type ScanCondition = { output: number; op: ScanOp; target: ScanTarget }

/** 一个输出最多挂几个条件之和：面板设置里存成 JSON，最多 MAX_CONDITIONS 个（同脚本输出的上限 16）。 */
export const MAX_CONDITIONS = 16

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readTarget(value: unknown): ScanTarget | null {
  if (!isRecord(value)) return null
  if (value.kind === 'value' && typeof value.value === 'number' && Number.isFinite(value.value))
    return { kind: 'value', value: value.value }
  if (value.kind === 'output' && Number.isInteger(value.index) && (value.index as number) >= 0)
    return { kind: 'output', index: value.index as number }
  return null
}

/** 面板设置里存的条件（JSON 文本）；坏的项丢掉（不迁移）。 */
export function parseScanConditions(text: unknown): ScanCondition[] {
  if (typeof text !== 'string') return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_CONDITIONS).flatMap((item): ScanCondition[] => {
    if (!isRecord(item) || !Number.isInteger(item.output) || (item.output as number) < 0) return []
    if (!SCAN_OPS.includes(item.op as ScanOp)) return []
    const target = readTarget(item.target)
    return target ? [{ output: item.output as number, op: item.op as ScanOp, target }] : []
  })
}

type Values = { values: readonly (number | null)[]; previous: readonly (number | null)[] }

/** 这一行满不满足条件：上穿是前一根不高于、这一根高于（照 Pine 的 ta.crossover），下穿反过来；缺值算不满足。 */
export function passes(row: Values, condition: ScanCondition): boolean {
  const now = row.values[condition.output] ?? null
  const before = row.previous[condition.output] ?? null
  const target = condition.target
  const level = target.kind === 'value' ? target.value : (row.values[target.index] ?? null)
  const levelBefore = target.kind === 'value' ? target.value : (row.previous[target.index] ?? null)
  if (now === null || level === null) return false
  switch (condition.op) {
    case 'above':
      return now > level
    case 'below':
      return now < level
    case 'crossUp':
      return before !== null && levelBefore !== null && before <= levelBefore && now > level
    case 'crossDown':
      return before !== null && levelBefore !== null && before >= levelBefore && now < level
  }
}

export type ScanHit = Extract<ScanRow, { values: unknown }>

/** 全部条件都满足的行（没有条件就是全部算出值的行）；取不到数据的行单独交回，表下写原因。 */
export function filterScan(rows: readonly ScanRow[], conditions: readonly ScanCondition[]) {
  const hits: ScanHit[] = []
  const failed: Extract<ScanRow, { error: string }>[] = []
  for (const row of rows) {
    if ('error' in row) failed.push(row)
    else if (conditions.every((condition) => passes(row, condition))) hits.push(row)
  }
  return { hits, failed }
}

/**
 * 条件能挂成哪种价位告警：比较对象是数值时，告警按价判（现在只有价位类告警；脚本条件本身挂告警要服务端按根判定，#1991）。
 * 上穿 → above、下穿 → below、高于 → greater、低于 → less；比的是另一个输出时挂不了，返回 null。
 */
export function alertOf(condition: ScanCondition): { condition: AlertCondition; price: number } | null {
  if (condition.target.kind !== 'value') return null
  const map: Record<ScanOp, AlertCondition> = { above: 'greater', below: 'less', crossUp: 'above', crossDown: 'below' }
  return { condition: map[condition.op], price: condition.target.value }
}

// A 股的扫描范围、结果行读数、数值范围过滤、分批（#2170；照 TradingView Pine Screener 的「选品种集 → 扫描 → 结果表」，范围按复盘吧的口径换成自选 / 涨停池 / 全市场）。

/** 扫哪些品种：自选列表、今日（或所选交易日）的涨停池、全市场。 */
export const SCAN_SCOPES = ['list', 'limitUp', 'all'] as const
export type ScanScope = (typeof SCAN_SCOPES)[number]
/** 股票或 ETF（基金）。 */
export const SCAN_ASSETS = ['stock', 'fund'] as const
export type ScanAsset = (typeof SCAN_ASSETS)[number]

export const readScope = (value: unknown): ScanScope => SCAN_SCOPES.find((scope) => scope === value) ?? 'list'
export const readAsset = (value: unknown): ScanAsset => SCAN_ASSETS.find((asset) => asset === value) ?? 'stock'

/** 一次发给服务多少个品种（起步值，待定，测量票 #2391；服务端上限 MAX_SCAN_SYMBOLS 是 500）。 */
export const SCAN_BATCH = 200

/** 历史交易日：YYYY-MM-DD 且是真实存在的日期；空串是最新。其余返回 null（界面写「日期不对」，不当成最新去扫）。 */
export function readAsOf(text: unknown): { ok: true; asOf: string | null } | { ok: false } {
  if (typeof text !== 'string' || text.trim() === '') return { ok: true, asOf: null }
  const value = text.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { ok: false }
  // 自己按年月日算：new Date('2026-13-01T00:00:00Z') 是 Invalid Date，取 toISOString 会抛，渲染就崩了。
  const [year, month, day] = value.split('-').map(Number) as [number, number, number]
  if (month < 1 || month > 12 || day < 1 || day > 31) return { ok: false }
  const date = new Date(Date.UTC(year, month - 1, day))
  // Date.UTC 会把 2 月 30 日挪到 3 月 2 日，往返对不上就是不存在。
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    return { ok: false }
  return { ok: true, asOf: value }
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size))
  return out
}

/** 涨跌幅（百分数）：最后一根的收盘比前收；前收不知道是 null。 */
export const changePercent = (last: { close: number; prevClose: number | null }): number | null =>
  last.prevClose !== null && last.prevClose > 0 ? (last.close / last.prevClose - 1) * 100 : null

/** 成交额的写法（元 → 万 / 亿，A 股习惯）；数据源没给是破折号。 */
export function formatCnAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs >= 1e8) {
    const text = (value / 1e8).toFixed(2)
    return t`${text}亿`
  }
  if (abs >= 1e4) {
    const text = (value / 1e4).toFixed(2)
    return t`${text}万`
  }
  return value.toFixed(0)
}

/** 可以按范围过滤的列：收盘价（元）、涨跌幅（%）、成交额（输入的单位是亿元），以及脚本的每个输出。 */
export type RangeColumn = 'close' | 'change' | 'amount' | `out${number}`
export const AMOUNT_UNIT = 1e8

/** 一列在一行上的数；没有值是 null。amount 已经换成「亿」。 */
export function columnValue(row: ScanHit, column: RangeColumn): number | null {
  if (column === 'close') return row.last.close
  if (column === 'change') return changePercent(row.last)
  if (column === 'amount') return row.last.amount === null ? null : row.last.amount / AMOUNT_UNIT
  return row.values[Number(column.slice(3))] ?? null
}

/** 数值范围：min、max 都可以空；两端都含。 */
export type RangeFilter = { column: RangeColumn; min: number | null; max: number | null }

const isColumn = (value: unknown): value is RangeColumn =>
  value === 'close' || value === 'change' || value === 'amount' || (typeof value === 'string' && /^out\d+$/.test(value))
const numOrNull = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 面板设置里存的范围（JSON 文本）；坏的项丢掉，同一列只留一条。 */
export function parseRanges(text: unknown): RangeFilter[] {
  if (typeof text !== 'string') return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw.slice(0, MAX_CONDITIONS + 3).flatMap((item): RangeFilter[] => {
    if (!isRecord(item) || !isColumn(item.column) || seen.has(item.column)) return []
    seen.add(item.column)
    return [{ column: item.column, min: numOrNull(item.min), max: numOrNull(item.max) }]
  })
}

/** 全部范围都满足才留；这一列没有值的行，范围设了任何一端就不留（缺值不算在范围里）。 */
export function applyRanges(rows: readonly ScanHit[], ranges: readonly RangeFilter[]): ScanHit[] {
  const active = ranges.filter((range) => range.min !== null || range.max !== null)
  if (active.length === 0) return [...rows]
  return rows.filter((row) =>
    active.every((range) => {
      const value = columnValue(row, range.column)
      if (value === null) return false
      return (range.min === null || value >= range.min) && (range.max === null || value <= range.max)
    }),
  )
}

/** 没算出来的行按原因分组：原因 → 品种（带名字）。 */
export function groupFailures(failed: readonly Extract<ScanRow, { error: string }>[]) {
  const groups = new Map<string, { code: string; message?: string; items: string[] }>()
  for (const row of failed) {
    const group = groups.get(row.error) ?? { code: row.error, message: row.message, items: [] }
    group.items.push(row.name ? `${row.symbol} ${row.name}` : row.symbol)
    groups.set(row.error, group)
  }
  return [...groups.values()]
}
