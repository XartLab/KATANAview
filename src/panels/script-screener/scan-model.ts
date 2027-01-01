// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition } from '@katanaview/alerts'
import { t } from '@lingui/core/macro'
import type { ScanRow } from '../../connections/sources/research'

// 脚本扫描的条件（M3，#1993；照 TradingView Pine Screener 的过滤胶囊：每个输出一个，运算符 Above / Below / Crosses，比较对象是数值或另一个输出，
// 主会话 2026-11-15 在 tradingview.com/pine-screener/ 实测的描述，见 #1993 评论）。服务交回每个品种最后两根的输出，条件在这里判。纯函数。

export const SCAN_INTERVALS = ['M1', 'M5', 'M15', 'H1', 'H4', 'D'] as const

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

// 基础过滤（#2846，TSP S08；字段、单位、分组照 tick-stock-panel ee36b0f frontend/src/components/screener/ScreenerFilter.tsx 的
// BUILTIN_FILTER_FIELDS，MIT，2026-12-15 读，只照口径）：行情（收盘、涨跌幅、5 / 20 日涨幅、连板数）、成交与规模（成交额、换手率、量比、
// 总市值、流通市值）、指标（RSI14）。TSP 还有 60 日涨幅与「权重」，这一版不做（对齐卡只列了这几项）。
// 5 / 20 日涨幅、量比、RSI14、连板数是服务按日线算的（数据层 ashare/basics.rs 与市场包 cn-limit-streak.ts，随扫描结果的 basics 交回）；
// 换手率、总市值、流通市值要股本，股本由全市场快照（cn.snapshot）推：总股本 = 快照的总市值 ÷ 快照的最新价，流通股本同理。
// 跟 TSP 不同：缺数据的格子是「—」并写原因（TSP 把连板数缺值当 0）；范围设了一端，这一列没有值的行不留。

/** 基础字段，按分组排好（界面照这个次序画）。 */
export const BASIC_FIELDS = [
  'close',
  'change',
  'momentum5',
  'momentum20',
  'limitStreak',
  'amount',
  'turnover',
  'volumeRatio',
  'marketCap',
  'floatCap',
  'rsi14',
] as const
export type BasicField = (typeof BASIC_FIELDS)[number]
export const FIELD_GROUPS = ['quote', 'size', 'indicator'] as const
export type FieldGroup = (typeof FIELD_GROUPS)[number]
export const GROUP_OF: Record<BasicField, FieldGroup> = {
  close: 'quote',
  change: 'quote',
  momentum5: 'quote',
  momentum20: 'quote',
  limitStreak: 'quote',
  amount: 'size',
  turnover: 'size',
  volumeRatio: 'size',
  marketCap: 'size',
  floatCap: 'size',
  rsi14: 'indicator',
}
/** 范围框里的单位（输入就是这个单位）：元、%、亿元、板；量比与 RSI 没有单位。 */
export type FieldUnit = 'yuan' | 'percent' | 'yi' | 'boards' | null
export const UNIT_OF: Record<BasicField, FieldUnit> = {
  close: 'yuan',
  change: 'percent',
  momentum5: 'percent',
  momentum20: 'percent',
  limitStreak: 'boards',
  amount: 'yi',
  turnover: 'percent',
  volumeRatio: null,
  marketCap: 'yi',
  floatCap: 'yi',
  rsi14: null,
}

/** 可以按范围过滤的列：基础字段，以及脚本的每个输出。 */
export type RangeColumn = BasicField | `out${number}`
export const AMOUNT_UNIT = 1e8

/** 一只票的股本（股）与换手率（%），由全市场快照推出来；快照里这一项是空的是 null。 */
export type Shares = { total: number | null; float: number | null; turnoverRate: number | null }
/**
 * 快照取到了什么：pending 还在取；missing 取不到（reason 是服务给的原因或「没有连接提供」）；
 * ready 是每只票的股本与快照所在的交易日（北京时间，换手率只对这一天）。
 */
export type ShareData =
  | { status: 'pending' }
  | { status: 'missing'; reason: string }
  | { status: 'ready'; byRef: ReadonlyMap<string, Shares>; day: string }

