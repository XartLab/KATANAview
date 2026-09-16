// TSP A 股研究读的数据契约：交易品种代码门控、记录解析与每类读的上游声明。
// 本模块是纯的：没有网络层、没有缓存、没有上游地址。网络归 lib/data-management-service.ts，
// 浏览器只访问 app/api/data-management 代理。
//
// 上游路径、查询参数与字段名均对活跃 TSP 实例（Tick Stock Panel 0.2.1，/openapi.json）核实。
// 两类读的行内字段在本机无法核实，按标量行透传并计丢弃数：分钟（本机无分钟数据权限）、
// 财务（本机财务表为空）。复权因子没有独立上游端点，日线同时给出复权价与原始价。
// 需要修正时只改本文件的 TSP_READS 与对应 parse 函数，客户端边界与代理路由不变。
//
// 市场级读（异动、市场环境、主线、复盘、看板、指数）中有三条在本机 0.2.1 实例上未挂路由
// （abnormal/intraday、market-recap/dragon-tiger、market-recap/auction-benchmark），字段按
// 上游源码的返回构造写，容器升级后需真机复验。两处源码与实例不一致的地方两种形状都接受：
// 龙虎榜机构榜键（源码 org / 实例侧曾见 institution）、盘前风向标名单键（items / raw_items）。
// /api/index/daily 在本机实例上只认 limit（传 days 报 422），与源码新版的 days 参数不同。
//
// 个股维度读（关键价位、财务同步状态、维度成分、维度分时、标的检索、批量名称）里只有
// ext-data/{id}/dimension-intraday 在本机 0.2.1 实例上未挂路由，字段按上游源码
// （backend/app/api/ext_data.py 的 _dimension_intraday_compute）的返回构造写，容器升级后需
// 真机复验；其余五条的形状取自活跃实例的真实响应。关键价位的 levels 是按类别分组的对象，
// 批量名称的请求体是裸数组、响应是 {symbol: name} 映射——两处都与其余读的集合形状不同。
//
// 写侧配套的只读（告警历史、自定义信号与字段选项、策略列表/详情/源码、自选与分组、OCR 引擎
// 状态、三个报告库）全部取自活跃实例的真实响应，只有告警记录与自定义信号记录在本机为空，
// 字段按上游写侧的构造写（详见 .scratch/tsp-parity-r2/A3-upstream-shapes.md）。策略列表与
// 策略详情回的是同一个对象，共用一个解析；报告正文是整段 markdown，只挡异常长度不做截断。

import { isTspResult, type TspParseResult, type TspResult } from './tsp-envelope'
import type { MarketUniverse } from './market-data'

export const TSP_CONCEPTS_SOURCE = 'TSP ths-concepts · 低频研究数据'
export const TSP_DAILY_SOURCE = 'TSP 日线 · A 股研究数据'
export const TSP_MINUTE_SOURCE = 'TSP 分钟 · A 股研究数据'
export const TSP_FINANCIALS_SOURCE = 'TSP 财务 · A 股研究数据'
export const TSP_SCREENER_SOURCE = 'TSP 选股 · A 股研究数据'
export const TSP_MARKET_SNAPSHOT_SOURCE = 'TSP 市场快照 · A 股研究数据'
export const TSP_ROTATION_SOURCE = 'TSP RPS 轮动 · A 股研究数据'
export const TSP_LIMIT_UP_SOURCE = 'TSP 涨停梯队 · A 股研究数据'
export const TSP_MONITOR_SOURCE = 'TSP 监控规则 · A 股研究数据'
export const TSP_ABNORMAL_SOURCE = 'TSP 异动 · A 股研究数据'
export const TSP_REGIME_SOURCE = 'TSP 市场环境 · A 股研究数据'
export const TSP_MAINLINE_SOURCE = 'TSP 概念行业主线 · A 股研究数据'
export const TSP_MARKET_RECAP_SOURCE = 'TSP 复盘 · A 股研究数据'
export const TSP_MARKET_OVERVIEW_SOURCE = 'TSP 看板聚合 · A 股研究数据'
export const TSP_INDEX_SOURCE = 'TSP 指数 · A 股研究数据'
export const TSP_STOCK_LEVELS_SOURCE = 'TSP 关键价位 · A 股研究数据'
export const TSP_FINANCIAL_STATUS_SOURCE = 'TSP 财务同步状态 · A 股研究数据'
export const TSP_DIMENSION_SOURCE = 'TSP 维度成分 · A 股研究数据'
export const TSP_INSTRUMENT_SOURCE = 'TSP 标的检索 · A 股研究数据'
export const TSP_ALERT_SOURCE = 'TSP 告警历史 · A 股研究数据'
export const TSP_SIGNAL_SOURCE = 'TSP 自定义信号 · A 股研究数据'
export const TSP_STRATEGY_SOURCE = 'TSP 策略库 · A 股研究数据'
export const TSP_WATCHLIST_SOURCE = 'TSP 自选 · A 股研究数据'
export const TSP_RECAP_REPORT_SOURCE = 'TSP 复盘报告库 · A 股研究数据'
export const TSP_STOCK_REPORT_SOURCE = 'TSP 个股报告库 · A 股研究数据'
export const TSP_FINANCIAL_REPORT_SOURCE = 'TSP 财务报告库 · A 股研究数据'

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
const INTRADAY_TIME_RE = /^\d{2}:\d{2}$/
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/
const MAX_SCALAR_FIELDS = 120
const MAX_ROTATION_ENTRIES = 1_000
const MAX_LADDER_MEMBERS = 500
const MAX_RULE_SYMBOLS = 200
const MAX_NESTED_KEYS = 40
const MAX_ABNORMAL_RULES = 100
const MAX_ABNORMAL_ROWS = 2_000
const MAX_MAINLINE_HIGHLIGHTS = 10
const MAX_MAINLINE_ROWS = 3_000
const MAX_MAINLINE_LEADERS = 50
const MAX_BOARD_ITEMS = 1_000
const MAX_AUCTION_ITEMS = 500
const MAX_OVERVIEW_INDICES = 200
const MAX_LEVEL_GROUPS = 40
const MAX_STOCK_LEVELS = 400
const MAX_FINANCIAL_TABLES = 20
const MAX_DIMENSION_MEMBERS = 10_000
const MAX_INTRADAY_POINTS = 500
const MAX_INSTRUMENT_MATCHES = 50
const MAX_INSTRUMENT_NAMES = 200
const MAX_ALERT_EVENTS = 5_000
/** 毫秒时间戳的合理上界（公元 33658 年）：挡住把秒当毫秒、把纳秒当毫秒的坏记录。 */
const MAX_EPOCH_MS = 1e15
const MAX_CUSTOM_SIGNALS = 500
const MAX_SIGNAL_CONDITIONS = 20
const MAX_SIGNAL_LOOKBACK_DAYS = 1_000
const MAX_SIGNAL_OPTIONS = 500
const MAX_SIGNAL_OPTION_GROUPS = 60
const MAX_STRATEGIES = 300
const MAX_STRATEGY_PARAMS = 60
const MAX_STRATEGY_SIGNALS = 60
const MAX_OCR_CANDIDATES = 500
const MAX_STRATEGY_CHILDREN = 20
const MAX_STRATEGY_CODE_LENGTH = 200_000
const MAX_WATCHLIST_ENTRIES = 2_000
const MAX_WATCHLIST_GROUPS = 100
const MAX_REPORTS = 100
/** 报告正文是整段 markdown：上限只挡异常长度，正常报告（数千至数万字）必须完整留下。 */
const MAX_REPORT_CONTENT = 200_000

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

/**
 * 市场级门控：市场级 TSP 视图（异动、市场环境、主线、龙虎榜、看板、指数）覆盖的是整个 A 股市场，
 * 没有单一交易品种可判，改判工作区的市场范围——`all`（含 A 股）与 `cn` 命中，其余范围一律不命中，
 * 面板据此进入显式「不适用」分支而不是回落 fixture。旧存档无 universe 字段时按 `all` 处理。
 * 与 isAShareInstrumentCode 并列：后者判单个交易品种，本函数判工作区范围，互不影响。
 */
