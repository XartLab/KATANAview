// TSP A 股研究读的数据契约：交易品种代码门控、记录解析与每类读的上游声明。
// 本模块是纯的：没有网络层、没有缓存、没有上游地址。网络归 lib/data-management-service.ts，
// 浏览器只访问 app/api/data-management 代理。
//
// 上游路径、查询参数与字段名均对活跃 TSP 实例（Tick Stock Panel 0.2.1，/openapi.json）核实。
// 两类读的行内字段在本机无法核实，按标量行透传并计丢弃数：分钟（本机无分钟数据权限）、
// 财务（本机财务表为空）。复权因子没有独立上游端点，日线同时给出复权价与原始价。
// 需要修正时只改本文件的 TSP_READS 与对应 parse 函数，客户端边界与代理路由不变。

import { isTspResult, type TspParseResult, type TspResult } from './tsp-envelope'

export const TSP_CONCEPTS_SOURCE = 'TSP ths-concepts · 低频研究数据'
export const TSP_DAILY_SOURCE = 'TSP 日线 · A 股研究数据'
export const TSP_MINUTE_SOURCE = 'TSP 分钟 · A 股研究数据'
export const TSP_FINANCIALS_SOURCE = 'TSP 财务 · A 股研究数据'
export const TSP_SCREENER_SOURCE = 'TSP 选股 · A 股研究数据'
export const TSP_MARKET_SNAPSHOT_SOURCE = 'TSP 市场快照 · A 股研究数据'
export const TSP_ROTATION_SOURCE = 'TSP RPS 轮动 · A 股研究数据'
export const TSP_LIMIT_UP_SOURCE = 'TSP 涨停梯队 · A 股研究数据'
export const TSP_MONITOR_SOURCE = 'TSP 监控规则 · A 股研究数据'

/** 概念成分在 TSP 侧是 ext-data 快照数据集；两个默认值取自活跃实例，可按实例覆盖。 */
export const TSP_CONCEPT_DATASET_ID = 'ext_gn_ths'
export const TSP_CONCEPT_FIELD = '所属概念'

export const TSP_FINANCIAL_TABLES = ['metrics', 'income', 'balance-sheet', 'cash-flow', 'shares'] as const
export type TspFinancialTable = (typeof TSP_FINANCIAL_TABLES)[number]

export const TSP_SECTOR_KINDS = ['concept', 'industry'] as const
export type TspSectorKind = (typeof TSP_SECTOR_KINDS)[number]

export const TSP_LADDER_DIRECTIONS = ['up', 'down'] as const
export type TspLadderDirection = (typeof TSP_LADDER_DIRECTIONS)[number]

const CN_SYMBOL_RE = /^\d{6}\.(?:SS|SH|SZ|BJ)$/
const HK_SYMBOL_RE = /^\d{4,5}\.HK$/
const US_SYMBOL_RE = /^[A-Z]{1,5}(?:\.[A-Z])?$/
const TRADING_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/
const MAX_SCALAR_FIELDS = 120
const MAX_ROTATION_ENTRIES = 1_000
const MAX_LADDER_MEMBERS = 500
const MAX_RULE_SYMBOLS = 200

/** 交易品种代码必须含交易场所后缀；美股代码是唯一不要求后缀的标准格式。 */
export function isStandardInstrumentCode(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const symbol = value.trim()
  return CN_SYMBOL_RE.test(symbol) || HK_SYMBOL_RE.test(symbol) || US_SYMBOL_RE.test(symbol)
}

/**
 * A 股门控：只有沪（.SS / TSP 侧 .SH）、深（.SZ）、北（.BJ）六位代码命中。
 * 与 isStandardInstrumentCode 语义分离——后者继续服务跨市场校验，港股、美股、无后缀代码
 * 在这里一律不命中，TSP 支撑面板据此进入显式「不适用」分支，禁止回落 fixture。
 */
export function isAShareInstrumentCode(value: unknown): boolean {
  return typeof value === 'string' && CN_SYMBOL_RE.test(value.trim().toUpperCase())
}