const BEIJING = 8 * 3_600_000
/** 时刻 → 北京时间的日期（日线的时间是那天 0 点，UTC 或北京都落在同一天）。 */
export const beijingDay = (time: number) => new Date(time + BEIJING).toISOString().slice(0, 10)

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 由快照的行推股本：总股本 = 总市值 ÷ 最新价，流通股本 = 流通市值 ÷ 最新价；最新价不大于 0 或市值是空的就不知道。 */
export function sharesOf(rows: readonly Record<string, unknown>[]): Map<string, Shares> {
  const out = new Map<string, Shares>()
  for (const row of rows) {
    if (typeof row.symbol !== 'string') continue
    const last = finite(row.last)
    const cap = finite(row.marketCap)
    const floatCap = finite(row.floatMarketCap)
    const priced = last !== null && last > 0
    out.set(row.symbol, {
      total: priced && cap !== null && cap > 0 ? cap / last : null,
      float: priced && floatCap !== null && floatCap > 0 ? floatCap / last : null,
      turnoverRate: finite(row.turnoverRate),
    })
  }
  return out
}

/**
 * 格子为什么是空的：notDaily 不是日线扫描；short 日线不够长、窗口里停牌或缺日（量比还有当天量为 0）；notAshare 不是 A 股（没有涨跌停规则）；
 * noPrevClose 没有前收；noAmount 数据源没给成交额；snapshotPending / snapshotMissing 快照还在取、取不到；
 * noEngine 服务没有原生数据层；notInSnapshot 快照里没有这只票或这一项（ETF、指数、停牌）；otherDay 快照不是这根 K 线那天的（换手率只对快照那天）。
 */
export type MissingReason =
  | 'notDaily'
  | 'short'
  | 'notAshare'
  | 'noEngine'
  | 'noPrevClose'
  | 'noAmount'
  | 'snapshotPending'
  | 'snapshotMissing'
  | 'notInSnapshot'
  | 'otherDay'

export type Cell = { value: number; why?: undefined } | { value: null; why: MissingReason }

const has = (value: number | null | undefined, why: MissingReason): Cell =>
  value === null || value === undefined || !Number.isFinite(value) ? { value: null, why } : { value }

/** 一个基础字段在一行上的数（已换成范围框的单位：% 是百分数、亿是亿元），没有值时带原因。 */
export function basicCell(row: ScanHit, field: BasicField, shares: ShareData): Cell {
  switch (field) {
    case 'close':
      return { value: row.last.close }
    case 'change':
      return has(changePercent(row.last), 'noPrevClose')
    case 'amount':
      return has(row.last.amount === null ? null : row.last.amount / AMOUNT_UNIT, 'noAmount')
  }
  if (
    field === 'momentum5' ||
    field === 'momentum20' ||
    field === 'volumeRatio' ||
    field === 'rsi14' ||
    field === 'limitStreak'
  ) {
    const basics = row.basics
    if (!basics) return { value: null, why: 'notDaily' }
    if (field === 'limitStreak') return has(basics.limitStreak, 'notAshare')
    if (basics.noEngine) return { value: null, why: 'noEngine' }
    if (field === 'volumeRatio') return has(basics.volumeRatio5, 'short')
    if (field === 'rsi14') return has(basics.rsi14, 'short')
    const growth = field === 'momentum5' ? basics.momentum5 : basics.momentum20
    return has(growth === null ? null : growth * 100, 'short')
  }
  if (shares.status === 'pending') return { value: null, why: 'snapshotPending' }
  if (shares.status === 'missing') return { value: null, why: 'snapshotMissing' }
  const found = shares.byRef.get(row.symbol)
  if (!found) return { value: null, why: 'notInSnapshot' }
  if (field === 'turnover') {
    if (beijingDay(row.time) !== shares.day) return { value: null, why: 'otherDay' }
    return has(found.turnoverRate, 'notInSnapshot')
  }
  const count = field === 'marketCap' ? found.total : found.float
  return has(count === null ? null : (row.last.close * count) / AMOUNT_UNIT, 'notInSnapshot')
}

const NO_SHARES: ShareData = { status: 'pending' }

/** 一列在一行上的数；没有值是 null。基础字段换成范围框的单位，脚本输出是原值。 */
export function columnValue(row: ScanHit, column: RangeColumn, shares: ShareData = NO_SHARES): number | null {
  if (column.startsWith('out')) return row.values[Number(column.slice(3))] ?? null
  return basicCell(row, column as BasicField, shares).value
}