export function marketUniverseIncludesAShares(universe: MarketUniverse | undefined): boolean {
  return universe === undefined || universe === 'all' || universe === 'cn'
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
 * `/api/abnormal/overview` 的三块形状不同：规则（带嵌套 thresholds）、计数与边缘行。
 * 压成一个标量行集合会把 thresholds 与 counts 静默丢掉，因此按子块建判别记录。
 */
export type TspAbnormalOverviewRecord =
  | { section: 'counts'; counts: Record<string, number> }
  | { section: 'rule'; board: string; st: boolean; thresholds: Record<string, Record<string, number>>; note?: string }
  | { section: 'edge'; row: TspScalarRow }

/** 情绪周期段内的主导主线：`/api/regime/phases` 的 top_mainlines 条目。 */
export type TspRegimeMainlineHighlight = {
  member: string
  top5Days?: number
  scoreSum?: number
  maxBoards?: number
  leaderSymbol?: string
}

export type TspRegimePhaseSegment = {
  phase: string
  label?: string
  start: string
  end: string
  days: number
  avgHeight?: number
  avgFirstBoard?: number
  avgGe2?: number
  /** 段内无晋级率样本时上游给 null，此处整体缺席。 */
  avgPromo?: number
  avgSealRate?: number
  topMainlines: TspRegimeMainlineHighlight[]
}

/** `/api/regime/mainline` 的两个集合：每日排行（rows）与窗口内领跑者（leaders）。 */
export type TspMainlineRecord =
  | { section: 'daily'; row: TspScalarRow }
  | { section: 'leader'; leader: TspScalarRow }

/** 龙虎榜三榜：键名取自上游 `_BOARDS`。 */
export const TSP_DRAGON_TIGER_BOARDS = ['all', 'org', 'hot_money'] as const
export type TspDragonTigerBoard = (typeof TSP_DRAGON_TIGER_BOARDS)[number]

export type TspDragonTigerBoardRecord = {
  board: TspDragonTigerBoard
  tradeDate?: string
  stockCount?: number
  count?: number
  stockItems: TspScalarRow[]
  hotMoneyItems: TspScalarRow[]
}

/** 盘前风向标名单：三个收益字段在次日分区未到时为 null，必须与「字段缺席」区分，因此不做可选。 */
export type TspAuctionBenchmarkItem = {
  symbol: string
  name?: string
  ticker?: string
  auctionPct?: number
  tags: string[]
  day0Oc: number | null
  day0Pct: number | null
  d1Pct: number | null
}

/** `/api/overview/market` 是聚合对象：行情采集状态、指数行情、涨跌宽度三个子块形状各异。 */
export type TspMarketOverviewRecord =
  | { block: 'quoteStatus'; quoteStatus: TspScalarRow }
  | { block: 'index'; index: TspScalarRow }
  | { block: 'breadth'; breadth: TspScalarRow }

/** 个股关键价位的方位与强度：11 个类别分组共用同一套取值（实测形状统一）。 */
export const TSP_LEVEL_SIDES = ['support', 'resistance', 'neutral'] as const
export type TspLevelSide = (typeof TSP_LEVEL_SIDES)[number]
export const TSP_LEVEL_STRENGTHS = ['strong', 'medium', 'weak'] as const
export type TspLevelStrength = (typeof TSP_LEVEL_STRENGTHS)[number]

/**
 * `/api/stock-analysis/levels` 的 `levels` 是按类别分组的对象（成交密集区、枢轴、前高前低、
 * 布林、Keltner 短/中/长、ATR 止损、缺口、斐波那契、整数关口共 11 组），不是扁平数组：
 * 每个价位项一条记录，分组键作为 category 留在记录里，否则面板无法按类别显隐价位线。
 */
export type TspStockLevel = {
  category: string
  value: number
  label: string
  type: string
  side: TspLevelSide
  strength: TspLevelStrength
  /** 只有枢轴位带名次；缺席与非法都是 null。 */
  rank: number | null
}

/**
 * `/api/financials/status` 的每表同步状态。记录只收有数据的表——「五表全 0 行」正是
 * 「上游可用但一条都没同步」的空结果语义，未同步的表名由读声明的 warn 透传，不静默丢。
 */
export type TspFinancialTableStatus = { table: string; rows: number; symbols: number; lastSync: string | null }

/** `/api/ext-data/{id}/dimension-intraday` 的等权分时点；停牌分钟的 null 是有效值，不丢点。 */
export type TspDimensionIntradayPoint = { time: string; sector: number | null; market: number | null }

/** `/api/kline/instruments/search` 的命中项（代码 / 名称 / 拼音首字母都能命中）。 */
export type TspInstrumentMatch = { symbol: string; name: string; code: string; assetType: string }

/** `/api/kline/instruments/names` 的响应是 {symbol: name} 映射对象，展平成记录列表。 */
export type TspInstrumentName = { symbol: string; name: string }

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

/**
 * 上游把唯一一条记录放在一个对象键下（`/api/regime/latest` 的 row）：包成一条记录。
 * 键存在但为 null 是有效的空结果（尚无环境数据）；键整体缺席说明响应形状不对。
 */
function singleRecordParser<T>(
  parseRecord: (value: unknown) => T | null,
  key: string,
): (payload: unknown) => TspParseResult<T> | null {
  return (payload) => {
    if (!isRecord(payload) || !(key in payload)) return null
    const candidate = payload[key]
    if (candidate === null) return { records: [], dropped: 0 }
    const record = parseRecord(candidate)
    return record === null ? { records: [], dropped: 1 } : { records: [record], dropped: 0 }
  }
}

/** 复盘类读（龙虎榜、盘前风向标）的上游自述状态。 */
const TSP_UPSTREAM_STATES = ['ok', 'fallback_prev', 'source_unavailable', 'no_data'] as const
type TspUpstreamState = (typeof TSP_UPSTREAM_STATES)[number]

function upstreamState(payload: unknown): TspUpstreamState | null {
  if (!isRecord(payload)) return null
  const state = payload.state
  return typeof state === 'string' && (TSP_UPSTREAM_STATES as readonly string[]).includes(state)
    ? (state as TspUpstreamState)
    : null
}

/**
 * state → 信封注记。`source_unavailable`（未配数据源）与 `no_data`（当日无榜单）都是上游的正常
 * 应答，映射成空结果 + 注记而不是错误；`fallback_prev` 是有效数据但换了日期，必须说清实际日期。
 */
function upstreamStateWarning(payload: unknown): string | null {
  const state = upstreamState(payload)
  if (state === null || state === 'ok') return null
  if (state === 'source_unavailable') return '上游未配置该数据源，本读无数据可给'
  if (state === 'no_data') return '上游当日没有可用数据'
  const record = isRecord(payload) ? payload : {}
  const actual = tradingDate(record.trade_date)
  const requested = tradingDate(record.requested_date)
  const target = requested === null ? '' : `（请求日 ${requested}）`
  return `上游已回退到 ${actual ?? '上一交易日'} 的数据${target}`
}

function numberMap(value: unknown): Record<string, number> | null {
  if (!isRecord(value)) return null
  const map: Record<string, number> = {}
  let keys = 0
  for (const [key, entry] of Object.entries(value)) {
    if (keys >= MAX_NESTED_KEYS || key.length > 64) continue
    const number = finiteNumber(entry)
    if (number === null) continue
    map[key] = number
    keys += 1
  }
  return map
}

/** 异动规则的 `thresholds` 是 {窗口: {up, down}} 两层嵌套，逐层校验后原样保留。 */
function thresholdMap(value: unknown): Record<string, Record<string, number>> {
  if (!isRecord(value)) return {}
  const map: Record<string, Record<string, number>> = {}
  let windows = 0
  for (const [window, thresholds] of Object.entries(value)) {
    if (windows >= MAX_NESTED_KEYS || window.length > 64) continue
    const bounds = numberMap(thresholds)
    if (bounds === null || Object.keys(bounds).length === 0) continue
    map[window] = bounds
    windows += 1
  }
  return map
}

function parseAbnormalOverview(payload: unknown): TspParseResult<TspAbnormalOverviewRecord> | null {
  const rows = pickTspCollection(payload, 'rows')
  if (rows === null || !isRecord(payload)) return null
  const records: TspAbnormalOverviewRecord[] = []
  let dropped = 0

  const counts = numberMap(payload.counts)
  if (counts !== null && Object.keys(counts).length > 0) records.push({ section: 'counts', counts })

  const rules = Array.isArray(payload.rules) ? payload.rules.slice(0, MAX_ABNORMAL_RULES) : []
  for (const candidate of rules) {
    const rule = isRecord(candidate) ? candidate : null
    const board = rule === null ? null : boundedString(rule.board, 40)
    if (rule === null || board === null) {
      dropped += 1
      continue
    }
    const note = boundedString(rule.note, 500)
    records.push({
      section: 'rule',
      board,
      st: rule.st === true,
      thresholds: thresholdMap(rule.thresholds),
      ...(note === null ? {} : { note }),
    })
  }

  // 边缘行的行序是上游按接近度排的，逐行透传不重排。
  const edges = collectRecords(rows, parseScalarRow, MAX_ABNORMAL_ROWS)
  for (const row of edges.records) records.push({ section: 'edge', row })
  return { records, dropped: dropped + edges.dropped }
}

function parseMainlineHighlight(value: unknown): TspRegimeMainlineHighlight | null {
  if (!isRecord(value)) return null
  const member = boundedString(value.member, 60)
  if (member === null) return null
  const top5Days = boundedInteger(value.top5_days, 0, 100_000)
  const scoreSum = finiteNumber(value.score_sum)
  const maxBoards = boundedInteger(value.max_boards, 0, 100)
  const leaderSymbol = fromTspSymbol(value.leader_symbol)
  return {
    member,
    ...(top5Days === null ? {} : { top5Days }),
    ...(scoreSum === null ? {} : { scoreSum }),
    ...(maxBoards === null ? {} : { maxBoards }),
    ...(leaderSymbol === null ? {} : { leaderSymbol }),
  }
}

/**
 * `/api/regime/phases` 的段内 `top_mainlines` 是对象数组，标量行透传会整块丢掉主导主线——
 * 情绪周期视图正是靠它回答「什么阶段走什么主升」，因此按段解析并保留主线列表。
 * 丢弃计数按记录与嵌套条目分别累加（与轮动矩阵一致）。
 */
function parseRegimePhaseSegments(payload: unknown): TspParseResult<TspRegimePhaseSegment> | null {
  const segments = pickTspCollection(payload, 'segments')
  if (segments === null) return null
  const records: TspRegimePhaseSegment[] = []
  let dropped = 0
  for (const candidate of segments) {
    const segment = isRecord(candidate) ? candidate : null
    const phase = segment === null ? null : boundedString(segment.phase, 40)
    const start = segment === null ? null : tradingDate(segment.start)
    const end = segment === null ? null : tradingDate(segment.end)
    const days = segment === null ? null : boundedInteger(segment.days, 1, 100_000)
    if (segment === null || phase === null || start === null || end === null || days === null) {
      dropped += 1
      continue
    }
    const topMainlines: TspRegimeMainlineHighlight[] = []
    const mainlines = Array.isArray(segment.top_mainlines) ? segment.top_mainlines.slice(0, MAX_MAINLINE_HIGHLIGHTS) : []
    for (const entry of mainlines) {
      const highlight = parseMainlineHighlight(entry)
      if (highlight === null) dropped += 1
      else topMainlines.push(highlight)
    }
    const label = boundedString(segment.label, 40)
    const avgHeight = finiteNumber(segment.avg_height)
    const avgFirstBoard = finiteNumber(segment.avg_first_board)
    const avgGe2 = finiteNumber(segment.avg_ge2)
    const avgPromo = finiteNumber(segment.avg_promo)
    const avgSealRate = finiteNumber(segment.avg_seal_rate)
    records.push({
      phase,
      ...(label === null ? {} : { label }),
      start,
      end,
      days,
      ...(avgHeight === null ? {} : { avgHeight }),
      ...(avgFirstBoard === null ? {} : { avgFirstBoard }),
      ...(avgGe2 === null ? {} : { avgGe2 }),
      ...(avgPromo === null ? {} : { avgPromo }),
      ...(avgSealRate === null ? {} : { avgSealRate }),
      topMainlines,
    })
  }
  return { records, dropped }
}

/**
 * `/api/regime/mainline` 同时给出每日排行与窗口内领跑者两个集合，两块都要留下，
 * 因此展平成判别记录。`membership_note` 由读声明的 warn 透传到信封，不在这里丢掉。
 */
function parseMainlineRecords(payload: unknown): TspParseResult<TspMainlineRecord> | null {
  const rows = pickTspCollection(payload, 'rows')
  if (rows === null || !isRecord(payload)) return null
  const daily = collectRecords(rows, parseScalarRow, MAX_MAINLINE_ROWS)
  const records: TspMainlineRecord[] = daily.records.map((row): TspMainlineRecord => ({ section: 'daily', row }))
  let dropped = daily.dropped
  if (Array.isArray(payload.leaders)) {
    const leaders = collectRecords(payload.leaders, parseScalarRow, MAX_MAINLINE_LEADERS)
    for (const leader of leaders.records) records.push({ section: 'leader', leader })
    dropped += leaders.dropped
  }
  return { records, dropped }
}

function mainlineMembershipNote(payload: unknown): string | null {
  return isRecord(payload) ? boundedString(payload.membership_note, 500) : null
}

/** 三榜的键：源码 `_BOARDS` 是 all/org/hot_money；机构榜的 institution 拼写也接受，见文件头注释。 */
const DRAGON_TIGER_BOARD_KEYS: ReadonlyArray<{ board: TspDragonTigerBoard; keys: readonly string[] }> = [
  { board: 'all', keys: ['all'] },
  { board: 'org', keys: ['org', 'institution'] },
  { board: 'hot_money', keys: ['hot_money'] },
]

function parseDragonTigerBoards(payload: unknown): TspParseResult<TspDragonTigerBoardRecord> | null {
  const state = upstreamState(payload)
  if (state === null || !isRecord(payload)) return null
  // source_unavailable / no_data 时上游只回 state，没有数据块：空结果由注记解释原因。
  if (state === 'source_unavailable' || state === 'no_data') return { records: [], dropped: 0 }
  const records: TspDragonTigerBoardRecord[] = []
  let dropped = 0
  for (const { board, keys } of DRAGON_TIGER_BOARD_KEYS) {
    const key = keys.find((candidate) => payload[candidate] !== undefined)
    if (key === undefined) continue
    const value = payload[key]
    if (!isRecord(value)) {
      dropped += 1
      continue
    }
    const stock = collectRecords(Array.isArray(value.stock_items) ? value.stock_items : [], parseScalarRow, MAX_BOARD_ITEMS)
    const hotMoney = collectRecords(
      Array.isArray(value.hot_money_items) ? value.hot_money_items : [],
      parseScalarRow,
      MAX_BOARD_ITEMS,
    )
    const tradeDate = tradingDate(value.trade_date)
    const stockCount = boundedInteger(value.stock_count, 0, 1_000_000)
    const count = boundedInteger(value.count, 0, 1_000_000)
    dropped += stock.dropped + hotMoney.dropped
    records.push({
      board,
      ...(tradeDate === null ? {} : { tradeDate }),
      ...(stockCount === null ? {} : { stockCount }),
      ...(count === null ? {} : { count }),
      stockItems: stock.records,
      hotMoneyItems: hotMoney.records,
    })
  }
  return { records, dropped }
}

function parseAuctionBenchmarkItem(value: unknown): TspAuctionBenchmarkItem | null {
  if (!isRecord(value)) return null
  const symbol = fromTspSymbol(value.thscode) ?? boundedString(value.thscode, 20)
  if (symbol === null) return null
  const name = boundedString(value.name, 40)
  const ticker = boundedString(value.ticker, 40)
  const auctionPct = finiteNumber(value.auction_pct)
  const tags = Array.isArray(value.tags)
    ? value.tags.slice(0, MAX_NESTED_KEYS).flatMap((tag) => {
        const label = boundedString(tag, 40)
        return label === null ? [] : [label]
      })
    : []
  return {
    symbol,
    ...(name === null ? {} : { name }),
    ...(ticker === null ? {} : { ticker }),
    ...(auctionPct === null ? {} : { auctionPct }),
    tags,
    day0Oc: finiteNumber(value.day0_oc),
    day0Pct: finiteNumber(value.day0_pct),
    d1Pct: finiteNumber(value.d1_pct),
  }
}

/** 叠加真实收益后的名单在 items 下，未叠加的原始容器在 raw_items 下；上游按分支给其中一个。 */
function parseAuctionBenchmark(payload: unknown): TspParseResult<TspAuctionBenchmarkItem> | null {
  const state = upstreamState(payload)
  if (state === null || !isRecord(payload)) return null
  if (state === 'source_unavailable' || state === 'no_data') return { records: [], dropped: 0 }
  const items = Array.isArray(payload.items)
    ? payload.items
    : Array.isArray(payload.raw_items)
      ? payload.raw_items
      : null
  return items === null ? null : collectRecords(items, parseAuctionBenchmarkItem, MAX_AUCTION_ITEMS)
}

function parseMarketOverview(payload: unknown): TspParseResult<TspMarketOverviewRecord> | null {
  if (!isRecord(payload) || !Array.isArray(payload.indices)) return null
  const records: TspMarketOverviewRecord[] = []
  let dropped = 0
  if (payload.quote_status !== undefined) {
    const quoteStatus = parseScalarRow(payload.quote_status)
    if (quoteStatus === null) dropped += 1
    else records.push({ block: 'quoteStatus', quoteStatus })
  }
  const indices = collectRecords(payload.indices, parseScalarRow, MAX_OVERVIEW_INDICES)
  for (const index of indices.records) records.push({ block: 'index', index })
  dropped += indices.dropped
  if (payload.breadth !== undefined) {
    const breadth = parseScalarRow(payload.breadth)
    if (breadth === null) dropped += 1
    else records.push({ block: 'breadth', breadth })
  }
  return { records, dropped }
}

function parseStockLevel(category: string, value: unknown): TspStockLevel | null {
  if (!isRecord(value)) return null
  const price = finiteNumber(value.value)
  const label = boundedString(value.label, 80)
  const type = boundedString(value.type, 40)
  const side = TSP_LEVEL_SIDES.find((candidate) => candidate === value.side)
  const strength = TSP_LEVEL_STRENGTHS.find((candidate) => candidate === value.strength)
  if (price === null || label === null || type === null || side === undefined || strength === undefined) return null
  return { category, value: price, label, type, side, strength, rank: boundedInteger(value.rank, 0, 99) }
}

/**
 * 分组对象 → 扁平记录：组序与组内序都保留（面板按类别渲染显隐开关）。
 * `dates` / `series` 是与价位并列的整体元信息，不拆成记录——`series` 里的 null 是指标预热期
 * 的有效值，本 parse 完全不碰它，也就绝不会把预热期当成非法记录计入丢弃数。
 */
export function parseTspStockLevels(
  value: unknown,
  maxRecords = MAX_STOCK_LEVELS,
): TspParseResult<TspStockLevel> | null {
  if (!isRecord(value)) return null
  const records: TspStockLevel[] = []
  let dropped = 0
  let groups = 0
  for (const [key, group] of Object.entries(value)) {
    const category = groups >= MAX_LEVEL_GROUPS ? null : boundedString(key, 40)
    groups += 1
    if (category === null || !Array.isArray(group)) {
      dropped += 1
      continue
    }
    for (const item of group) {
      const level = records.length >= maxRecords ? null : parseStockLevel(category, item)
      if (level === null) dropped += 1
      else records.push(level)
    }
  }
  return { records, dropped }
}

/**
 * 已展平的价位记录（category 自带）：代理把个股分析流的 meta 重新序列化后就是这个形状，
 * 浏览器侧再解码一次时要能原样还原。任一条非法即整段作废——meta 字段的约定是「非法即缺省」。
 */
export function parseTspStockLevelRecords(value: unknown, maxRecords = MAX_STOCK_LEVELS): TspStockLevel[] | null {
  if (!Array.isArray(value) || value.length > maxRecords) return null
  const records: TspStockLevel[] = []
  for (const item of value) {
    const category = isRecord(item) ? boundedString(item.category, 40) : null
    const level = category === null ? null : parseStockLevel(category, item)
    if (level === null) return null
    records.push(level)
  }
  return records
}

/** close / summary / 曲线覆盖天数是整体元信息，信封里只有注记这一个承载位，绝不丢弃。 */
function stockLevelsNote(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const close = finiteNumber(payload.close)
  const days = Array.isArray(payload.dates) ? payload.dates.length : 0
  const notes = [
    close === null ? null : `收盘 ${close}`,
    days === 0 ? null : `指标曲线 ${days} 日`,
    // 摘要列 11 个类别各 2 个价位，比其余读的自述长得多，卡太紧就整段丢了。
    boundedString(payload.summary, 1_000),
  ].filter((note): note is string => note !== null)
  return notes.length === 0 ? null : notes.join(' · ')
}

/**
 * `/api/financials/status`：`available:false` 是「没权限」，`available:true` + 五表 0 行是
 * 「有权限但没同步」——两者都是正常应答，都落空结果，靠注记区分，绝不当错误。
 */
function parseFinancialStatus(payload: unknown): TspParseResult<TspFinancialTableStatus> | null {
  if (!isRecord(payload) || typeof payload.available !== 'boolean') return null
  if (!payload.available) return { records: [], dropped: 0 }
  if (!isRecord(payload.tables)) return null
  const lastSync = isRecord(payload.last_sync) ? payload.last_sync : {}
  const records: TspFinancialTableStatus[] = []
  let dropped = 0
  let tables = 0
  for (const [key, status] of Object.entries(payload.tables)) {
    const table = tables >= MAX_FINANCIAL_TABLES ? null : boundedString(key, 40)
    tables += 1
    const rows = isRecord(status) ? boundedInteger(status.rows, 0, Number.MAX_SAFE_INTEGER) : null
    const symbols = isRecord(status) ? boundedInteger(status.symbols, 0, Number.MAX_SAFE_INTEGER) : null
    if (table === null || rows === null || symbols === null) {
      dropped += 1
      continue
    }
    if (rows === 0) continue
    records.push({ table, rows, symbols, lastSync: boundedString(lastSync[key], 40) })
  }
  return { records, dropped }
}

function financialStatusNote(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  if (payload.available !== true) return '上游未开通财务数据权限'
  const tables = isRecord(payload.tables) ? Object.entries(payload.tables) : []
  const pending = tables
    .filter(([, status]) => !isRecord(status) || boundedInteger(status.rows, 1, Number.MAX_SAFE_INTEGER) === null)
    .map(([table]) => table)
  const notes = [
    pending.length === 0 ? null : `上游尚未同步：${pending.join('、')}`,
    payload.syncing === true ? '上游正在同步' : null,
  ].filter((note): note is string => note !== null)
  return notes.length === 0 ? null : notes.join(' · ')
}

/** 成分行的字段随扩展配置而变，标量透传；symbol 是穿透的锚点，缺了这行没有用。 */
function parseDimensionMember(value: unknown): TspScalarRow | null {
  const row = parseScalarRow(value)
  return row === null || boundedString(row.symbol, 40) === null ? null : row
}

function dimensionMembersNote(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const total = boundedInteger(payload.total, 0, Number.MAX_SAFE_INTEGER)
  const limit = boundedInteger(payload.limit, 1, Number.MAX_SAFE_INTEGER)
  const notes = [
    boundedString(payload.date, 40) === null ? null : `快照日期 ${boundedString(payload.date, 40)}`,
    total === null ? null : `共 ${total} 只`,
    total !== null && limit !== null && total > limit ? `已按上限 ${limit} 截断` : null,
  ].filter((note): note is string => note !== null)
  return notes.length === 0 ? null : notes.join(' · ')
}

function parseDimensionIntradayPoint(value: unknown): TspDimensionIntradayPoint | null {
  if (!isRecord(value)) return null
  if (typeof value.time !== 'string' || !INTRADAY_TIME_RE.test(value.time)) return null
  // 停牌 / 无成交分钟的 null 是有效值：点位保留，只有非数值才当缺失。
  return { time: value.time, sector: finiteNumber(value.sector), market: finiteNumber(value.market) }
}

function parseDimensionIntraday(payload: unknown): TspParseResult<TspDimensionIntradayPoint> | null {
  if (!isRecord(payload) || !Array.isArray(payload.points)) return null
  return collectRecords(payload.points, parseDimensionIntradayPoint, MAX_INTRADAY_POINTS)
}

/**
 * 上游自述状态：`ok` 给出基准口径与成分覆盖，`empty` / `no_data` 说明为什么没有点位
 * （无成分、成分当日无分钟、分钟分区缺失）——都是正常应答，落空结果 + 注记。
 */
function dimensionIntradayNote(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const status = boundedString(payload.status, 40)
  const reason = boundedString(payload.reason, 40)
  const members = boundedInteger(payload.member_count, 0, Number.MAX_SAFE_INTEGER)
  const withMinute = boundedInteger(payload.members_with_minute, 0, Number.MAX_SAFE_INTEGER)
  const notes = [
    status === null || status === 'ok' ? null : `上游未给出分时数据（${[status, reason].filter((part) => part !== null).join(' · ')}）`,
    boundedString(payload.date, 40) === null ? null : `交易日 ${boundedString(payload.date, 40)}`,
    boundedString(payload.basis, 40) === null ? null : `基准 ${boundedString(payload.basis, 40)}`,
    members === null ? null : `成分 ${members} 只${withMinute === null ? '' : `（有分钟数据 ${withMinute} 只）`}`,
  ].filter((note): note is string => note !== null)
  return notes.length === 0 ? null : notes.join(' · ')
}

function parseInstrumentMatch(value: unknown): TspInstrumentMatch | null {
  if (!isRecord(value)) return null
  const symbol = fromTspSymbol(value.symbol)
  const name = boundedString(value.name, 80)
  if (symbol === null || name === null) return null
  return { symbol, name, code: boundedString(value.code, 40) ?? '', assetType: boundedString(value.asset_type, 40) ?? '' }
}

/** 响应是 {symbol: name} 映射：键是代码、值是名称，缺名或非 A 股代码的条目丢弃。 */
function parseInstrumentNames(payload: unknown): TspParseResult<TspInstrumentName> | null {
  if (!isRecord(payload) || !isRecord(payload.names)) return null
  const records: TspInstrumentName[] = []
  let dropped = 0
  for (const [key, value] of Object.entries(payload.names)) {
    const symbol = records.length >= MAX_INSTRUMENT_NAMES ? null : fromTspSymbol(key)
    const name = boundedString(value, 80)
    if (symbol === null || name === null) dropped += 1
    else records.push({ symbol, name })
  }
  return { records, dropped }
}

/**
 * 写侧与报告库读（告警历史、自定义信号、策略、自选、三个报告库）。形状取自活跃实例的真实
 * 响应，见 .scratch/tsp-parity-r2/A3-upstream-shapes.md；只有告警记录与自定义信号记录本机
 * 为空，字段按上游写侧的构造（monitor_rules.py 的 rule_events、signals.py 的 SignalModel）写。
 */

/** `/api/alerts` 的触发记录。ts 是毫秒时间戳，同时是删除单条的路径参数，缺了这条无法操作。 */
export type TspAlertEvent = {
  ts: number
  ruleId: string
  ruleName?: string
  origin?: string
  type?: string
  symbol?: string
  name?: string
  message?: string
  price?: number
  changePct?: number
  severity?: string
}

/** 自定义信号的一个条件；left/right 是字段名或数字字符串，days 是取几日前。 */
export type TspCustomSignalCondition = { left: string; op: string; right: string; leftDays: number; rightDays: number }

export type TspCustomSignal = {
  id: string
  name: string
  kind: string
  enabled: boolean
  conditions: TspCustomSignalCondition[]
}

/** `/api/custom-signals/options` 的字段选项：分组来自 groups[].key，运算符与信号种类各自成组。 */
export type TspSignalFieldOption = { group: string; key: string; label: string }

export type TspStrategyParam = { id: string; label: string; type: string; default?: string | number | boolean }

/** 叠加策略的子策略：id/名称/来源/权重，非叠加策略上游给 null。 */
export type TspStrategyChild = { id: string; name: string; source: string; weight: number }

/**
 * `/api/strategies` 与 `/api/strategies/{id}` 回的是同一个详情对象（上游两处都调
 * `_strategy_detail`），因此列表与详情共用一个解析：身份字段强类型，可编辑的配置块
 * （基础过滤、参数默认值、打分权重）按标量/数值映射透传——它们的键随策略而变。
 */
export type TspStrategyDefinition = {
  id: string
  name: string
  source: string
  executionBackend: string
  description?: string
  version?: string
  tags?: string[]
  assetTypes?: string[]
  timeframes?: string[]
  entrySignals?: string[]
  exitSignals?: string[]
  params?: TspStrategyParam[]
  paramsDefaults?: TspScalarRow
  basicFilter?: TspScalarRow
  scoring?: Record<string, number>
  orderBy?: string
  descending?: boolean
  limit?: number
  maxHoldDays?: number
  stopLoss?: number
  takeProfit?: number
  compositeChildren?: TspStrategyChild[]
}

/** `/api/strategies/{id}/source` 的源码：只展示，不解析、不执行——校验一律交给上游。 */
export type TspStrategySource = { code: string; source: string }

export type TspWatchlistEntry = { symbol: string; name?: string; note?: string; addedAt?: string; groupIds: string[] }
export type TspWatchlistGroup = { id: string; name: string; color?: string }

/** `/api/watchlist/ocr-status`：引擎不可用是正常应答（未装 Tesseract），落空结果 + 注记。 */
export type TspOcrStatus = { provider: string; available: boolean }

export type TspRecapReport = {
  id: string
  asOf: string
  content: string
  focus?: string
  summary?: string
  emotionScore?: number
  emotionLabel?: string
  createdAt?: string
}

export type TspStockReport = {
  id: string
  symbol: string
  content: string
  name?: string
  focus?: string
  summary?: string
  close?: number
  levels?: TspStockLevel[]
  createdAt?: string
}

export type TspFinancialReport = {
  id: string
  symbol: string
  content: string
  name?: string
  focus?: string
  summary?: string
  periods?: number
  createdAt?: string
}

function boundedStringList(value: unknown, maxItems: number, maxLength = 80): string[] {
  return Array.isArray(value)
    ? value.slice(0, maxItems).flatMap((item) => {
        const text = boundedString(item, maxLength)
        return text === null ? [] : [text]
      })
    : []
}

/** 报告正文是整段 markdown（可达数万字）：只挡异常长度，绝不截断——截断会让归档失真。 */
function reportContent(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_REPORT_CONTENT ? value : null
}

/**
 * 告警记录。板块类规则没有 symbol、指数规则的代码同样是六位带后缀，两者都不该丢整条，
 * 因此 symbol 是可选字段：能转成项目内代码就带上，转不了就不带。
 */
function parseAlertEvent(value: unknown): TspAlertEvent | null {
  if (!isRecord(value)) return null
  const ts = boundedInteger(value.ts, 0, MAX_EPOCH_MS)
  const ruleId = boundedString(value.rule_id, 80)
  if (ts === null || ruleId === null) return null
  const ruleName = boundedString(value.rule_name, 120)
  const origin = boundedString(value.source, 40)
  const type = boundedString(value.type, 40)
  const symbol = fromTspSymbol(value.symbol)
  const name = boundedString(value.name, 40)
  const message = boundedString(value.message, 500)
  const price = finiteNumber(value.price)
  const changePct = finiteNumber(value.change_pct)
  const severity = boundedString(value.severity, 20)
  return {
    ts,
    ruleId,
    ...(ruleName === null ? {} : { ruleName }),
    ...(origin === null ? {} : { origin }),
    ...(type === null ? {} : { type }),
    ...(symbol === null ? {} : { symbol }),
    ...(name === null ? {} : { name }),
    ...(message === null ? {} : { message }),
    ...(price === null ? {} : { price }),
    ...(changePct === null ? {} : { changePct }),
    ...(severity === null ? {} : { severity }),
  }
}

function parseCustomSignalCondition(value: unknown): TspCustomSignalCondition | null {
  if (!isRecord(value)) return null
  const left = boundedString(value.left, 80)
  const op = boundedString(value.op, 4)
  const right = boundedString(value.right, 120)
  if (left === null || op === null || right === null) return null
  return {
    left,
    op,
    right,
    leftDays: boundedInteger(value.leftDays, 0, MAX_SIGNAL_LOOKBACK_DAYS) ?? 0,
    rightDays: boundedInteger(value.rightDays, 0, MAX_SIGNAL_LOOKBACK_DAYS) ?? 0,
  }
}

/** 条件为空的信号永远不会命中：上游允许存，但对面板没有意义，按非法记录丢弃并计数。 */
function parseCustomSignal(value: unknown): TspCustomSignal | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  const name = boundedString(value.name, 80)
  const kind = boundedString(value.kind, 20)
  if (id === null || name === null || kind === null || !Array.isArray(value.conditions)) return null
  const conditions = value.conditions
    .slice(0, MAX_SIGNAL_CONDITIONS)
    .flatMap((condition) => {
      const parsed = parseCustomSignalCondition(condition)
      return parsed === null ? [] : [parsed]
    })
  if (conditions.length === 0) return null
  return { id, name, kind, enabled: value.enabled !== false, conditions }
}