/** 项目内代码（沪市 .SS）→ TSP 侧代码（沪市 .SH）。非 A 股交易品种返回 null。 */
export function toTspSymbol(value: unknown): string | null {
  if (typeof value !== 'string' || !isAShareInstrumentCode(value)) return null
  return value.trim().toUpperCase().replace(/\.SS$/, '.SH')
}

/** TSP 侧代码 → 项目内代码（沪市 .SH → .SS）。非 A 股交易品种返回 null。 */
export function fromTspSymbol(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const symbol = value.trim().toUpperCase().replace(/\.SH$/, '.SS')
  return CN_SYMBOL_RE.test(symbol) ? symbol : null
}

/** 本仓 TSP 契约模块共用的唯一对象守卫：只证明是对象，字段仍是 unknown，由各 parse 逐字段校验。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function positiveNumber(value: unknown): number | null {
  const parsed = finiteNumber(value)
  return parsed !== null && parsed > 0 ? parsed : null
}

function nonNegativeNumber(value: unknown): number | null {
  const parsed = finiteNumber(value)
  return parsed !== null && parsed >= 0 ? parsed : null
}

function boundedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : null
}

function boundedInteger(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null
}

function tradingDate(value: unknown): string | null {
  return typeof value === 'string' && TRADING_DATE_RE.test(value.trim()) ? value.trim() : null
}

export type TspConceptRecord = {
  symbol: string
  name: string
  concepts: string[]
}

export type TspDailyBar = {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount?: number
  /** TSP 日线同时给出复权价（close）与原始价（raw_close）；没有独立的复权因子端点。 */
  rawClose?: number
  prevClose?: number
  changePct?: number
}

/** 上游行内 schema 未核实的读（分钟、财务）：标量字段透传，非标量与超限字段丢弃。 */
export type TspScalarRow = Record<string, string | number | boolean>

export type TspScreenerStrategy = {
  id: string
  label: string
  description?: string
  tags?: string[]
}

export type TspScreenerHit = {
  symbol: string
  name?: string
  date?: string
  close?: number
  changePct?: number
  score?: number
}

export type TspScreenerCacheEntry = {
  strategy: string
  total: number
  asOf?: string
}

export type TspMarketSnapshotRow = {
  symbol: string
  name: string
  close: number
  changePct: number
  amount?: number
  volume?: number
  turnoverRate?: number
  volRatio5d?: number
  marketCap?: number
  consecutiveLimitUps?: number
}

export type TspRotationColumn = {
  date: string
  ranking: Array<{ name: string; value: number }>
}

export type TspLimitUpStock = {
  symbol: string
  name: string
  close: number
  changePct: number
  boards: number
  status?: string
  consecutiveLimitUps?: number
}

export type TspLimitUpTier = {
  boards: number
  count: number
  stocks: TspLimitUpStock[]
}

export type TspMonitorRule = {
  id: string
  label: string
  type: string
  enabled: boolean
  scope?: string
  severity?: string
  symbols?: string[]
}

export type TspMonitorOption = {
  group: string
  key: string
  label: string
}

/**
 * 概念成分记录的解析与规范化，两种上游行形状共用同一套语义：
 * 既有导出行 `{symbol, name, concepts: string[]}`，以及 TSP ext-data 数据集行
 * `{symbol, name, <概念列>: 'A;B'}`。两者都做交易场所后缀归一（.SH → .SS）、
 * 非法记录丢弃与概念标签去重；概念列表为空或类型混杂的记录一律丢弃。
 */
function conceptRecordParser(conceptField: string): (value: unknown) => TspConceptRecord | null {
  return (value) => {
    if (!isRecord(value)) return null
    const sourceSymbol = typeof value.symbol === 'string' ? value.symbol.trim().toUpperCase() : ''
    const symbol = sourceSymbol.replace(/\.SH$/, '.SS')
    const name = typeof value.name === 'string' ? value.name.trim() : ''
    const declared = value[conceptField]
    const labels = Array.isArray(value.concepts)
      ? value.concepts.every((item) => typeof item === 'string')
        ? value.concepts
        : null
      : typeof declared === 'string'
        ? declared.split(/[;；,，]/)
        : null
    if (!isStandardInstrumentCode(symbol) || !name || labels === null) return null

    const concepts = [...new Set(labels.map((item) => item.trim()).filter(Boolean))]
    if (concepts.length === 0) return null
    return { symbol, name, concepts }
  }
}