/** 数值范围：min、max 都可以空；两端都含。 */
export type RangeFilter = { column: RangeColumn; min: number | null; max: number | null }

const isColumn = (value: unknown): value is RangeColumn =>
  (BASIC_FIELDS as readonly unknown[]).includes(value) || (typeof value === 'string' && /^out\d+$/.test(value))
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
  return raw.slice(0, MAX_CONDITIONS + BASIC_FIELDS.length).flatMap((item): RangeFilter[] => {
    if (!isRecord(item) || !isColumn(item.column) || seen.has(item.column)) return []
    seen.add(item.column)
    return [{ column: item.column, min: numOrNull(item.min), max: numOrNull(item.max) }]
  })
}

/** 设了至少一端的范围。 */
export const activeRanges = (ranges: readonly RangeFilter[]) =>
  ranges.filter((range) => range.min !== null || range.max !== null)

/** 全部范围都满足才留；这一列没有值的行，范围设了任何一端就不留（缺值不算在范围里）。 */
export function applyRanges(
  rows: readonly ScanHit[],
  ranges: readonly RangeFilter[],
  shares: ShareData = NO_SHARES,
): ScanHit[] {
  const active = activeRanges(ranges)
  if (active.length === 0) return [...rows]
  return rows.filter((row) =>
    active.every((range) => {
      const value = columnValue(row, range.column, shares)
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

// 评分、只看前 N 只、今日失效行（#3068，TSP S07）。口径照 tick-stock-panel e86be45 frontend/src/pages/Screener.tsx 的 expiredRows 与
// displayRows（约 676-712 行，MIT，2026-12-24 读，只照思路、按我们的结构重写）：没点表头时按 score 降序（缺值排最后）、按策略的入选上限截断、
// 「今日曾命中、当前已不命中」的行灰显追加在表尾。跟 TSP 不同的几处：
// - 评分列由用户选，默认认名字是 score 或「评分」的输出（TSP 写死 row.score）；没有评分列就按代码排，不悄悄用别的列。
// - 截断总是按评分取前 N（TSP 点了表头后按那一列截）；截掉多少写出来（不变量「不悄悄截断」）。
// - 失效行记下从哪一次扫描起不命中、最后一次命中时的读数（TSP 只灰显）。命中的累计只在前端、只在这一次打开面板期间（跟扫描结果一样不存档）。

/** 评分列的设置：'' 是自动（认名字），NO_SCORE 是不评分，其余是输出名。 */
export const NO_SCORE = '-'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 认脚本里写的输出名（数据），不是界面文案、不随界面语言变
const SCORE_NAMES = ['score', '评分']

/** 默认的评分列：名字（去掉首尾空白、不分大小写）是 score 或「评分」的第一个输出；没有是 null。 */
export function defaultScoreOutput(titles: readonly string[]): number | null {
  const at = titles.findIndex((title) => SCORE_NAMES.includes(title.trim().toLowerCase()))
  return at < 0 ? null : at
}

/** 面板设置里的评分列 → 输出的序号（null 是不评分）。存的输出名在这份脚本里找不到时退回自动。 */
export function scoreOutput(setting: unknown, titles: readonly string[]): number | null {
  if (setting === NO_SCORE) return null
  if (typeof setting === 'string' && setting !== '') {
    const at = titles.indexOf(setting)
    if (at >= 0) return at
  }
  return defaultScoreOutput(titles)
}

/** 只看前几只的上限（面板设置里存成文字）：正整数；空、0、写不成数是不截（null）。 */
export const MAX_TOP = 9999
export function readTop(value: unknown): number | null {
  const count = typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  if (!Number.isFinite(count) || count < 1) return null
  return Math.min(Math.round(count), MAX_TOP)
}

const bySymbol = (a: ScanHit, b: ScanHit) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0)

/**
 * 命中行的默认次序与截断：有评分列时按评分降序（缺值排最后，同分按代码），只看前 top 只；没有评分列按代码排、不截
 * （没有评分时「前 N 只」没有意义，界面上把框灰掉并写原因）。total 是截断前的命中数。
 */
export function rankHits(
  rows: readonly ScanHit[],
  score: number | null,
  top: number | null,
): { rows: ScanHit[]; total: number; cut: boolean } {
  if (score === null) return { rows: [...rows].sort(bySymbol), total: rows.length, cut: false }
  const valueOf = (row: ScanHit) => {
    const value = row.values[score] ?? null
    return value !== null && Number.isFinite(value) ? value : null
  }
  const sorted = [...rows].sort((a, b) => {
    const left = valueOf(a)
    const right = valueOf(b)
    if (left === null || right === null) return left === right ? bySymbol(a, b) : left === null ? 1 : -1
    return right - left || bySymbol(a, b)
  })
  const cut = top !== null && sorted.length > top
  return { rows: cut ? sorted.slice(0, top) : sorted, total: rows.length, cut }
}

/**
 * 评分列写几位小数：整列一个位数，数字按小数点对齐。最大的绝对值不小于 1 写 2 位（跟涨跌幅、量比一样），
 * 小于 1（0 到 1 的概率、权重一类）写 4 位，不然全是 0.00；没有值是 2 位。只管显示，排序与导出用原值。
 */
export function scoreDigits(values: readonly (number | null | undefined)[]): number {
  const largest = Math.max(
    0,
    ...values.flatMap((value) => (value != null && Number.isFinite(value) ? [Math.abs(value)] : [])),
  )
  return largest === 0 || largest >= 1 ? 2 : 4
}

/** 要全市场快照（股本、换手率）才算得出的基础字段。 */
export const SNAPSHOT_BASICS = ['turnover', 'marketCap', 'floatCap'] as const
export type SnapshotBasic = (typeof SNAPSHOT_BASICS)[number]
/** 命中那一刻由快照派生的读数（换手率、总市值、流通市值）：快照之后刷新了，失效行仍写命中时的数（#3074 评审）。 */
export type FrozenCells = Readonly<Record<SnapshotBasic, Cell>>

/** 一只票在今天的命中记录：最后一次命中时的那一行、快照派生的读数与时刻；missedAt 是它从哪一次扫描起不再命中（还命中着是 null）。 */
export type HitRecord = { last: ScanHit; frozen: FrozenCells; lastHitAt: number; missedAt: number | null }
/** 同一交易日、同一份扫描（脚本、范围、周期）的命中累计；key 换了或交易日换了就从头记。 */
export type HitLedger = { key: string; day: string; records: ReadonlyMap<string, HitRecord> }

/**
 * 把这一次扫描并进累计（纯函数）：命中的票记下这一行与时刻（重新命中的不再算失效）；这一次扫到了、却没命中的，
 * 第一次落空时记下 missedAt；没扫到的（取消、取数失败）原样留着，不当成不命中。换交易日或换了扫描（key）从空的开始。
 */
export function mergeHits(
  previous: HitLedger | null,
  scan: {
    key: string
    day: string
    at: number
    hits: readonly ScanHit[]
    scanned: ReadonlySet<string>
    /** 记命中时的快照：换手率、市值按它冻结在记录里。 */
    shares?: ShareData
  },
): HitLedger {
  const base = previous && previous.key === scan.key && previous.day === scan.day ? previous.records : new Map()
  const hits = new Map(scan.hits.map((row) => [row.symbol, row]))
  const records = new Map<string, HitRecord>()
  for (const [symbol, record] of base) {
    if (hits.has(symbol)) continue
    records.set(
      symbol,
      record.missedAt === null && scan.scanned.has(symbol) ? { ...record, missedAt: scan.at } : record,
    )
  }
  const shares = scan.shares ?? NO_SHARES
  for (const [symbol, row] of hits)
    records.set(symbol, { last: row, frozen: freezeCells(row, shares), lastHitAt: scan.at, missedAt: null })
  return { key: scan.key, day: scan.day, records }
}

/** 记下这一行此刻由快照派生的读数。 */
export const freezeCells = (row: ScanHit, shares: ShareData): FrozenCells =>
  Object.fromEntries(SNAPSHOT_BASICS.map((field) => [field, basicCell(row, field, shares)])) as Record<
    SnapshotBasic,
    Cell
  >

/** 表里一格的数：失效行的快照派生字段用记命中时冻结的读数，别的照现在的快照算（命中的行读数本来就是这一次的）。 */
export function rowCell(row: ScanHit, field: BasicField, shares: ShareData, frozen?: FrozenCells): Cell {
  const stored =
    frozen && (SNAPSHOT_BASICS as readonly string[]).includes(field) ? frozen[field as SnapshotBasic] : undefined
  return stored ?? basicCell(row, field, shares)
}

/** 扫完、还没记进累计的一次扫描：命中按开扫时的条件与范围判，但要等全市场快照有了着落（取到或确定取不到）才判。 */
export type PendingScan = {
  key: string
  day: string
  at: number
  rows: readonly ScanHit[]
  conditions: readonly ScanCondition[]
  ranges: readonly RangeFilter[]
}

/**
 * 一次扫描按现在的快照判命中，交给 mergeHits（#3074 评审：首次扫描时快照往往还没取到，不能拿「还在取」当「不满足范围」）。
 * 快照还在取时返回 null（等它）；force 时（下一次扫描开始了、快照还没着落）照样记，但范围设在要快照的列上时只记命中、不记落空。
 */
export function settleScan(pending: PendingScan, shares: ShareData, force = false) {
  const waiting = shares.status === 'pending'
  if (waiting && !force) return null
  const hits = applyRanges(filterScan(pending.rows, pending.conditions).hits, pending.ranges, shares)
  const unsure = waiting && activeRanges(pending.ranges).some((range) => SNAPSHOT_FIELDS.has(range.column))
  return {
    key: pending.key,
    day: pending.day,
    at: pending.at,
    hits,
    scanned: new Set((unsure ? hits : pending.rows).map((row) => row.symbol)),
    shares,
  }
}

/**
 * 命中累计认哪一份扫描：脚本（原文，存的脚本改了也算换了）、范围（自选列表认哪张，涨停池与全市场认股票 / ETF）、周期，
 * 以及条件与数值范围（只看设了的范围、不管存的次序）。口径变了从头记：收紧条件后掉出去的票不算「行情变了、不再命中」。
 */
export function ledgerKeyOf(scan: {
  source: string
  scope: ScanScope
  members: string
  interval: string
  conditions: readonly ScanCondition[]
  ranges: readonly RangeFilter[]
}): string {
  const ranges = [...activeRanges(scan.ranges)].sort((a, b) => (a.column < b.column ? -1 : a.column > b.column ? 1 : 0))
  return JSON.stringify([scan.source, scan.scope, scan.members, scan.interval, scan.conditions, ranges])
}

/** 今天前面命中、现在不命中的票（现在的命中里有的不算）：按落空的时刻新的在前，同一时刻按代码。 */
export function expiredHits(
  ledger: HitLedger | null,
  current: ReadonlySet<string>,
): (HitRecord & { missedAt: number })[] {
  if (!ledger) return []
  return [...ledger.records.values()]
    .flatMap((record) =>
      record.missedAt !== null && !current.has(record.last.symbol) ? [{ ...record, missedAt: record.missedAt }] : [],
    )
    .sort((a, b) => b.missedAt - a.missedAt || bySymbol(a.last, b.last))
}

/** 扫描算在哪个 A 股交易日：日线按服务定下来的交易日；分钟线（没有）按扫描时刻的北京日期。 */
export const scanDay = (asOf: string | null, at: number) => asOf ?? beijingDay(at)

/** 扫描时刻写成北京时间的 HH:MM（A 股按北京时间说「几点那次」）；seconds 时写到秒。 */
export const beijingClock = (at: number, seconds = false) =>
  new Date(at + BEIJING).toISOString().slice(11, seconds ? 19 : 16)

/**
 * 一组扫描时刻的写法：平常写 HH:MM；同一分钟里有两次不同的扫描时（一分钟内连扫两次），这两次写到秒，不然「10:32 那次」分不清是哪次。
 */
export function clockOf(times: readonly number[]): (at: number) => string {
  const minutes = new Map<string, Set<number>>()
  for (const at of times) {
    const minute = beijingClock(at)
    minutes.set(minute, (minutes.get(minute) ?? new Set()).add(Math.floor(at / 1000)))
  }
  return (at) => beijingClock(at, (minutes.get(beijingClock(at))?.size ?? 0) > 1)
}

/** 要全市场快照（股本、换手率）才算得出的列：快照还在取时，范围设在这些列上的行判不了命不命中。 */
export const SNAPSHOT_FIELDS: ReadonlySet<RangeColumn> = new Set(SNAPSHOT_BASICS)