/**
 * 字段选项：groups 是「组 → 字段清单」的二层结构，展平后组名留在记录里，否则下拉框无法分组。
 * 只在 fields 里出现、不属于任何组的字段归入 ungrouped——上游的白名单大于分组之和时不丢字段。
 */
function parseSignalFieldOptions(payload: unknown): TspParseResult<TspSignalFieldOption> | null {
  if (!isRecord(payload) || !Array.isArray(payload.groups) || !Array.isArray(payload.fields)) return null
  const records: TspSignalFieldOption[] = []
  const seen = new Set<string>()
  let dropped = 0
  for (const candidate of payload.groups.slice(0, MAX_SIGNAL_OPTION_GROUPS)) {
    const group = isRecord(candidate) ? boundedString(candidate.key, 40) : null
    if (group === null || !Array.isArray(candidate.fields)) {
      dropped += 1
      continue
    }
    for (const field of candidate.fields) {
      const key = isRecord(field) ? boundedString(field.key, 80) : null
      if (key === null) {
        dropped += 1
        continue
      }
      seen.add(key)
      records.push({ group, key, label: boundedString(field.label, 80) ?? key })
    }
  }
  for (const field of payload.fields.slice(0, MAX_SIGNAL_OPTIONS)) {
    const key = isRecord(field) ? boundedString(field.key, 80) : null
    if (key === null) dropped += 1
    else if (!seen.has(key)) records.push({ group: 'ungrouped', key, label: boundedString(field.label, 80) ?? key })
  }
  for (const [group, values] of [
    ['operators', payload.operators],
    ['kinds', payload.kinds],
  ] as const) {
    if (!Array.isArray(values)) continue
    for (const option of values.slice(0, MAX_SIGNAL_OPTIONS)) {
      const key = isRecord(option) ? boundedString(option.key, 40) : boundedString(option, 40)
      if (key === null) dropped += 1
      else records.push({ group, key, label: (isRecord(option) ? boundedString(option.label, 80) : key) ?? key })
    }
  }
  return { records, dropped }
}