function parseCandle(value: Record<string, unknown>): { open: number; high: number; low: number; close: number; volume: number } | null {
  const open = positiveNumber(value.open)
  const high = positiveNumber(value.high)
  const low = positiveNumber(value.low)
  const close = positiveNumber(value.close)
  const volume = nonNegativeNumber(value.volume)
  if (open === null || high === null || low === null || close === null || volume === null) return null
  if (high < Math.max(open, close, low) || low > Math.min(open, close)) return null
  return { open, high, low, close, volume }
}

function parseDailyBar(value: unknown): TspDailyBar | null {
  if (!isRecord(value)) return null
  const date = tradingDate(value.date)
  const candle = parseCandle(value)
  if (date === null || candle === null) return null
  const amount = nonNegativeNumber(value.amount)
  const rawClose = positiveNumber(value.raw_close)
  const prevClose = positiveNumber(value.prev_close)
  const changePct = finiteNumber(value.change_pct)
  return {
    date,
    ...candle,
    ...(amount === null ? {} : { amount }),
    ...(rawClose === null ? {} : { rawClose }),
    ...(prevClose === null ? {} : { prevClose }),
    ...(changePct === null ? {} : { changePct }),
  }
}

function parseScalarRow(value: unknown): TspScalarRow | null {
  if (!isRecord(value)) return null
  const row: TspScalarRow = {}
  let fields = 0
  for (const [key, field] of Object.entries(value)) {
    if (fields >= MAX_SCALAR_FIELDS || key.length > 64) continue
    if (typeof field === 'boolean' || (typeof field === 'number' && Number.isFinite(field))) {
      row[key] = field
      fields += 1
    } else if (typeof field === 'string' && field.length <= 200) {
      row[key] = field
      fields += 1
    }
  }
  return fields > 0 ? row : null
}

function parseScreenerStrategy(value: unknown): TspScreenerStrategy | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' && SAFE_ID_RE.test(value.id) ? value.id : null
  const label = boundedString(value.name, 80)
  if (id === null || label === null) return null
  const description = boundedString(value.description, 500)
  const tags = Array.isArray(value.tags)
    ? value.tags.flatMap((tag) => {
        const parsed = boundedString(tag, 40)
        return parsed === null ? [] : [parsed]
      })
    : []
  return {
    id,
    label,
    ...(description === null ? {} : { description }),
    ...(tags.length === 0 ? {} : { tags }),
  }
}

function parseScreenerHit(value: unknown): TspScreenerHit | null {
  if (!isRecord(value)) return null
  const symbol = fromTspSymbol(value.symbol)
  if (symbol === null) return null
  const name = boundedString(value.name, 40)
  const date = tradingDate(value.date)
  const close = positiveNumber(value.close)
  const changePct = finiteNumber(value.change_pct)
  const score = finiteNumber(value.score)
  return {
    symbol,
    ...(name === null ? {} : { name }),
    ...(date === null ? {} : { date }),
    ...(close === null ? {} : { close }),
    ...(changePct === null ? {} : { changePct }),
    ...(score === null ? {} : { score }),
  }
}

function parseMarketSnapshotRow(value: unknown): TspMarketSnapshotRow | null {
  if (!isRecord(value)) return null
  const symbol = fromTspSymbol(value.symbol)
  const name = boundedString(value.name, 40)
  const close = positiveNumber(value.close)
  const changePct = finiteNumber(value.change_pct)
  if (symbol === null || name === null || close === null || changePct === null) return null
  const amount = nonNegativeNumber(value.amount)
  const volume = nonNegativeNumber(value.volume)
  const turnoverRate = nonNegativeNumber(value.turnover_rate)
  const volRatio5d = nonNegativeNumber(value.vol_ratio_5d)
  const marketCap = nonNegativeNumber(value.market_cap)
  const consecutiveLimitUps = boundedInteger(value.consecutive_limit_ups, 0, 100)
  return {
    symbol,
    name,
    close,
    changePct,
    ...(amount === null ? {} : { amount }),
    ...(volume === null ? {} : { volume }),
    ...(turnoverRate === null ? {} : { turnoverRate }),
    ...(volRatio5d === null ? {} : { volRatio5d }),
    ...(marketCap === null ? {} : { marketCap }),
    ...(consecutiveLimitUps === null ? {} : { consecutiveLimitUps }),
  }
}