/** 信号回看上限是整体元信息（表单据此限制 days 输入），不拆成记录。 */
function signalOptionsNote(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const maxDays = boundedInteger(payload.maxDays, 1, 1_000)
  return maxDays === null ? null : `信号条件最多回看 ${maxDays} 日`
}

function parseStrategyParam(value: unknown): TspStrategyParam | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  if (id === null) return null
  const preset = value.default
  const scalar =
    typeof preset === 'boolean' || (typeof preset === 'number' && Number.isFinite(preset))
      ? preset
      : boundedString(preset, 200)
  return {
    id,
    label: boundedString(value.label, 80) ?? id,
    type: boundedString(value.type, 40) ?? 'string',
    ...(scalar === null ? {} : { default: scalar }),
  }
}

function parseStrategyChild(value: unknown): TspStrategyChild | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  if (id === null) return null
  return {
    id,
    name: boundedString(value.name, 80) ?? id,
    source: boundedString(value.source, 40) ?? 'unknown',
    weight: finiteNumber(value.weight) ?? 1,
  }
}

function parseStrategyDefinition(value: unknown): TspStrategyDefinition | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' && SAFE_ID_RE.test(value.id) ? value.id : null
  const name = boundedString(value.name, 80)
  const source = boundedString(value.source, 40)
  const executionBackend = boundedString(value.execution_backend, 40)
  if (id === null || name === null || source === null || executionBackend === null) return null
  const description = boundedString(value.description, 500)
  const version = boundedString(value.version, 40)
  const tags = boundedStringList(value.tags, 20, 40)
  const assetTypes = boundedStringList(value.asset_types, 10, 40)
  const timeframes = boundedStringList(value.timeframes, 10, 40)
  const entrySignals = boundedStringList(value.entry_signals, MAX_STRATEGY_SIGNALS)
  const exitSignals = boundedStringList(value.exit_signals, MAX_STRATEGY_SIGNALS)
  const params = Array.isArray(value.params)
    ? value.params.slice(0, MAX_STRATEGY_PARAMS).flatMap((param) => {
        const parsed = parseStrategyParam(param)
        return parsed === null ? [] : [parsed]
      })
    : []
  const paramsDefaults = parseScalarRow(value.params_defaults)
  const basicFilter = parseScalarRow(value.basic_filter)
  const scoring = numberMap(value.scoring)
  const orderBy = boundedString(value.order_by, 80)
  const limit = boundedInteger(value.limit, 1, 10_000)
  const maxHoldDays = boundedInteger(value.max_hold_days, 0, 10_000)
  const stopLoss = finiteNumber(value.stop_loss)
  const takeProfit = finiteNumber(value.take_profit)
  const children = Array.isArray(value.composite_children)
    ? value.composite_children.slice(0, MAX_STRATEGY_CHILDREN).flatMap((child) => {
        const parsed = parseStrategyChild(child)
        return parsed === null ? [] : [parsed]
      })
    : []
  return {
    id,
    name,
    source,
    executionBackend,
    ...(description === null ? {} : { description }),
    ...(version === null ? {} : { version }),
    ...(tags.length === 0 ? {} : { tags }),
    ...(assetTypes.length === 0 ? {} : { assetTypes }),
    ...(timeframes.length === 0 ? {} : { timeframes }),
    ...(entrySignals.length === 0 ? {} : { entrySignals }),
    ...(exitSignals.length === 0 ? {} : { exitSignals }),
    ...(params.length === 0 ? {} : { params }),
    ...(paramsDefaults === null ? {} : { paramsDefaults }),
    ...(basicFilter === null ? {} : { basicFilter }),
    ...(scoring === null ? {} : { scoring }),
    ...(orderBy === null ? {} : { orderBy }),
    ...(typeof value.descending === 'boolean' ? { descending: value.descending } : {}),
    ...(limit === null ? {} : { limit }),
    ...(maxHoldDays === null ? {} : { maxHoldDays }),
    ...(stopLoss === null ? {} : { stopLoss }),
    ...(takeProfit === null ? {} : { takeProfit }),
    ...(children.length === 0 ? {} : { compositeChildren: children }),
  }
}

/**
 * `/api/strategies` 的 load_errors 是「有几个策略文件加载失败」——策略列表本身是好的，
 * 但少了东西。它不是记录也不是丢弃计数，只有注记这一个承载位，绝不静默丢掉。
 */
function strategyLoadErrorsNote(payload: unknown): string | null {
  if (!isRecord(payload) || !Array.isArray(payload.load_errors) || payload.load_errors.length === 0) return null
  return `上游有 ${payload.load_errors.length} 个策略文件加载失败`
}

/** 空源码（上游文件为空）是有效的空结果，不是错误：面板显示「无源码」而不是故障。 */
function parseStrategySource(payload: unknown): TspParseResult<TspStrategySource> | null {
  if (!isRecord(payload) || typeof payload.code !== 'string') return null
  const source = boundedString(payload.source, 40) ?? 'unknown'
  if (payload.code.length === 0) return { records: [], dropped: 0 }
  if (payload.code.length > MAX_STRATEGY_CODE_LENGTH) return { records: [], dropped: 1 }
  return { records: [{ code: payload.code, source }], dropped: 0 }
}

function parseWatchlistEntry(value: unknown): TspWatchlistEntry | null {
  if (!isRecord(value)) return null
  const symbol = fromTspSymbol(value.symbol)
  if (symbol === null) return null
  const name = boundedString(value.name, 40)
  const note = boundedString(value.note, 500)
  const addedAt = boundedString(value.added_at, 40)
  return {
    symbol,
    ...(name === null ? {} : { name }),
    ...(note === null ? {} : { note }),
    ...(addedAt === null ? {} : { addedAt }),
    groupIds: boundedStringList(value.group_ids, MAX_WATCHLIST_GROUPS, 80),
  }
}