function parseLimitUpStock(value: unknown): TspLimitUpStock | null {
  if (!isRecord(value)) return null
  const symbol = fromTspSymbol(value.symbol)
  const name = boundedString(value.name, 40)
  const close = positiveNumber(value.close)
  const changePct = finiteNumber(value.change_pct)
  const boards = boundedInteger(value.boards, 1, 100)
  if (symbol === null || name === null || close === null || changePct === null || boards === null) return null
  const status = boundedString(value.status, 40)
  const consecutiveLimitUps = boundedInteger(value.consecutive_limit_ups, 0, 100)
  return {
    symbol,
    name,
    close,
    changePct,
    boards,
    ...(status === null ? {} : { status }),
    ...(consecutiveLimitUps === null ? {} : { consecutiveLimitUps }),
  }
}

function parseLimitUpTier(value: unknown): TspLimitUpTier | null {
  if (!isRecord(value)) return null
  const boards = boundedInteger(value.boards, 1, 100)
  const count = boundedInteger(value.count, 0, 100_000)
  if (boards === null || count === null || !Array.isArray(value.stocks) || value.stocks.length > MAX_LADDER_MEMBERS) {
    return null
  }
  const stocks: TspLimitUpStock[] = []
  for (const candidate of value.stocks) {
    const stock = parseLimitUpStock(candidate)
    if (stock === null) return null
    stocks.push(stock)
  }
  return { boards, count, stocks }
}

function parseMonitorRule(value: unknown): TspMonitorRule | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  const label = boundedString(value.name, 80)
  const type = boundedString(value.type, 40)
  if (id === null || label === null || type === null || typeof value.enabled !== 'boolean') return null
  const scope = boundedString(value.scope, 40)
  const severity = boundedString(value.severity, 40)
  const symbols = Array.isArray(value.symbols)
    ? value.symbols.slice(0, MAX_RULE_SYMBOLS).flatMap((candidate) => {
        const symbol = fromTspSymbol(candidate)
        return symbol === null ? [] : [symbol]
      })
    : []
  return {
    id,
    label,
    type,
    enabled: value.enabled,
    ...(scope === null ? {} : { scope }),
    ...(severity === null ? {} : { severity }),
    ...(symbols.length === 0 ? {} : { symbols }),
  }
}

const COLLECTION_KEYS = ['items', 'data', 'records', 'rows', 'results'] as const

/** TSP 有的读回裸数组，有的把集合包在一个键下；两种形状都接受，其余视为格式无效。 */
export function pickTspCollection(payload: unknown, key?: string): unknown[] | null {
  if (Array.isArray(payload)) return payload
  if (!isRecord(payload)) return null
  if (key !== undefined) {
    const named = payload[key]
    return Array.isArray(named) ? named : null
  }
  for (const candidate of COLLECTION_KEYS) {
    const collection = payload[candidate]
    if (Array.isArray(collection)) return collection
  }
  return null
}

function collectRecords<T>(items: unknown[], parseRecord: (value: unknown) => T | null, maxRecords: number): TspParseResult<T> {
  const records: T[] = []
  let dropped = 0
  for (const item of items) {
    const record = records.length >= maxRecords ? null : parseRecord(item)
    if (record === null) dropped += 1
    else records.push(record)
  }
  return { records, dropped }
}

function collectionParser<T>(
  parseRecord: (value: unknown) => T | null,
  maxRecords: number,
  key?: string,
): (payload: unknown) => TspParseResult<T> | null {
  return (payload) => {
    const items = pickTspCollection(payload, key)
    return items === null ? null : collectRecords(items, parseRecord, maxRecords)
  }
}

/** `/api/screener/cached-summary` 的 results 是按策略键的映射，展平成每策略一条记录。 */
function parseScreenerCacheSummary(payload: unknown): TspParseResult<TspScreenerCacheEntry> | null {
  if (!isRecord(payload) || !isRecord(payload.results)) return null
  const records: TspScreenerCacheEntry[] = []
  let dropped = 0
  const fallbackAsOf = tradingDate(payload.as_of)
  for (const [strategy, candidate] of Object.entries(payload.results)) {
    const entry = isRecord(candidate) ? candidate : null
    const total = entry === null ? null : boundedInteger(entry.total, 0, 1_000_000)
    if (entry === null || total === null || !SAFE_ID_RE.test(strategy)) {
      dropped += 1
      continue
    }
    const asOf = tradingDate(entry.as_of) ?? fallbackAsOf
    records.push({ strategy, total, ...(asOf === null ? {} : { asOf }) })
  }
  return { records, dropped }
}

/** `/api/rps/rotation` 回的是按交易日的 [名称, 值] 排名矩阵，一列一条记录。 */
function parseRotationMatrix(payload: unknown): TspParseResult<TspRotationColumn> | null {
  if (!isRecord(payload) || !isRecord(payload.columns) || !Array.isArray(payload.dates)) return null
  const records: TspRotationColumn[] = []
  let dropped = 0
  for (const candidate of payload.dates) {
    const date = tradingDate(candidate)
    const column = date === null ? undefined : payload.columns[date]
    if (date === null || !Array.isArray(column)) {
      dropped += 1
      continue
    }
    const ranking: Array<{ name: string; value: number }> = []
    let invalid = 0
    for (const entry of column.slice(0, MAX_ROTATION_ENTRIES)) {
      const name = Array.isArray(entry) ? boundedString(entry[0], 40) : null
      const value = Array.isArray(entry) ? finiteNumber(entry[1]) : null
      if (name === null || value === null) invalid += 1
      else ranking.push({ name, value })
    }
    // 丢弃计数按记录（一列一条）算：整列不可用记 1，只有部分条目非法时按条目计。
    if (ranking.length === 0) dropped += 1
    else {
      records.push({ date, ranking })
      dropped += invalid
    }
  }
  return { records, dropped }
}

/** `/api/monitor-rules/options` 是多组选项对象，展平成 {组, 键, 名称} 记录。 */
function parseMonitorOptions(payload: unknown): TspParseResult<TspMonitorOption> | null {
  if (!isRecord(payload)) return null
  const records: TspMonitorOption[] = []
  let dropped = 0
  let groups = 0
  for (const [group, options] of Object.entries(payload)) {
    if (!Array.isArray(options)) continue
    groups += 1
    for (const option of options) {
      const key = isRecord(option) ? boundedString(option.key, 80) : boundedString(option, 80)
      const label = isRecord(option) ? boundedString(option.label, 80) : key
      if (key === null || label === null) dropped += 1
      else records.push({ group, key, label })
    }
  }
  // 一个选项组都没有的响应不是「空选项」，而是形状不对。
  return groups === 0 ? null : { records, dropped }
}

export type TspReadSpec<T> = {
  /** 上游路径的固定部分；带路径参数的读由服务端在其后追加。 */
  path: string
  source: string
  recordLabel: string
  ttlMs: number
  maxRecords: number
  maxResponseBytes: number
  /** null 表示上游返回形状无效（→ 错误态），空集合是有效的空结果（→ empty）。 */
  parse: (payload: unknown) => TspParseResult<T> | null
}

const KIB = 1024