/** `/api/watchlist/import-image` 的识别候选：匹配不上的代码同样保留，用户要看到漏了什么。 */
export type TspOcrCandidate = {
  code: string
  symbol: string | null
  name: string | null
  matched: boolean
  alreadyInWatchlist: boolean
}

export type TspOcrImport = {
  provider: string
  codes: string[]
  candidates: TspOcrCandidate[]
  matchedCount: number
  unmatchedCount: number
}

function parseOcrCandidate(value: unknown): TspOcrCandidate | null {
  if (!isRecord(value)) return null
  const code = boundedString(value.code, 20)
  if (code === null || typeof value.matched !== 'boolean') return null
  return {
    code,
    symbol: fromTspSymbol(value.symbol),
    name: boundedString(value.name, 40),
    matched: value.matched,
    alreadyInWatchlist: value.already_in_watchlist === true,
  }
}

/**
 * 识别结果的校验：上游已剔除 raw_text（可能很长），这里只留候选与计数。形状不对返回 null，
 * 由调用方转成脱敏错误——上游的内部异常文案绝不回传浏览器。
 */
export function parseTspOcrImport(payload: unknown): TspOcrImport | null {
  if (!isRecord(payload) || !Array.isArray(payload.candidates) || !Array.isArray(payload.codes)) return null
  const provider = boundedString(payload.provider, 40)
  if (provider === null) return null
  const candidates = payload.candidates.slice(0, MAX_OCR_CANDIDATES).flatMap((candidate) => {
    const parsed = parseOcrCandidate(candidate)
    return parsed === null ? [] : [parsed]
  })
  return {
    provider,
    codes: boundedStringList(payload.codes, MAX_OCR_CANDIDATES, 20),
    candidates,
    matchedCount: boundedInteger(payload.matched_count, 0, MAX_OCR_CANDIDATES) ?? candidates.filter((c) => c.matched).length,
    unmatchedCount:
      boundedInteger(payload.unmatched_count, 0, MAX_OCR_CANDIDATES) ?? candidates.filter((c) => !c.matched).length,
  }
}