/** 所有 TSP 读的上游声明：路径、来源标注、缓存 TTL、记录上限与响应体积上限。 */
export const TSP_READS = {
  concepts: {
    path: '/api/ext-data',
    source: TSP_CONCEPTS_SOURCE,
    recordLabel: '概念成分',
    ttlMs: 5 * 60_000,
    maxRecords: 8_000,
    maxResponseBytes: 8_192 * KIB,
    parse: (payload: unknown) => {
      const items = pickTspCollection(payload, 'rows')
      return items === null ? null : parseTspConceptRecords(items)
    },
  },
  daily: {
    path: '/api/kline/daily',
    source: TSP_DAILY_SOURCE,
    recordLabel: '日线',
    ttlMs: 5 * 60_000,
    maxRecords: 2_000,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseDailyBar, 2_000, 'rows'),
  },
  minute: {
    path: '/api/kline/minute',
    source: TSP_MINUTE_SOURCE,
    recordLabel: '分钟',
    ttlMs: 60_000,
    maxRecords: 5_000,
    maxResponseBytes: 4_096 * KIB,
    parse: collectionParser(parseScalarRow, 5_000, 'rows'),
  },
  financials: {
    path: '/api/financials',
    source: TSP_FINANCIALS_SOURCE,
    recordLabel: '财务',
    ttlMs: 30 * 60_000,
    maxRecords: 500,
    maxResponseBytes: 2_048 * KIB,
    parse: collectionParser(parseScalarRow, 500, 'data'),
  },
  screenerStrategies: {
    path: '/api/screener/strategies',
    source: TSP_SCREENER_SOURCE,
    recordLabel: '选股策略',
    ttlMs: 10 * 60_000,
    maxRecords: 200,
    maxResponseBytes: 1_024 * KIB,
    parse: collectionParser(parseScreenerStrategy, 200, 'presets'),
  },
  screenerPresetRun: {
    path: '/api/screener/run_preset',
    source: TSP_SCREENER_SOURCE,
    recordLabel: '选股结果',
    ttlMs: 60_000,
    maxRecords: 2_000,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseScreenerHit, 2_000, 'rows'),
  },
  screenerCustomRun: {
    path: '/api/screener/run',
    source: TSP_SCREENER_SOURCE,
    recordLabel: '选股结果',
    ttlMs: 60_000,
    maxRecords: 2_000,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseScreenerHit, 2_000, 'rows'),
  },
  screenerCacheSummary: {
    path: '/api/screener/cached-summary',
    source: TSP_SCREENER_SOURCE,
    recordLabel: '选股缓存',
    ttlMs: 60_000,
    maxRecords: 500,
    maxResponseBytes: 1_024 * KIB,
    parse: parseScreenerCacheSummary,
  },
  screenerCachedResult: {
    path: '/api/screener/cached-result',
    source: TSP_SCREENER_SOURCE,
    recordLabel: '选股缓存结果',
    ttlMs: 60_000,
    maxRecords: 2_000,
    maxResponseBytes: 8_192 * KIB,
    parse: (payload: unknown) => {
      if (!isRecord(payload)) return null
      const items = pickTspCollection(payload.result, 'rows')
      return items === null ? null : collectRecords(items, parseScreenerHit, 2_000)
    },
  },
  marketSnapshot: {
    path: '/api/screener/market-snapshot',
    source: TSP_MARKET_SNAPSHOT_SOURCE,
    recordLabel: '市场快照',
    ttlMs: 30_000,
    maxRecords: 6_000,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseMarketSnapshotRow, 6_000, 'rows'),
  },
  rotationMatrix: {
    path: '/api/rps/rotation',
    source: TSP_ROTATION_SOURCE,
    recordLabel: '轮动',
    ttlMs: 5 * 60_000,
    maxRecords: 30,
    maxResponseBytes: 4_096 * KIB,
    parse: parseRotationMatrix,
  },
  limitUpLadder: {
    path: '/api/screener/limit-ladder',
    source: TSP_LIMIT_UP_SOURCE,
    recordLabel: '涨停梯队',
    ttlMs: 30_000,
    maxRecords: 50,
    maxResponseBytes: 4_096 * KIB,
    parse: collectionParser(parseLimitUpTier, 50, 'tiers'),
  },
  monitorRules: {
    path: '/api/monitor-rules',
    source: TSP_MONITOR_SOURCE,
    recordLabel: '监控规则',
    ttlMs: 10 * 60_000,
    maxRecords: 500,
    maxResponseBytes: 2_048 * KIB,
    parse: collectionParser(parseMonitorRule, 500, 'rules'),
  },
  monitorRuleOptions: {
    path: '/api/monitor-rules/options',
    source: TSP_MONITOR_SOURCE,
    recordLabel: '监控规则选项',
    ttlMs: 10 * 60_000,
    maxRecords: 1_000,
    maxResponseBytes: 2_048 * KIB,
    parse: parseMonitorOptions,
  },
}

export type TspReadId = keyof typeof TSP_READS