function parseWatchlistGroup(value: unknown): TspWatchlistGroup | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  const name = boundedString(value.name, 80)
  if (id === null || name === null) return null
  const color = boundedString(value.color, 40)
  return { id, name, ...(color === null ? {} : { color }) }
}

/** OCR 引擎未安装时 available:false —— 上游可用但能力缺席，落空结果 + 注记，不是错误。 */
function parseOcrStatus(payload: unknown): TspParseResult<TspOcrStatus> | null {
  if (!isRecord(payload) || typeof payload.available !== 'boolean') return null
  const provider = boundedString(payload.provider, 40)
  if (provider === null) return null
  return payload.available ? { records: [{ provider, available: true }], dropped: 0 } : { records: [], dropped: 0 }
}

function ocrStatusNote(payload: unknown): string | null {
  if (!isRecord(payload) || payload.available !== false) return null
  const provider = boundedString(payload.provider, 40) ?? '未知'
  return `OCR 引擎「${provider}」不可用，自选截图导入暂不可用`
}

function parseRecapReport(value: unknown): TspRecapReport | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  const asOf = tradingDate(value.as_of)
  const content = reportContent(value.content)
  if (id === null || asOf === null || content === null) return null
  const focus = boundedString(value.focus, 500)
  const summary = boundedString(value.summary, 1_000)
  const emotionScore = boundedInteger(value.emotion_score, 0, 100)
  const emotionLabel = boundedString(value.emotion_label, 20)
  const createdAt = boundedString(value.created_at, 40)
  return {
    id,
    asOf,
    content,
    ...(focus === null ? {} : { focus }),
    ...(summary === null ? {} : { summary }),
    ...(emotionScore === null ? {} : { emotionScore }),
    ...(emotionLabel === null ? {} : { emotionLabel }),
    ...(createdAt === null ? {} : { createdAt }),
  }
}

function parseStockReport(value: unknown): TspStockReport | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  const symbol = fromTspSymbol(value.symbol)
  const content = reportContent(value.content)
  if (id === null || symbol === null || content === null) return null
  const name = boundedString(value.name, 40)
  const focus = boundedString(value.focus, 500)
  const summary = boundedString(value.summary, 1_000)
  const close = positiveNumber(value.close)
  // 报告里的关键价位与 /api/stock-analysis/levels 同形：解析失败只丢这一块，不丢整条报告。
  const levels = value.levels === undefined || value.levels === null ? null : parseTspStockLevels(value.levels)
  const createdAt = boundedString(value.created_at, 40)
  return {
    id,
    symbol,
    content,
    ...(name === null ? {} : { name }),
    ...(focus === null ? {} : { focus }),
    ...(summary === null ? {} : { summary }),
    ...(close === null ? {} : { close }),
    ...(levels === null || levels.records.length === 0 ? {} : { levels: levels.records }),
    ...(createdAt === null ? {} : { createdAt }),
  }
}