/** 校验 TSP 概念数据集的行；非法记录被丢弃，概念标签拆分后去重。 */
export function parseTspConceptRecords(
  input: unknown,
  conceptField = TSP_CONCEPT_FIELD,
): TspParseResult<TspConceptRecord> {
  if (!Array.isArray(input)) return { records: [], dropped: 1 }
  return collectRecords(input, conceptRecordParser(conceptField), TSP_READS.concepts.maxRecords)
}

export type TspConceptResult = TspResult<TspConceptRecord>

/**
 * 供概念成分面板校验代理返回的 envelope：只接受已规范化的记录（symbol/name/concepts[]），
 * 原始 ext-data 行不算合法信封记录。交易品种代码沿用跨市场判定，港股、美股记录能到达面板，
 * 由面板的 A 股门控显式排除，而不是在这里静默变成错误态。
 */
export function isTspConceptResult(value: unknown): value is TspConceptResult {
  return isTspResult(value, (record) => {
    if (!isRecord(record)) return null
    const symbol = typeof record.symbol === 'string' ? record.symbol.trim().toUpperCase() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const concepts = Array.isArray(record.concepts) ? record.concepts : null
    if (!isStandardInstrumentCode(symbol) || !name || concepts === null || concepts.length === 0) return null
    if (!concepts.every((concept) => typeof concept === 'string' && concept.trim().length > 0)) return null
    return { symbol, name, concepts: concepts as string[] }
  })
}

export type TspRotationResult = TspResult<TspRotationColumn>
export type TspLimitUpResult = TspResult<TspLimitUpTier>

/**
 * 供板块轮动面板校验代理返回的 envelope：只接受已规范化的列（交易日 + 降序排名条目），
 * 原始 `{dates, columns}` 矩阵不算合法信封记录。
 */
export function isTspRotationResult(value: unknown): value is TspRotationResult {
  return isTspResult(value, (record) => {
    if (!isRecord(record)) return null
    const date = tradingDate(record.date)
    if (date === null || !Array.isArray(record.ranking) || record.ranking.length > MAX_ROTATION_ENTRIES) return null
    const ranking: Array<{ name: string; value: number }> = []
    for (const candidate of record.ranking) {
      if (!isRecord(candidate)) return null
      const name = boundedString(candidate.name, 40)
      const entry = finiteNumber(candidate.value)
      if (name === null || entry === null) return null
      ranking.push({ name, value: entry })
    }
    return { date, ranking }
  })
}

/**
 * 供涨停梯队面板校验代理返回的 envelope：成员代码必须是 A 股（沪、深、北）——服务端已按
 * A 股映射，出现别的交易场所说明形状被破坏，按错误态处理而不是静默展示。
 */
export function isTspLimitUpResult(value: unknown): value is TspLimitUpResult {
  return isTspResult(value, (record) => {
    if (!isRecord(record)) return null
    const boards = boundedInteger(record.boards, 1, 100)
    const count = boundedInteger(record.count, 0, 100_000)
    if (boards === null || count === null || !Array.isArray(record.stocks) || record.stocks.length > MAX_LADDER_MEMBERS) {
      return null
    }
    const stocks: TspLimitUpStock[] = []
    for (const candidate of record.stocks) {
      if (!isRecord(candidate)) return null
      const symbol = typeof candidate.symbol === 'string' ? candidate.symbol.trim().toUpperCase() : ''
      const name = boundedString(candidate.name, 40)
      const close = positiveNumber(candidate.close)
      const changePct = finiteNumber(candidate.changePct)
      const memberBoards = boundedInteger(candidate.boards, 1, 100)
      if (!isAShareInstrumentCode(symbol) || name === null || close === null || changePct === null || memberBoards === null) {
        return null
      }
      const status = boundedString(candidate.status, 40)
      const consecutiveLimitUps = boundedInteger(candidate.consecutiveLimitUps, 0, 100)
      stocks.push({
        symbol,
        name,
        close,
        changePct,
        boards: memberBoards,
        ...(status === null ? {} : { status }),
        ...(consecutiveLimitUps === null ? {} : { consecutiveLimitUps }),
      })
    }
    return { boards, count, stocks }
  })
}