function parseFinancialReport(value: unknown): TspFinancialReport | null {
  if (!isRecord(value)) return null
  const id = boundedString(value.id, 80)
  const symbol = fromTspSymbol(value.symbol)
  const content = reportContent(value.content)
  if (id === null || symbol === null || content === null) return null
  const name = boundedString(value.name, 40)
  const focus = boundedString(value.focus, 500)
  const summary = boundedString(value.summary, 1_000)
  const periods = boundedInteger(value.periods, 0, 1_000_000)
  const createdAt = boundedString(value.created_at, 40)
  return {
    id,
    symbol,
    content,
    ...(name === null ? {} : { name }),
    ...(focus === null ? {} : { focus }),
    ...(summary === null ? {} : { summary }),
    ...(periods === null ? {} : { periods }),
    ...(createdAt === null ? {} : { createdAt }),
  }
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
  /**
   * 可选的信封注记：上游对本次数据的自述（复盘类读的 state、主线的成分口径），
   * 与丢弃计数无关，由服务端并入信封的 warning，绝不丢弃。
   */
  warn?: (payload: unknown) => string | null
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
  abnormalIntraday: {
    path: '/api/abnormal/intraday',
    source: TSP_ABNORMAL_SOURCE,
    recordLabel: '盘中异动',
    ttlMs: 30_000,
    maxRecords: 2_000,
    maxResponseBytes: 4_096 * KIB,
    // 行序 = 信号优先级（涨停 > 炸板 > 翘板 > 跌停 > 新高 > 新低 > 放量），透传不重排。
    parse: collectionParser(parseScalarRow, 2_000, 'rows'),
  },
  abnormalOverview: {
    path: '/api/abnormal/overview',
    source: TSP_ABNORMAL_SOURCE,
    recordLabel: '异动总览',
    ttlMs: 60_000,
    maxRecords: 2_000,
    maxResponseBytes: 4_096 * KIB,
    parse: parseAbnormalOverview,
  },
  regimeLatest: {
    path: '/api/regime/latest',
    source: TSP_REGIME_SOURCE,
    recordLabel: '市场环境',
    ttlMs: 60_000,
    maxRecords: 1,
    maxResponseBytes: 256 * KIB,
    parse: singleRecordParser(parseScalarRow, 'row'),
  },
  regimeHistory: {
    path: '/api/regime/history',
    source: TSP_REGIME_SOURCE,
    recordLabel: '市场环境历史',
    ttlMs: 5 * 60_000,
    maxRecords: 1_000,
    maxResponseBytes: 4_096 * KIB,
    parse: collectionParser(parseScalarRow, 1_000, 'rows'),
  },
  regimeStates: {
    path: '/api/regime/states',
    source: TSP_REGIME_SOURCE,
    recordLabel: '环境状态分布',
    ttlMs: 5 * 60_000,
    maxRecords: 50,
    maxResponseBytes: 256 * KIB,
    // 集合键是 distribution，不是 rows。
    parse: collectionParser(parseScalarRow, 50, 'distribution'),
  },
  regimePhases: {
    path: '/api/regime/phases',
    source: TSP_REGIME_SOURCE,
    recordLabel: '情绪周期阶段',
    ttlMs: 10 * 60_000,
    maxRecords: 500,
    maxResponseBytes: 2_048 * KIB,
    parse: parseRegimePhaseSegments,
  },
  regimeMainline: {
    path: '/api/regime/mainline',
    source: TSP_MAINLINE_SOURCE,
    recordLabel: '主线',
    ttlMs: 5 * 60_000,
    maxRecords: 3_000,
    maxResponseBytes: 4_096 * KIB,
    parse: parseMainlineRecords,
    warn: mainlineMembershipNote,
  },
  dragonTiger: {
    path: '/api/market-recap/dragon-tiger',
    source: TSP_MARKET_RECAP_SOURCE,
    recordLabel: '龙虎榜',
    ttlMs: 10 * 60_000,
    maxRecords: 3,
    maxResponseBytes: 4_096 * KIB,
    parse: parseDragonTigerBoards,
    warn: upstreamStateWarning,
  },
  auctionBenchmark: {
    path: '/api/market-recap/auction-benchmark',
    source: TSP_MARKET_RECAP_SOURCE,
    recordLabel: '盘前风向标',
    ttlMs: 5 * 60_000,
    maxRecords: 500,
    maxResponseBytes: 2_048 * KIB,
    parse: parseAuctionBenchmark,
    warn: upstreamStateWarning,
  },
  marketOverview: {
    path: '/api/overview/market',
    source: TSP_MARKET_OVERVIEW_SOURCE,
    recordLabel: '看板聚合',
    ttlMs: 30_000,
    maxRecords: 300,
    maxResponseBytes: 2_048 * KIB,
    parse: parseMarketOverview,
  },
  intradayIndices: {
    path: '/api/intraday/indices',
    source: TSP_INDEX_SOURCE,
    recordLabel: '指数行情',
    ttlMs: 15_000,
    maxRecords: 1_000,
    maxResponseBytes: 2_048 * KIB,
    // 行内 name 可能为 null：标量透传只丢该字段，绝不丢整行。
    parse: collectionParser(parseScalarRow, 1_000, 'rows'),
  },
  indexDaily: {
    path: '/api/index/daily',
    source: TSP_INDEX_SOURCE,
    recordLabel: '指数日线',
    ttlMs: 5 * 60_000,
    maxRecords: 2_000,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseDailyBar, 2_000, 'rows'),
  },
  indexMinute: {
    path: '/api/index/minute',
    source: TSP_INDEX_SOURCE,
    recordLabel: '指数分钟',
    ttlMs: 60_000,
    maxRecords: 5_000,
    maxResponseBytes: 4_096 * KIB,
    // 非交易日上游回 rows: [] + source: "none"，那是有效的空结果，不是错误。
    parse: collectionParser(parseScalarRow, 5_000, 'rows'),
  },
  // 个股维度只读：关键价位、财务同步状态、维度成分穿透与分时、标的检索与批量名称。
  stockLevels: {
    path: '/api/stock-analysis/levels',
    source: TSP_STOCK_LEVELS_SOURCE,
    recordLabel: '关键价位',
    ttlMs: 5 * 60_000,
    maxRecords: MAX_STOCK_LEVELS,
    maxResponseBytes: 2_048 * KIB,
    parse: (payload: unknown) => (isRecord(payload) ? parseTspStockLevels(payload.levels) : null),
    warn: stockLevelsNote,
  },
  financialStatus: {
    path: '/api/financials/status',
    source: TSP_FINANCIAL_STATUS_SOURCE,
    recordLabel: '财务同步状态',
    ttlMs: 60_000,
    maxRecords: MAX_FINANCIAL_TABLES,
    maxResponseBytes: 256 * KIB,
    parse: parseFinancialStatus,
    warn: financialStatusNote,
  },
  dimensionMembers: {
    path: '/api/ext-data',
    source: TSP_DIMENSION_SOURCE,
    recordLabel: '维度成分',
    ttlMs: 5 * 60_000,
    maxRecords: MAX_DIMENSION_MEMBERS,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseDimensionMember, MAX_DIMENSION_MEMBERS, 'rows'),
    warn: dimensionMembersNote,
  },
  dimensionIntraday: {
    path: '/api/ext-data',
    source: TSP_DIMENSION_SOURCE,
    recordLabel: '维度分时',
    ttlMs: 60_000,
    maxRecords: MAX_INTRADAY_POINTS,
    maxResponseBytes: 2_048 * KIB,
    parse: parseDimensionIntraday,
    warn: dimensionIntradayNote,
  },
  instrumentSearch: {
    path: '/api/kline/instruments/search',
    source: TSP_INSTRUMENT_SOURCE,
    recordLabel: '标的检索',
    ttlMs: 5 * 60_000,
    maxRecords: MAX_INSTRUMENT_MATCHES,
    maxResponseBytes: 256 * KIB,
    // 集合键是 results；无匹配上游回 results: []，那是有效的空结果。
    parse: collectionParser(parseInstrumentMatch, MAX_INSTRUMENT_MATCHES, 'results'),
  },
  instrumentNames: {
    path: '/api/kline/instruments/names',
    source: TSP_INSTRUMENT_SOURCE,
    recordLabel: '标的名称',
    ttlMs: 30 * 60_000,
    maxRecords: MAX_INSTRUMENT_NAMES,
    maxResponseBytes: 256 * KIB,
    parse: parseInstrumentNames,
  },
  // 写侧配套的只读：告警历史、自定义信号、策略库、自选与三个报告库。
  alerts: {
    path: '/api/alerts',
    source: TSP_ALERT_SOURCE,
    recordLabel: '告警',
    // 告警是「刚刚发生了什么」，缓存久了就成了假的静默期。
    ttlMs: 15_000,
    maxRecords: MAX_ALERT_EVENTS,
    maxResponseBytes: 4_096 * KIB,
    parse: collectionParser(parseAlertEvent, MAX_ALERT_EVENTS, 'alerts'),
  },
  customSignals: {
    path: '/api/custom-signals',
    source: TSP_SIGNAL_SOURCE,
    recordLabel: '自定义信号',
    ttlMs: 60_000,
    maxRecords: MAX_CUSTOM_SIGNALS,
    maxResponseBytes: 2_048 * KIB,
    parse: collectionParser(parseCustomSignal, MAX_CUSTOM_SIGNALS, 'signals'),
  },
  customSignalOptions: {
    path: '/api/custom-signals/options',
    source: TSP_SIGNAL_SOURCE,
    recordLabel: '信号字段选项',
    ttlMs: 10 * 60_000,
    maxRecords: MAX_SIGNAL_OPTIONS,
    maxResponseBytes: 1_024 * KIB,
    parse: parseSignalFieldOptions,
    warn: signalOptionsNote,
  },
  strategies: {
    path: '/api/strategies',
    source: TSP_STRATEGY_SOURCE,
    recordLabel: '策略',
    ttlMs: 5 * 60_000,
    maxRecords: MAX_STRATEGIES,
    maxResponseBytes: 4_096 * KIB,
    parse: collectionParser(parseStrategyDefinition, MAX_STRATEGIES, 'strategies'),
    warn: strategyLoadErrorsNote,
  },
  strategyDetail: {
    path: '/api/strategies',
    source: TSP_STRATEGY_SOURCE,
    recordLabel: '策略详情',
    ttlMs: 60_000,
    maxRecords: 1,
    maxResponseBytes: 1_024 * KIB,
    // 详情端点回的就是列表里的那个对象（上游两处同一个构造），因此共用解析。
    parse: (payload: unknown) => {
      const strategy = parseStrategyDefinition(payload)
      return strategy === null ? null : { records: [strategy], dropped: 0 }
    },
  },
  strategySource: {
    path: '/api/strategies',
    source: TSP_STRATEGY_SOURCE,
    recordLabel: '策略源码',
    ttlMs: 60_000,
    maxRecords: 1,
    maxResponseBytes: 1_024 * KIB,
    parse: parseStrategySource,
  },
  watchlist: {
    path: '/api/watchlist',
    source: TSP_WATCHLIST_SOURCE,
    recordLabel: '自选',
    ttlMs: 30_000,
    maxRecords: MAX_WATCHLIST_ENTRIES,
    maxResponseBytes: 2_048 * KIB,
    parse: collectionParser(parseWatchlistEntry, MAX_WATCHLIST_ENTRIES, 'symbols'),
  },
  watchlistEnriched: {
    path: '/api/watchlist/enriched',
    source: TSP_WATCHLIST_SOURCE,
    recordLabel: '自选行情',
    ttlMs: 15_000,
    maxRecords: MAX_WATCHLIST_ENTRIES,
    maxResponseBytes: 8_192 * KIB,
    // 列集合随指标流水线而变（本机 58 列），标量透传不锁死列名。
    parse: collectionParser(parseScalarRow, MAX_WATCHLIST_ENTRIES, 'rows'),
  },
  watchlistGroups: {
    path: '/api/watchlist/groups',
    source: TSP_WATCHLIST_SOURCE,
    recordLabel: '自选分组',
    ttlMs: 60_000,
    maxRecords: MAX_WATCHLIST_GROUPS,
    maxResponseBytes: 256 * KIB,
    parse: collectionParser(parseWatchlistGroup, MAX_WATCHLIST_GROUPS, 'groups'),
  },
  watchlistOcrStatus: {
    path: '/api/watchlist/ocr-status',
    source: TSP_WATCHLIST_SOURCE,
    recordLabel: 'OCR 引擎状态',
    ttlMs: 5 * 60_000,
    maxRecords: 1,
    maxResponseBytes: 64 * KIB,
    parse: parseOcrStatus,
    warn: ocrStatusNote,
  },
  recapReports: {
    path: '/api/market-recap/reports',
    source: TSP_RECAP_REPORT_SOURCE,
    recordLabel: '复盘报告',
    ttlMs: 60_000,
    maxRecords: MAX_REPORTS,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseRecapReport, MAX_REPORTS, 'reports'),
  },
  stockReports: {
    path: '/api/stock-analysis/reports',
    source: TSP_STOCK_REPORT_SOURCE,
    recordLabel: '个股报告',
    ttlMs: 60_000,
    maxRecords: MAX_REPORTS,
    maxResponseBytes: 8_192 * KIB,
    parse: collectionParser(parseStockReport, MAX_REPORTS, 'reports'),
  },
  financialReports: {
    path: '/api/financials/reports',
    source: TSP_FINANCIAL_REPORT_SOURCE,
    recordLabel: '财务报告',
    ttlMs: 60_000,
    maxRecords: MAX_REPORTS,
    maxResponseBytes: 8_192 * KIB,
    // 无财务能力时上游回 {"reports": []}，那是「没权限」的空结果，不是错误。
    parse: collectionParser(parseFinancialReport, MAX_REPORTS, 'reports'),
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
