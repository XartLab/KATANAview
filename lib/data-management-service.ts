import {
  canonicalEndpointUrl,
  dataClearConfirmation,
  parseDataAction,
  sanitizePreferences,
  toUpstreamAction,
  type DataAction,
  type DataCapabilities,
  type DataManagementClient,
  type DataMetric,
  type DataCapability,
  type DataCapabilityMatrix,
  type DataCapabilitySource,
  type DataExtensions,
  type DataOverview,
  type DataPreferences,
  type DataSchemaField,
  type DataSchemaTable,
  type DataStatus,
  type EndpointRegistry,
  type IntradayStatus,
  type JsonRecord,
  type PipelineJob,
  type QuoteInterval,
  type PipelineJobs,
  type RegisteredEndpoint,
  type TspDailyQuery,
  type TspAlertQuery,
  type TspFinancialQuery,
  type TspLimitUpQuery,
  type TspMinuteQuery,
  type TspRotationQuery,
  type TspScreenerCustomQuery,
  type TspScreenerPresetQuery,
  type TspStrategyListQuery,
  type TspAbnormalIntradayQuery,
  type TspAbnormalOverviewQuery,
  type TspRegimeHistoryQuery,
  type TspRegimeStatesQuery,
  type TspRegimePhaseQuery,
  type TspMainlineQuery,
  type TspRecapQuery,
  type TspMarketOverviewQuery,
  type TspIndexQuotesQuery,
  type TspIndexDailyQuery,
  type TspIndexMinuteQuery,
  type TspRotationAnalysisQuery,
  type TspStockLevelsQuery,
  type TspDimensionMembersQuery,
  type TspDimensionIntradayQuery,
  type TspInstrumentSearchQuery,
  type TspInstrumentNamesQuery,
  type TspStrategyQuery,
  type TspStrategyDetailQuery,
  type TspStrategyBuildQuery,
  type TspWatchlistImage,
  type TspRecapAnalysisQuery,
  type TspStockAnalysisQuery,
  type TspFinancialAnalysisQuery,
} from './data-management'
import { makeTspErrorResult, makeTspResult, type TspResult } from './tsp-envelope'
import {
  parseTspConceptRecords,
  parseTspOcrImport,
  pickTspCollection,
  toTspSymbol,
  TSP_CONCEPT_DATASET_ID,
  TSP_CONCEPT_FIELD,
  TSP_FINANCIAL_TABLES,
  TSP_LADDER_DIRECTIONS,
  TSP_READS,
  TSP_SECTOR_KINDS,
  type TspAbnormalOverviewRecord,
  type TspAlertEvent,
  type TspAuctionBenchmarkItem,
  type TspConceptRecord,
  type TspCustomSignal,
  type TspDailyBar,
  type TspDimensionIntradayPoint,
  type TspDragonTigerBoardRecord,
  type TspFinancialReport,
  type TspFinancialTableStatus,
  type TspInstrumentMatch,
  type TspInstrumentName,
  type TspLimitUpTier,
  type TspMainlineRecord,
  type TspMarketOverviewRecord,
  type TspMarketSnapshotRow,
  type TspMonitorOption,
  type TspMonitorRule,
  type TspOcrImport,
  type TspOcrStatus,
  type TspReadSpec,
  type TspRecapReport,
  type TspRegimePhaseSegment,
  type TspRotationColumn,
  type TspScalarRow,
  type TspScreenerCacheEntry,
  type TspScreenerHit,
  type TspScreenerStrategy,
  type TspSignalFieldOption,
  type TspStockLevel,
  type TspStockReport,
  type TspStrategyDefinition,
  type TspStrategySource,
  type TspWatchlistEntry,
  type TspWatchlistGroup,
} from './tsp-market-flow'
import { TSP_ALERT_STREAM_PATH } from './tsp-monitor-alerts'
import {
  decodeTspAnalysisStream,
  TSP_FINANCIAL_ANALYSIS,
  TSP_RECAP_ANALYSIS,
  TSP_ROTATION_ANALYSIS,
  TSP_STOCK_ANALYSIS,
  TSP_STRATEGY_BUILD,
  withTspAnalysisProvenance,
  type TspAnalysisEvent,
  type TspAnalysisProvenance,
  type TspAnalysisStream,
  type TspFinancialAnalysisFields,
  type TspRecapAnalysisFields,
  type TspRotationAnalysisFields,
  type TspStockAnalysisFields,
  type TspStrategyBuildFields,
} from './tsp-rotation-analysis'

const MAX_DIMENSION_PARAM_LENGTH = 100
const MAX_SEARCH_KEYWORD_LENGTH = 50
const MAX_NAME_LOOKUP_SYMBOLS = 200
const CONTROL_CHAR_RE = /[\u0000-\u001f]/
const DEFAULT_UPSTREAM_URL = 'http://127.0.0.1:3018'
const UPSTREAM_TIMEOUT_MS = 8_000
const MAX_RESPONSE_BYTES = 256 * 1024
const MAX_COLLECTION_ITEMS = 100
const MAX_INDEX_QUOTE_SYMBOLS = 50
const MAX_TSP_CACHE_ENTRIES = 128
const MAX_SCREENER_CONDITION_LENGTH = 512
const SCREENER_CONDITION_RE = new RegExp(`^[^\\u0000-\\u001f]{1,${MAX_SCREENER_CONDITION_LENGTH}}$`)
const TRADING_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
/**
 * 自选截图导入的独立上限：上游硬上限是 12MB，代理只放 4MiB 过去——正常的自选截图
 * （手机或桌面全屏 PNG）都在 2MB 以内，4MiB 已经留足余量，同时把「4 个并发变更 × 单张图」
 * 的驻留内存钉死在 16MiB。上限只能由服务端与代理各自把关，不能指望浏览器。
 */
const MAX_OCR_IMAGE_BYTES = 4 * 1024 * 1024
const MAX_OCR_RESPONSE_BYTES = 256 * 1024
const OCR_TIMEOUT_MS = 60_000
const TSP_OCR_IMPORT_PATH = '/api/watchlist/import-image'
/** 上游的类型白名单（不接受任意 image/*，SVG 会被上游拒）。 */
const OCR_IMAGE_TYPES: Record<string, true> = {
  'image/jpeg': true,
  'image/jpg': true,
  'image/png': true,
  'image/webp': true,
  'image/bmp': true,
  'image/gif': true,
}
const OCR_IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/gif': 'gif',
}
const STRATEGY_BACKENDS = ['polars_expr', 'matrix_native'] as const
const MAX_STRATEGY_PROMPT_LENGTH = 2_000
const MAX_STRATEGY_CODE_LENGTH = 200_000

function readRuntimeEnvironmentVariable(name: string): string | undefined {
  const processLike: unknown = Reflect.get(globalThis, 'process')
  if (typeof processLike !== 'object' || processLike === null || !('env' in processLike)) return undefined
  const environment = processLike.env
  if (typeof environment !== 'object' || environment === null || !(name in environment)) return undefined
  const value: unknown = Reflect.get(environment, name)
  return typeof value === 'string' ? value : undefined
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/
const DATA_SCHEMA_TABLES: Record<DataSchemaTable, true> = {
  instruments: true,
  daily: true,
  adj_factor: true,
  enriched: true,
  minute: true,
  index_instruments: true,
  index_daily: true,
  index_enriched: true,
  etf_instruments: true,
  etf_daily: true,
  etf_enriched: true,
}

const OVERVIEW_PATHS = {
  dataStatus: '/api/data/status',
  intradayStatus: '/api/intraday/status',
  jobs: '/api/pipeline/jobs?limit=20',
  preferences: '/api/settings/preferences',
  capabilities: '/api/capabilities',
  extensions: '/api/ext-data',
  version: '/api/data/version',
  regimeCoverage: '/api/regime/coverage',
} as const
const CAPABILITY_MATRIX_PATH = '/api/settings/capability-matrix'

const PUBLIC_RESPONSE_KEYS: Record<string, true> = {
  ok: true,
  status: true,
  enabled: true,
  running: true,
  paused: true,
  mode: true,
  realtime_allowed: true,
  watchlist_symbol_count: true,
  interval: true,
  min_interval: true,
  max_interval: true,
  interval_s: true,
  symbol_count: true,
  index_symbol_count: true,
  etf_symbol_count: true,
  quote_age_ms: true,
  is_trading_hours: true,
  is_polling_window: true,
  market_phase: true,
  final_sync_done: true,
  final_sync_failed: true,
  last_fetch_ms: true,
  active_id: true,
  jobs: true,
  id: true,
  job_id: true,
  run_id: true,
  stage: true,
  progress: true,
  stage_pct: true,
  started_at: true,
  finished_at: true,
  duration_s: true,
  last_progress_at: true,
  timeout_s: true,
  result: true,
  instruments_rows: true,
  adj_factor_symbols: true,
  daily_days: true,
  enriched_days: true,
  etf_adj_factor_symbols: true,
  etf_count: true,
  etf_daily_rows: true,
  index_count: true,
  index_daily_rows: true,
  integrity_issues: true,
  integrity_repair_from: true,
  lagging_symbols: true,
  mainline_rows: true,
  minute_rows: true,
  regime_days: true,
  skipped_stages: true,
  universe_size: true,
  daily: true,
  enriched: true,
  index_daily: true,
  index_enriched: true,
  index_instruments: true,
  etf_daily: true,
  etf_enriched: true,
  etf_instruments: true,
  minute: true,
  adj_factor: true,
  instruments: true,
  financials: true,
  storage: true,
  rows: true,
  fields: true,
  name: true,
  dtype: true,
  earliest_date: true,
  latest_date: true,
  symbols_covered: true,
  trading_days: true,
  latest_as_of: true,
  named: true,
  daily_files: true,
  daily_size_mb: true,
  enriched_files: true,
  enriched_size_mb: true,
  index_daily_files: true,
  index_daily_size_mb: true,
  index_enriched_files: true,
  index_enriched_size_mb: true,
  index_instruments_files: true,
  index_instruments_size_mb: true,
  etf_daily_files: true,
  etf_daily_size_mb: true,
  etf_enriched_files: true,
  etf_enriched_size_mb: true,
  etf_instruments_files: true,
  etf_instruments_size_mb: true,
  etf_adj_factor_files: true,
  etf_adj_factor_size_mb: true,
  minute_files: true,
  minute_size_mb: true,
  adj_factor_files: true,
  adj_factor_size_mb: true,
  instruments_files: true,
  instruments_size_mb: true,
  ext_data_files: true,
  ext_data_size_mb: true,
  financials_files: true,
  financials_size_mb: true,
  total_size_mb: true,
  next_instruments_run: true,
  next_pipeline_run: true,
  last_instruments_run: true,
  last_pipeline_run: true,
  checked_at: true,
  indicators_ready: true,
  items: true,
  label: true,
  description: true,
  created_at: true,
  updated_at: true,
  latest_sync_date: true,
  date_range: true,
  pull: true,
  schedule_minutes: true,
  last_run: true,
  last_status: true,
  last_rows: true,
  next_run: true,
  median_ms: true,
  min_ms: true,
  max_ms: true,
  success: true,
  rounds: true,
  date: true,
  fixed_files: true,
}

/**
 * 变更响应的附加白名单：只读响应继续用上面那份（收窄的）键集，写回执另外放行自己的字段。
 * 分开是因为读与写回传的东西不同——写要能说清「上游到底拒了什么」「模拟命中了哪些规则」，
 * 而这些键不该出现在看板、任务、状态那些只读响应里。
 *
 * `error` 只在这里放行：`/api/strategies/code/validate` 恒回 200，校验不过时判定就在
 * `{valid:false, error}` 里——这段文本由上游对**用户刚提交的代码**做 AST 校验产生，
 * 不给出来用户就只能瞎猜。仍受 500 字上限约束。策略源文件路径（`path`）不在白名单里。
 */
const MUTATION_RESPONSE_KEYS: Record<string, true> = {
  ...PUBLIC_RESPONSE_KEYS,
  valid: true,
  error: true,
  cleared: true,
  removed: true,
  count: true,
  warnings: true,
  as_of: true,
  sealed_count: true,
  triggered: true,
  not_triggered: true,
  events: true,
  rule_id: true,
  rule_name: true,
  symbol: true,
  symbols: true,
  groups: true,
  group_ids: true,
  color: true,
  note: true,
  added_at: true,
  type: true,
  message: true,
  severity: true,
  metric: true,
  threshold: true,
  reason: true,
  current_value: true,
  current_sealed_vol: true,
  current_sealed_amount: true,
  sealed_value: true,
  sealed_metric: true,
  conditions: true,
  left: true,
  op: true,
  right: true,
  leftDays: true,
  rightDays: true,
}

export type DataManagementServiceOptions = {
  baseUrl?: string
  allowRemote?: boolean
  bearerToken?: string
  fetcher?: typeof fetch
  timeoutMs?: number
  maxResponseBytes?: number
  /** 流式读（轮动 AI 分析）的独立超时：LLM 流远长于普通读，不能套用缓冲读的 8 秒。 */
  streamTimeoutMs?: number
  /** 注入时钟：TSP 读缓存的判定基准，契约测试据此摆脱挂钟。 */
  now?: () => number
}

export type DataManagementErrorCode = 'configuration' | 'upstream' | 'unavailable' | 'action'
/** 上游失败原因，仅用于把错误分类成脱敏的用户可见文案，不回传上游细节。 */
export type DataManagementFailureReason = 'timeout' | 'transport' | 'protocol' | 'status'

export class DataManagementServiceError extends Error {
  constructor(
    readonly code: DataManagementErrorCode,
    readonly status: number,
    message: string,
    readonly path?: string,
    readonly upstreamStatus?: number,
    readonly reason?: DataManagementFailureReason,
    /**
     * 上游对参数错误的说明（仅 400 / 422，且已过脱敏白名单）。上游其余状态一律不带正文，
     * 避免把内部细节回传给浏览器；参数错误必须能说清是哪个参数不对，否则调用方只能瞎猜。
     */
    readonly upstreamDetail?: string,
  ) {
    super(message)
  }
}

const PARAMETER_ERROR_STATUSES: Record<number, true> = { 400: true, 422: true }
const MAX_UPSTREAM_DETAIL_LENGTH = 200
const UNSAFE_DETAIL_RE = /[\u0000-\u001f\\/]|https?:/i

/**
 * 上游 400 / 422 的 `detail`：只接受一行短文本，且不含路径分隔符与 URL——上游的参数说明
 * （如「字段 'X' 不存在」）对调用方有用，内部路径与地址一律不透出。
 */
function upstreamParameterDetail(body: string): string | undefined {
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    return undefined
  }
  if (!isObject(payload) || typeof payload.detail !== 'string') return undefined
  const detail = payload.detail.trim()
  return detail.length > 0 && detail.length <= MAX_UPSTREAM_DETAIL_LENGTH && !UNSAFE_DETAIL_RE.test(detail)
    ? detail
    : undefined
}

/**
 * 上游请求体：多数端点收 JSON 对象，`/api/kline/instruments/names` 收裸数组
 * （传对象上游报 422），因此请求通道两种形状都要能发。
 */
type TspUpstreamBody = JsonRecord | string[]

type TspCacheEntry = { result: TspResult<never>; expiresAt: number }

/**
 * 只读缓存跨请求存活（Next 每个请求新建 service 实例），错误态永不入缓存，
 * 条目数有上限，避免任意交易品种参数把内存撑爆。
 */
const tspReadCache = new Map<string, TspCacheEntry>()

export function resetTspReadCache(): void {
  tspReadCache.clear()
}

function isObject(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '[::1]'
}

function boundedText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLength) return undefined
  return trimmed
}

function safeId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value)) {
    throw new DataManagementServiceError('action', 400, `${field}无效`)
  }
  return value
}

function sanitizePublicValue(value: unknown, depth: number, keys: Record<string, true>): unknown {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') return value.length <= 500 ? value : undefined
  if (depth >= 5) return undefined
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_COLLECTION_ITEMS)
      .map((item) => sanitizePublicValue(item, depth + 1, keys))
      .filter((item) => item !== undefined)
  }
  if (!isObject(value)) return undefined

  const sanitized: JsonRecord = {}
  for (const key of Object.keys(keys)) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const child = sanitizePublicValue(value[key], depth + 1, keys)
    if (child !== undefined) sanitized[key] = child
  }
  return sanitized
}

function sanitizePublicObject(value: unknown, keys: Record<string, true> = PUBLIC_RESPONSE_KEYS): JsonRecord | null {
  if (!isObject(value)) return null
  return sanitizePublicValue(value, 0, keys) as JsonRecord
}

function sanitizeCapabilities(value: unknown): DataCapabilities | null {
  if (!isObject(value) || !isObject(value.capabilities)) return null
  const capabilities: Record<string, JsonRecord> = {}
  for (const [name, candidate] of Object.entries(value.capabilities).slice(0, MAX_COLLECTION_ITEMS)) {
    if (!/^[a-zA-Z0-9._-]{1,120}$/.test(name) || !isObject(candidate)) continue
    const capability: JsonRecord = {}
    for (const key of ['rpm', 'batch', 'subscribe'] as const) {
      if (!Object.prototype.hasOwnProperty.call(candidate, key)) continue
      const sanitized = sanitizePublicValue(candidate[key], 0, PUBLIC_RESPONSE_KEYS)
      if (sanitized !== undefined) capability[key] = sanitized
    }
    capabilities[name] = capability
  }
  const label = boundedText(value.label, 120)
  return { ...(label === undefined ? {} : { label }), capabilities }
}

function sanitizeEndpointRegistry(value: unknown): EndpointRegistry | null {
  if (!isObject(value) || !Array.isArray(value.endpoints)) return null
  const endpoints = value.endpoints.slice(0, MAX_COLLECTION_ITEMS).flatMap<RegisteredEndpoint>((candidate) => {
    if (!isObject(candidate)) return []
    const url = canonicalEndpointUrl(candidate.url)
    if (url === null) return []
    const endpoint: RegisteredEndpoint = { url }
    const id = boundedText(candidate.id, 80)
    const label = boundedText(candidate.label, 120)
    const region = boundedText(candidate.region, 80)
    const description = boundedText(candidate.description, 500)
    if (id !== undefined) endpoint.id = id
    if (label !== undefined) endpoint.label = label
    if (region !== undefined) endpoint.region = region
    if (description !== undefined) endpoint.description = description
    if (typeof candidate.premium === 'boolean') endpoint.premium = candidate.premium
    return [endpoint]
  })
  if (endpoints.length === 0) return null

  const registry: EndpointRegistry = {
    healthPath:
      typeof value.healthPath === 'string' && /^\/[a-zA-Z0-9/_-]{1,120}$/.test(value.healthPath)
        ? value.healthPath
        : '/health',
    testRounds:
      Number.isInteger(value.testRounds) && (value.testRounds as number) >= 1 && (value.testRounds as number) <= 10
        ? (value.testRounds as number)
        : 5,
    endpoints,
  }
  if (typeof value.version === 'number' && Number.isSafeInteger(value.version)) registry.version = value.version
  if (typeof value.version === 'string') {
    const version = boundedText(value.version, 80)
    if (version !== undefined) registry.version = version
  }
  const description = boundedText(value.description, 500)
  if (description !== undefined) registry.description = description
  if (value.source === 'remote' || value.source === 'fallback') registry.source = value.source
  return registry
}

function sanitizeCapabilitySource(value: unknown): DataCapabilitySource | null {
  if (!isObject(value)) return null
  const name = boundedText(value.name, 80)
  const display = boundedText(value.display, 120)
  const status = typeof value.status === 'string' ? value.status.slice(0, 80) : undefined
  const kind = value.kind
  if (
    name === undefined ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(name) ||
    display === undefined ||
    status === undefined ||
    (kind !== 'builtin' && kind !== 'plugin' && kind !== 'custom') ||
    typeof value.available !== 'boolean'
  ) {
    return null
  }
  const note = value.note === null ? null : boundedText(value.note, 200) ?? null
  return { name, display, kind, available: value.available, status, note }
}

function sanitizeCapabilitySources(value: unknown): DataCapabilitySource[] | null {
  if (!Array.isArray(value)) return null
  return value
    .slice(0, MAX_COLLECTION_ITEMS)
    .flatMap<DataCapabilitySource>((candidate) => {
      const source = sanitizeCapabilitySource(candidate)
      return source === null ? [] : [source]
    })
}

function sanitizeCapabilityMatrix(value: unknown): DataCapabilityMatrix | null {
  if (!isObject(value) || !Array.isArray(value.capabilities)) return null
  const capabilities = value.capabilities.slice(0, MAX_COLLECTION_ITEMS).flatMap<DataCapability>((candidate) => {
    if (!isObject(candidate)) return []
    const id = boundedText(candidate.id, 80)
    const label = boundedText(candidate.label, 120)
    const desc = boundedText(candidate.desc, 500)
    const field =
      candidate.field === null
        ? null
        : typeof candidate.field === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,80}$/.test(candidate.field)
          ? candidate.field
          : undefined
    const defaults = [
      boundedText(candidate.default, 80),
      boundedText(candidate.current, 80),
      boundedText(candidate.current_display, 120),
      boundedText(candidate.effective, 80),
      boundedText(candidate.effective_display, 120),
      boundedText(candidate.tf_tier, 32),
    ]
    const candidates = sanitizeCapabilitySources(candidate.candidates)
    const pending = sanitizeCapabilitySources(candidate.pending)
    if (
      id === undefined ||
      label === undefined ||
      desc === undefined ||
      field === undefined ||
      defaults.some((item) => item === undefined) ||
      typeof candidate.tf_available !== 'boolean' ||
      typeof candidate.usable !== 'boolean' ||
      candidates === null ||
      pending === null
    ) {
      return []
    }
    return [{
      id,
      label,
      desc,
      field,
      default: defaults[0]!,
      current: defaults[1]!,
      current_display: defaults[2]!,
      effective: defaults[3]!,
      effective_display: defaults[4]!,
      tf_tier: defaults[5]!,
      tf_available: candidate.tf_available,
      usable: candidate.usable,
      candidates,
      pending,
    }]
  })
  if (capabilities.length === 0) return null
  return {
    tickflow_tier: boundedText(value.tickflow_tier, 32) ?? 'none',
    capabilities,
  }
}

function sanitizeSchema(value: unknown): DataSchemaField[] | null {
  if (!Array.isArray(value)) return null
  const fields = value.slice(0, MAX_COLLECTION_ITEMS).flatMap<DataSchemaField>((candidate) => {
    if (!isObject(candidate)) return []
    const name = boundedText(candidate.name, 80)
    const type = boundedText(candidate.type, 80)
    const desc = boundedText(candidate.desc, 500)
    if (name === undefined || type === undefined || desc === undefined) return []
    return [{ name, type, desc }]
  })
  return fields.length > 0 ? fields : null
}

async function readBoundedText(response: Response, limit: number): Promise<string> {
  const contentLength = response.headers.get('content-length')
  const declaredLength = contentLength === null ? null : Number(contentLength)
  if (declaredLength !== null && (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > limit)) {
    throw new DataManagementServiceError('upstream', 502, '数据服务请求失败')
  }
  if (response.body === null) return ''

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel()
        throw new DataManagementServiceError('upstream', 502, '数据服务请求失败')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

export class DataManagementService implements DataManagementClient {
  private readonly baseUrl: URL
  private readonly authorization?: string
  private readonly fetcher: typeof fetch
  private readonly timeoutMs: number
  private readonly maxResponseBytes: number
  private readonly streamTimeoutMs: number
  private readonly now: () => number

  constructor(options: DataManagementServiceOptions = {}) {
    const configured = options.baseUrl?.trim() || readRuntimeEnvironmentVariable('KATANA_DATA_API_URL')?.trim() || DEFAULT_UPSTREAM_URL
    let baseUrl: URL
    try {
      baseUrl = new URL(configured)
    } catch {
      throw new DataManagementServiceError('configuration', 503, '数据服务配置无效')
    }
    if (
      (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') ||
      baseUrl.username ||
      baseUrl.password ||
      baseUrl.search ||
      baseUrl.hash ||
      baseUrl.pathname !== '/'
    ) {
      throw new DataManagementServiceError('configuration', 503, '数据服务配置无效')
    }

    const remote = !isLoopbackHostname(baseUrl.hostname)
    const allowRemote = options.allowRemote ?? readRuntimeEnvironmentVariable('KATANA_DATA_API_ALLOW_REMOTE') === 'true'
    const bearer = options.bearerToken ?? readRuntimeEnvironmentVariable('KATANA_DATA_API_BEARER_TOKEN')
    if (
      remote &&
      (!allowRemote ||
        baseUrl.protocol !== 'https:' ||
        bearer === undefined ||
        bearer.length === 0 ||
        bearer.trim() !== bearer ||
        bearer.length > 4096 ||
        /[\r\n]/.test(bearer))
    ) {
      throw new DataManagementServiceError('configuration', 503, '数据服务配置无效')
    }

    this.baseUrl = baseUrl
    this.authorization = remote ? `Bearer ${bearer}` : undefined
    this.fetcher = options.fetcher ?? fetch
    this.timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS
    this.maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES
    this.streamTimeoutMs = options.streamTimeoutMs ?? TSP_ROTATION_ANALYSIS.timeoutMs
    this.now = options.now ?? Date.now
  }
  private async request(
    path: string,
    init: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: TspUpstreamBody; maxResponseBytes?: number } = {},
  ): Promise<unknown> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'
    if (this.authorization !== undefined) headers.Authorization = this.authorization

    let response: Response
    try {
      response = await this.fetcher(new URL(path, this.baseUrl), {
        method: init.method ?? 'GET',
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        headers,
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw new DataManagementServiceError(
        'upstream',
        502,
        '数据服务请求失败',
        path,
        undefined,
        timedOut ? 'timeout' : 'transport',
      )
    }
    if (!response.ok) {
      // 参数错误（400 / 422）带上游说明；其余状态只回状态码，正文一概不读、不透出。
      // 说明读不动（超限、连接断）也不改错误分类：状态码本身已经足够说明问题。
      const detail =
        PARAMETER_ERROR_STATUSES[response.status] === true
          ? await readBoundedText(response, MAX_UPSTREAM_DETAIL_LENGTH * 4).then(upstreamParameterDetail, () => undefined)
          : undefined
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', path, response.status, 'status', detail)
    }
    if (response.status === 204) return null

    const body = await readBoundedText(response, init.maxResponseBytes ?? this.maxResponseBytes)
    if (!body) return null
    try {
      return JSON.parse(body) as unknown
    } catch {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', path, undefined, 'protocol')
    }
  }

  async getDataStatus(): Promise<DataStatus> {
    const value = sanitizePublicObject(await this.request(OVERVIEW_PATHS.dataStatus))
    if (value === null) throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', OVERVIEW_PATHS.dataStatus)
    return value as DataStatus
  }

  async getRegimeCoverage(): Promise<DataMetric> {
    const value = sanitizePublicObject(await this.request(OVERVIEW_PATHS.regimeCoverage))
    if (value === null) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', OVERVIEW_PATHS.regimeCoverage)
    }
    return value as DataMetric
  }

  async getIntradayStatus(): Promise<IntradayStatus> {
    const value = sanitizePublicObject(await this.request(OVERVIEW_PATHS.intradayStatus))
    if (value === null) throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', OVERVIEW_PATHS.intradayStatus)
    return value as IntradayStatus
  }

  async getPreferences(): Promise<DataPreferences> {
    const value = sanitizePreferences(await this.request(OVERVIEW_PATHS.preferences))
    if (value === null) throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', OVERVIEW_PATHS.preferences)
    return value
  }

  async getCapabilities(): Promise<DataCapabilities> {
    const value = sanitizeCapabilities(await this.request(OVERVIEW_PATHS.capabilities))
    if (value === null) throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', OVERVIEW_PATHS.capabilities)
    return value
  }
  async getCapabilityMatrix(): Promise<DataCapabilityMatrix> {
    const value = sanitizeCapabilityMatrix(await this.request(CAPABILITY_MATRIX_PATH))
    if (value === null) throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', CAPABILITY_MATRIX_PATH)
    return value
  }

  async listPipelineJobs(limit = 20): Promise<PipelineJobs> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new DataManagementServiceError('action', 400, '任务数量范围无效')
    const value = sanitizePublicObject(await this.request(`/api/pipeline/jobs?limit=${limit}`))
    if (value === null || !Array.isArray(value.jobs)) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', '/api/pipeline/jobs')
    }
    return value as PipelineJobs
  }

  async getPipelineJob(id: string): Promise<PipelineJob> {
    const safe = safeId(id, '任务标识')
    const value = sanitizePublicObject(await this.request(`/api/pipeline/jobs/${encodeURIComponent(safe)}`))
    if (value === null || typeof value.id !== 'string') {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', '/api/pipeline/jobs/:id')
    }
    return value as PipelineJob
  }

  async getQuoteInterval(): Promise<QuoteInterval> {
    const value = sanitizePublicObject(await this.request('/api/settings/preferences/quote-interval'))
    if (
      value === null ||
      typeof value.interval !== 'number' ||
      typeof value.min_interval !== 'number' ||
      typeof value.max_interval !== 'number'
    ) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', '/api/settings/preferences/quote-interval')
    }
    return value as QuoteInterval
  }

  async getSchema(table: DataSchemaTable): Promise<DataSchemaField[]> {
    if (!Object.prototype.hasOwnProperty.call(DATA_SCHEMA_TABLES, table)) {
      throw new DataManagementServiceError('action', 400, '数据表标识无效')
    }
    const value = sanitizeSchema(await this.request(`/api/data/schema/${table}`))
    if (value === null) throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', '/api/data/schema/:table')
    return value
  }

  async listEndpoints(): Promise<EndpointRegistry> {
    const value = sanitizeEndpointRegistry(await this.request('/api/settings/endpoints'))
    if (value === null) throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', '/api/settings/endpoints')
    return value
  }

  async listExtensions(): Promise<DataExtensions> {
    const value = sanitizePublicObject(await this.request('/api/ext-data'))
    if (value === null || !Array.isArray(value.items)) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', '/api/ext-data')
    }
    return value as DataExtensions
  }

  async getVersion(): Promise<string> {
    const value = await this.request(OVERVIEW_PATHS.version)
    if (!isObject(value) || typeof value.version !== 'string' || value.version.length < 1 || value.version.length > 80) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', OVERVIEW_PATHS.version)
    }
    return value.version
  }

  async getOverview(): Promise<DataOverview> {
    const operations = {
      dataStatus: () => this.getDataStatus(),
      regimeCoverage: () => this.getRegimeCoverage(),
      intradayStatus: () => this.getIntradayStatus(),
      jobs: () => this.listPipelineJobs(20),
      preferences: () => this.getPreferences(),
      capabilities: () => this.getCapabilities(),
      extensions: () => this.listExtensions(),
      version: () => this.getVersion(),
    }
    const entries = Object.entries(operations) as Array<[keyof typeof operations, () => Promise<unknown>]>
    const settled = await Promise.all(
      entries.map(async ([key, operation]) => {
        try {
          return { key, value: await operation(), warning: null, succeeded: true }
        } catch (error) {
          const path = OVERVIEW_PATHS[key]
          const warning =
            error instanceof DataManagementServiceError && error.upstreamStatus !== undefined
              ? `${path} 返回 HTTP ${error.upstreamStatus}`
              : `${path} 不可用`
          return { key, value: null, warning, succeeded: false }
        }
      }),
    )
    if (!settled.some(({ succeeded }) => succeeded)) {
      throw new DataManagementServiceError('unavailable', 503, '数据服务不可用')
    }
    const values = Object.fromEntries(settled.map(({ key, value }) => [key, value])) as {
      dataStatus: DataStatus | null
      regimeCoverage: DataMetric | null
      intradayStatus: IntradayStatus | null
      jobs: PipelineJobs | null
      preferences: DataPreferences | null
      capabilities: DataCapabilities | null
      extensions: DataExtensions | null
      version: string | null
    }
    return {
      ...values,
      warnings: settled.flatMap(({ warning }) => (warning === null ? [] : [warning])),
      fetchedAt: new Date().toISOString(),
    }
  }

  async execute(inputAction: DataAction): Promise<JsonRecord> {
    let action: DataAction
    try {
      action = parseDataAction(inputAction)
    } catch (error) {
      throw new DataManagementServiceError('action', 400, error instanceof Error ? error.message : '数据操作无效')
    }
    if (
      ((action.type === 'clearData' || action.type === 'clearMinute') &&
        action.confirmation !== dataClearConfirmation) ||
      (action.type === 'deleteExtension' && action.confirmation !== action.id)
    ) {
      throw new DataManagementServiceError('action', 400, '清除或删除确认不匹配')
    }
    let restrictedAction = action
    if (action.type === 'testEndpoint' || action.type === 'switchEndpoint') {
      const registry = await this.listEndpoints()
      const requestedUrl = canonicalEndpointUrl(action.url)
      const registered = registry.endpoints.find(({ url }) => url === requestedUrl)
      if (registered === undefined) throw new DataManagementServiceError('action', 400, '端点未登记')
      restrictedAction =
        action.type === 'testEndpoint'
          ? { type: 'testEndpoint', url: registered.url, rounds: registry.testRounds }
          : { type: 'switchEndpoint', url: registered.url }
    }

    const extensionAction = [
      'updateExtension',
      'deleteExtension',
      'runExtension',
      'testExtensionPull',
      'fixExtensionSymbol',
    ].includes(action.type)
    if (extensionAction || action.type === 'createExtension') {
      const extensions = await this.listExtensions()
      const id = action.type === 'createExtension' ? action.definition.id : 'id' in action ? action.id : ''
      const exists = extensions.items.some((candidate) => candidate.id === id)
      if (action.type === 'createExtension' && exists) {
        throw new DataManagementServiceError('action', 409, '扩展数据已存在')
      }
      if (action.type !== 'createExtension' && !exists) {
        throw new DataManagementServiceError('action', 404, '扩展数据不存在')
      }
    }

    const upstream = toUpstreamAction(restrictedAction)
    const result = await this.request(upstream.path, { method: upstream.method, body: upstream.body })
    // 写回执用变更专用白名单：上游拒绝的原因与模拟命中结果必须能到达调用方。
    return sanitizePublicObject(result, MUTATION_RESPONSE_KEYS) ?? { ok: true }
  }

  /**
   * 所有 TSP 读的唯一通道：复用上游地址解析、远端 HTTPS + bearer 策略、超时、体积上限与
   * 错误分类，附加每类读的有限缓存。上游异常返回错误信封而不抛出，四态由调用方渲染。
   */
  private async readTsp<T>(spec: TspReadSpec<T>, query = '', body?: TspUpstreamBody): Promise<TspResult<T>> {
    const path = `${spec.path}${query}`
    const cacheKey = `${this.baseUrl.origin}${path}${body === undefined ? '' : ` ${JSON.stringify(body)}`}`
    const now = this.now()
    const cached = tspReadCache.get(cacheKey)
    if (cached !== undefined && cached.expiresAt > now) return cached.result as TspResult<T>

    let payload: unknown
    try {
      payload = await this.request(path, {
        method: body === undefined ? 'GET' : 'POST',
        body,
        maxResponseBytes: spec.maxResponseBytes,
      })
    } catch (error) {
      if (error instanceof DataManagementServiceError && error.reason === 'timeout') {
        return makeTspErrorResult(spec.source, 'TSP 接口请求超时')
      }
      if (error instanceof DataManagementServiceError && error.upstreamStatus !== undefined) {
        // 参数错误的上游说明（如「字段 'X' 不存在」）透出，调用方才知道该改哪个参数。
        const detail = error.upstreamDetail === undefined ? '' : `：${error.upstreamDetail}`
        return makeTspErrorResult(spec.source, `TSP 接口返回 HTTP ${error.upstreamStatus}${detail}`)
      }
      return makeTspErrorResult(spec.source, 'TSP 接口请求失败')
    }

    const parsed = spec.parse(payload)
    if (parsed === null) return makeTspErrorResult(spec.source, 'TSP 接口返回格式无效')

    // 上游对本次数据的自述（复盘类读的 state、主线的成分口径）并入信封注记，与丢弃说明共存。
    const note = spec.warn?.(payload) ?? null
    const envelope = makeTspResult(parsed, spec.source, spec.recordLabel, now)
    const result =
      note === null
        ? envelope
        : { ...envelope, warning: envelope.warning === undefined ? note : `${envelope.warning}；${note}` }
    if (tspReadCache.size >= MAX_TSP_CACHE_ENTRIES) {
      const oldest = tspReadCache.keys().next()
      if (!oldest.done) tspReadCache.delete(oldest.value)
    }
    tspReadCache.set(cacheKey, { result: result as TspResult<never>, expiresAt: now + spec.ttlMs })
    return result
  }

  /**
   * 监控告警推送的唯一上游通道：复用上游地址解析、远端 HTTPS + bearer 策略与脱敏错误分类，
   * 但不套读路径的 8s 超时——SSE 是长连接，生命周期由调用方传入的 signal 控制。
   * 只回原始字节流，帧解析与四态信封在代理路由完成；浏览器始终不直连上游。
   */
  async openAlertStream(signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const headers: Record<string, string> = { Accept: 'text/event-stream' }
    if (this.authorization !== undefined) headers.Authorization = this.authorization

    let response: Response
    try {
      response = await this.fetcher(new URL(TSP_ALERT_STREAM_PATH, this.baseUrl), {
        headers,
        cache: 'no-store',
        redirect: 'manual',
        signal,
      })
    } catch (error) {
      const aborted = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw new DataManagementServiceError(
        'upstream',
        502,
        '数据服务请求失败',
        TSP_ALERT_STREAM_PATH,
        undefined,
        aborted ? 'timeout' : 'transport',
      )
    }
    if (!response.ok || response.body === null) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', TSP_ALERT_STREAM_PATH, response.status, 'status')
    }
    return response.body
  }

  /** A 股门控在服务端同样生效：非沪深北交易品种连上游都不访问。 */
  private tspSymbol(value: string): string {
    const symbol = toTspSymbol(value)
    if (symbol === null) throw new DataManagementServiceError('action', 400, 'A 股交易品种代码无效')
    return symbol
  }

  private boundedRange(value: number | undefined, fallback: number, min: number, max: number, field: string): number {
    if (value === undefined) return fallback
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new DataManagementServiceError('action', 400, `${field}范围无效`)
    }
    return value
  }

  /** 接近度这类 0~1 小数参数：整数校验不适用，越界与非有限值一律拒绝。 */
  private boundedFraction(value: number | undefined, fallback: number, field: string): number {
    if (value === undefined) return fallback
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new DataManagementServiceError('action', 400, `${field}范围无效`)
    }
    return value
  }

  private tradingDate(value: string | undefined, field: string): string | undefined {
    if (value === undefined) return undefined
    if (!TRADING_DATE_RE.test(value)) throw new DataManagementServiceError('action', 400, `${field}无效`)
    return value
  }

  private oneOf<T extends string>(value: T | undefined, allowed: readonly T[], fallback: T, field: string): T {
    if (value === undefined) return fallback
    if (!allowed.includes(value)) throw new DataManagementServiceError('action', 400, `${field}无效`)
    return value
  }

  /**
   * 概念成分数据集是 TSP 实例侧的固定配置（活跃实例上的 ext_gn_ths / 所属概念），
   * 不接受浏览器参数：换实例时改 lib/tsp-market-flow.ts 的常量。
   */
  async getConcepts(): Promise<TspResult<TspConceptRecord>> {
    return this.readTsp(
      {
        ...TSP_READS.concepts,
        parse: (payload) => {
          const items = pickTspCollection(payload, 'rows')
          return items === null ? null : parseTspConceptRecords(items, TSP_CONCEPT_FIELD)
        },
      },
      `/${TSP_CONCEPT_DATASET_ID}/rows?limit=${TSP_READS.concepts.maxRecords}`,
    )
  }

  async getDailyBars({ symbol, days, startDate, endDate }: TspDailyQuery): Promise<TspResult<TspDailyBar>> {
    const code = this.tspSymbol(symbol)
    const span = this.boundedRange(days, 120, 10, 2_000, '日线天数')
    const start = this.tradingDate(startDate, '起始日期')
    const end = this.tradingDate(endDate, '截止日期')
    const range = `${start === undefined ? '' : `&start_date=${start}`}${end === undefined ? '' : `&end_date=${end}`}`
    return this.readTsp(TSP_READS.daily, `?symbol=${encodeURIComponent(code)}&days=${span}${range}`)
  }

  async getMinuteBars({ symbol, date }: TspMinuteQuery): Promise<TspResult<TspScalarRow>> {
    const code = this.tspSymbol(symbol)
    const day = this.tradingDate(date, '交易日期')
    return this.readTsp(TSP_READS.minute, `?symbol=${encodeURIComponent(code)}${day === undefined ? '' : `&date=${day}`}`)
  }

  async getFinancials({ symbol, table }: TspFinancialQuery): Promise<TspResult<TspScalarRow>> {
    const code = this.tspSymbol(symbol)
    const dataset = this.oneOf(table, TSP_FINANCIAL_TABLES, 'metrics', '财务数据表')
    return this.readTsp(TSP_READS.financials, `/${dataset}?symbol=${encodeURIComponent(code)}`)
  }

  async listScreenerStrategies({ assetType, timeframe }: TspStrategyListQuery = {}): Promise<TspResult<TspScreenerStrategy>> {
    const asset = safeId(assetType ?? 'stock', '标的类型')
    const frame = safeId(timeframe ?? '1d', '周期')
    return this.readTsp(
      TSP_READS.screenerStrategies,
      `?asset_type=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(frame)}`,
    )
  }

  async runScreenerStrategy({ strategy, asOf, assetType }: TspScreenerPresetQuery): Promise<TspResult<TspScreenerHit>> {
    const id = safeId(strategy, '选股策略标识')
    const asset = safeId(assetType ?? 'stock', '标的类型')
    const date = this.tradingDate(asOf, '截止日期')
    return this.readTsp(TSP_READS.screenerPresetRun, '', {
      strategy_id: id,
      asset_type: asset,
      ...(date === undefined ? {} : { as_of: date }),
    })
  }

  async runScreenerConditions({ conditions, orderBy, limit, asOf }: TspScreenerCustomQuery): Promise<TspResult<TspScreenerHit>> {
    if (!Array.isArray(conditions) || conditions.length === 0 || conditions.length > 20) {
      throw new DataManagementServiceError('action', 400, '自定义选股条件无效')
    }
    const expressions = conditions.map((condition) => {
      if (typeof condition !== 'string' || !SCREENER_CONDITION_RE.test(condition.trim())) {
        throw new DataManagementServiceError('action', 400, '自定义选股条件无效')
      }
      return condition.trim()
    })
    const size = this.boundedRange(limit, 30, 1, 2_000, '选股结果数量')
    const order = orderBy === undefined ? undefined : safeId(orderBy, '排序字段')
    const date = this.tradingDate(asOf, '截止日期')
    return this.readTsp(TSP_READS.screenerCustomRun, '', {
      conditions: expressions,
      limit: size,
      ...(order === undefined ? {} : { order_by: order }),
      ...(date === undefined ? {} : { as_of: date }),
    })
  }

  async getScreenerCacheSummary(): Promise<TspResult<TspScreenerCacheEntry>> {
    return this.readTsp(TSP_READS.screenerCacheSummary)
  }

  async getCachedScreenerResult(strategy: string): Promise<TspResult<TspScreenerHit>> {
    const id = safeId(strategy, '选股策略标识')
    return this.readTsp(TSP_READS.screenerCachedResult, `/${encodeURIComponent(id)}`)
  }

  async getMarketSnapshot(): Promise<TspResult<TspMarketSnapshotRow>> {
    return this.readTsp(TSP_READS.marketSnapshot)
  }

  async getRotationMatrix({ kind, days, level }: TspRotationQuery = {}): Promise<TspResult<TspRotationColumn>> {
    const sector = this.oneOf(kind, TSP_SECTOR_KINDS, 'concept', '轮动维度')
    const lookback = this.boundedRange(days, 12, 7, 30, '轮动回看天数')
    const tier = level === undefined ? undefined : this.boundedRange(level, 1, 1, 3, '行业层级')
    const industry = sector === 'industry' && tier !== undefined ? `&level=${tier}` : ''
    return this.readTsp(TSP_READS.rotationMatrix, `?days=${lookback}&kind=${sector}${industry}`)
  }

  /**
   * 四条分析流的唯一上游通道：走同一套上游地址解析、远端 HTTPS + bearer 策略与错误分类，
   * 但不缓冲、不进读缓存（每次分析都是新生成的结论），超时用放宽后的流式超时。
   * 事件在服务端按该流的声明解码校验后再交给路由重新序列化，浏览器不接触未校验的上游字节；
   * provenance 由这里断言——来源与获取时间只能由服务端给出。
   */
  private async openAnalysisStream<F extends object>(
    stream: TspAnalysisStream<F>,
    body: JsonRecord,
    request: Partial<F>,
    options: { signal?: AbortSignal },
  ): Promise<AsyncIterable<TspAnalysisEvent<F>>> {
    const headers: Record<string, string> = {
      Accept: 'application/x-ndjson',
      'Content-Type': 'application/json',
    }
    if (this.authorization !== undefined) headers.Authorization = this.authorization
    let response: Response
    try {
      response = await this.fetcher(new URL(stream.path, this.baseUrl), {
        method: 'POST',
        body: JSON.stringify(body),
        headers,
        cache: 'no-store',
        redirect: 'manual',
        signal: options.signal ?? AbortSignal.timeout(this.streamTimeoutMs),
      })
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw new DataManagementServiceError(
        'upstream',
        502,
        '数据服务请求失败',
        stream.path,
        undefined,
        timedOut ? 'timeout' : 'transport',
      )
    }
    if (!response.ok) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', stream.path, response.status, 'status')
    }
    if (response.body === null) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', stream.path, undefined, 'protocol')
    }
    const provenance = {
      type: 'provenance',
      source: stream.source,
      fetchedAt: this.now(),
      ...request,
    } as TspAnalysisProvenance<F>
    return withTspAnalysisProvenance(provenance, decodeTspAnalysisStream(response.body, stream))
  }

  /** 分析关注点：可选的自由文本提示，越界即拒绝，不静默截断。 */
  private analysisFocus(focus: string | undefined): JsonRecord {
    if (focus === undefined) return {}
    const topic = boundedText(focus, 200)
    if (topic === undefined) throw new DataManagementServiceError('action', 400, '分析关注点无效')
    return { focus: topic }
  }

  async streamRotationAnalysis(
    { kind, days, level, focus }: TspRotationAnalysisQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspRotationAnalysisFields>>> {
    const dimension = this.oneOf(kind, TSP_SECTOR_KINDS, 'concept', '轮动维度')
    const lookback = this.boundedRange(days, 12, 7, 30, '轮动回看天数')
    const tier = level === undefined ? null : this.boundedRange(level, 1, 1, 3, '行业层级')
    const industry = dimension === 'industry' && tier !== null ? { level: tier } : {}
    return this.openAnalysisStream(
      TSP_ROTATION_ANALYSIS,
      { days: lookback, kind: dimension, ...industry, ...this.analysisFocus(focus) },
      { dimension, days: lookback, level: dimension === 'industry' ? tier : null },
      options,
    )
  }

  /** 大盘复盘：缺省截止日期由上游取最近一个交易日，参数整体缺席而不是传 null。 */
  async streamRecapAnalysis(
    { asOf, focus }: TspRecapAnalysisQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspRecapAnalysisFields>>> {
    const date = this.tradingDate(asOf, '截止日期')
    return this.openAnalysisStream(
      TSP_RECAP_ANALYSIS,
      { ...(date === undefined ? {} : { as_of: date }), ...this.analysisFocus(focus) },
      { asOf: date ?? null },
      options,
    )
  }

  async streamStockAnalysis(
    { symbol, focus }: TspStockAnalysisQuery,
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspStockAnalysisFields>>> {
    const code = this.tspSymbol(symbol)
    return this.openAnalysisStream(
      TSP_STOCK_ANALYSIS,
      { symbol: code, ...this.analysisFocus(focus) },
      { symbol: code },
      options,
    )
  }

  /**
   * 财务解读：标的没有任何财务数据时上游直接 yield 一条 error 事件（没有 meta）后收尾，
   * 结算据此落错误态并带上游原文——本机五表 0 行，这正是当前的默认路径。
   */
  async streamFinancialAnalysis(
    { symbol, focus }: TspFinancialAnalysisQuery,
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspFinancialAnalysisFields>>> {
    const code = this.tspSymbol(symbol)
    return this.openAnalysisStream(
      TSP_FINANCIAL_ANALYSIS,
      { symbol: code, ...this.analysisFocus(focus) },
      { symbol: code },
      options,
    )
  }

  async getLimitUpLadder({ asOf, direction }: TspLimitUpQuery = {}): Promise<TspResult<TspLimitUpTier>> {
    const date = this.tradingDate(asOf, '交易日期')
    const side = this.oneOf(direction, TSP_LADDER_DIRECTIONS, 'up', '梯队方向')
    return this.readTsp(TSP_READS.limitUpLadder, `?direction=${side}${date === undefined ? '' : `&as_of=${date}`}`)
  }

  async getMonitorRules(): Promise<TspResult<TspMonitorRule>> {
    return this.readTsp(TSP_READS.monitorRules)
  }

  async getMonitorRuleOptions(): Promise<TspResult<TspMonitorOption>> {
    return this.readTsp(TSP_READS.monitorRuleOptions)
  }

  /**
   * 市场级只读：没有交易品种参数（指数两条除外），A 股适用性由调用方按工作区市场范围门控，
   * 服务端只校验参数范围。复盘两条的 state 语义在 lib/tsp-market-flow.ts 映射进四态。
   */
  async getAbnormalIntraday({ limit }: TspAbnormalIntradayQuery = {}): Promise<TspResult<TspScalarRow>> {
    const size = this.boundedRange(limit, 500, 1, 2_000, '异动数量')
    return this.readTsp(TSP_READS.abnormalIntraday, `?limit=${size}`)
  }

  async getAbnormalOverview({ minCloseness, limit }: TspAbnormalOverviewQuery = {}): Promise<
    TspResult<TspAbnormalOverviewRecord>
  > {
    const closeness = this.boundedFraction(minCloseness, 0.5, '异动接近度')
    const size = this.boundedRange(limit, 200, 1, 1_000, '异动数量')
    return this.readTsp(TSP_READS.abnormalOverview, `?min_closeness=${closeness}&limit=${size}`)
  }

  async getRegimeLatest(): Promise<TspResult<TspScalarRow>> {
    return this.readTsp(TSP_READS.regimeLatest)
  }

  async getRegimeHistory({ start, end, limit }: TspRegimeHistoryQuery = {}): Promise<TspResult<TspScalarRow>> {
    const from = this.tradingDate(start, '起始日期')
    const to = this.tradingDate(end, '截止日期')
    const size = this.boundedRange(limit, 120, 1, 1_000, '环境历史天数')
    const range = `${from === undefined ? '' : `&start=${from}`}${to === undefined ? '' : `&end=${to}`}`
    return this.readTsp(TSP_READS.regimeHistory, `?limit=${size}${range}`)
  }

  async getRegimeStates({ days }: TspRegimeStatesQuery = {}): Promise<TspResult<TspScalarRow>> {
    const lookback = this.boundedRange(days, 60, 1, 1_000, '状态分布天数')
    return this.readTsp(TSP_READS.regimeStates, `?days=${lookback}`)
  }

  async getRegimePhases({ start, end }: TspRegimePhaseQuery = {}): Promise<TspResult<TspRegimePhaseSegment>> {
    const from = this.tradingDate(start, '起始日期')
    const to = this.tradingDate(end, '截止日期')
    const range = [from === undefined ? '' : `start=${from}`, to === undefined ? '' : `end=${to}`].filter(
      (part) => part !== '',
    )
    return this.readTsp(TSP_READS.regimePhases, range.length === 0 ? '' : `?${range.join('&')}`)
  }

  async getRegimeMainline({ kind, start, end, top }: TspMainlineQuery = {}): Promise<TspResult<TspMainlineRecord>> {
    const sector = this.oneOf(kind, TSP_SECTOR_KINDS, 'concept', '主线维度')
    const from = this.tradingDate(start, '起始日期')
    const to = this.tradingDate(end, '截止日期')
    const depth = this.boundedRange(top, 10, 1, 30, '主线名次')
    const range = `${from === undefined ? '' : `&start=${from}`}${to === undefined ? '' : `&end=${to}`}`
    return this.readTsp(TSP_READS.regimeMainline, `?kind=${sector}&top=${depth}${range}`)
  }

  async getDragonTiger({ date }: TspRecapQuery = {}): Promise<TspResult<TspDragonTigerBoardRecord>> {
    const day = this.tradingDate(date, '交易日期')
    return this.readTsp(TSP_READS.dragonTiger, day === undefined ? '' : `?date=${day}`)
  }

  async getAuctionBenchmark({ date }: TspRecapQuery = {}): Promise<TspResult<TspAuctionBenchmarkItem>> {
    const day = this.tradingDate(date, '交易日期')
    return this.readTsp(TSP_READS.auctionBenchmark, day === undefined ? '' : `?date=${day}`)
  }

  async getMarketOverview({ asOf }: TspMarketOverviewQuery = {}): Promise<TspResult<TspMarketOverviewRecord>> {
    const day = this.tradingDate(asOf, '截止日期')
    return this.readTsp(TSP_READS.marketOverview, day === undefined ? '' : `?as_of=${day}`)
  }

  /** 指数代码同样走 A 股门控：非沪深北代码连上游都不访问。 */
  async getIntradayIndices({ symbols }: TspIndexQuotesQuery = {}): Promise<TspResult<TspScalarRow>> {
    if (symbols !== undefined && (!Array.isArray(symbols) || symbols.length === 0 || symbols.length > MAX_INDEX_QUOTE_SYMBOLS)) {
      throw new DataManagementServiceError('action', 400, '指数代码列表无效')
    }
    const codes = symbols === undefined ? undefined : symbols.map((symbol) => this.tspSymbol(symbol))
    return this.readTsp(
      TSP_READS.intradayIndices,
      codes === undefined ? '' : `?symbols=${encodeURIComponent(codes.join(','))}`,
    )
  }

  async getIndexDailyBars({ symbol, limit, startDate, endDate }: TspIndexDailyQuery): Promise<TspResult<TspDailyBar>> {
    const code = this.tspSymbol(symbol)
    const size = this.boundedRange(limit, 120, 10, 2_000, '指数日线天数')
    const start = this.tradingDate(startDate, '起始日期')
    const end = this.tradingDate(endDate, '截止日期')
    const range = `${start === undefined ? '' : `&start_date=${start}`}${end === undefined ? '' : `&end_date=${end}`}`
    return this.readTsp(TSP_READS.indexDaily, `?symbol=${encodeURIComponent(code)}&limit=${size}${range}`)
  }

  async getIndexMinuteBars({ symbol, date }: TspIndexMinuteQuery): Promise<TspResult<TspScalarRow>> {
    const code = this.tspSymbol(symbol)
    const day = this.tradingDate(date, '交易日期')
    return this.readTsp(TSP_READS.indexMinute, `?symbol=${encodeURIComponent(code)}${day === undefined ? '' : `&date=${day}`}`)
  }

  /** 扩展字段名、标签值与检索关键词是上游侧的自由文本（含中文）：只挡控制字符与超长。 */
  private freeText(value: string, maxLength: number, field: string): string {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text.length === 0 || text.length > maxLength || CONTROL_CHAR_RE.test(text)) {
      throw new DataManagementServiceError('action', 400, `${field}无效`)
    }
    return text
  }

  /**
   * 个股维度只读。关键价位按类别分组展平；财务同步状态没有交易品种参数，
   * 五表全 0 行是「上游可用但没同步」的空结果，由注记说清，绝不当故障。
   */
  async getStockLevels({ symbol, days }: TspStockLevelsQuery): Promise<TspResult<TspStockLevel>> {
    const code = this.tspSymbol(symbol)
    const span = this.boundedRange(days, 120, 30, 500, '价位样本天数')
    return this.readTsp(TSP_READS.stockLevels, `?symbol=${encodeURIComponent(code)}&days=${span}`)
  }

  async getFinancialStatus(): Promise<TspResult<TspFinancialTableStatus>> {
    return this.readTsp(TSP_READS.financialStatus)
  }

  /**
   * 概念/行业成分穿透：field 是扩展配置里声明的字段名、value 是完整标签值，两者都必填。
   * 字段名不在配置里时上游回 400，错误信封会带上上游的说明（如「字段 'X' 不存在」）。
   */
  async getDimensionMembers({
    configId,
    field,
    value,
    date,
    limit,
  }: TspDimensionMembersQuery): Promise<TspResult<TspScalarRow>> {
    const dataset = safeId(configId ?? TSP_CONCEPT_DATASET_ID, '扩展数据集标识')
    const column = this.freeText(field, MAX_DIMENSION_PARAM_LENGTH, '扩展字段名')
    const label = this.freeText(value, MAX_DIMENSION_PARAM_LENGTH, '扩展字段值')
    const day = this.tradingDate(date, '快照日期')
    const size = this.boundedRange(limit, 1_000, 1, 10_000, '成分数量')
    return this.readTsp(
      TSP_READS.dimensionMembers,
      `/${encodeURIComponent(dataset)}/dimension-members?field=${encodeURIComponent(column)}&value=${encodeURIComponent(label)}&limit=${size}${day === undefined ? '' : `&date=${day}`}`,
    )
  }

  async getDimensionIntraday({
    configId,
    field,
    value,
    date,
  }: TspDimensionIntradayQuery): Promise<TspResult<TspDimensionIntradayPoint>> {
    const dataset = safeId(configId ?? TSP_CONCEPT_DATASET_ID, '扩展数据集标识')
    const column = this.freeText(field, MAX_DIMENSION_PARAM_LENGTH, '扩展字段名')
    const label = this.freeText(value, MAX_DIMENSION_PARAM_LENGTH, '扩展字段值')
    const day = this.tradingDate(date, '快照日期')
    return this.readTsp(
      TSP_READS.dimensionIntraday,
      `/${encodeURIComponent(dataset)}/dimension-intraday?field=${encodeURIComponent(column)}&value=${encodeURIComponent(label)}${day === undefined ? '' : `&date=${day}`}`,
    )
  }

  /** 拼音首字母、代码、名称都能命中；空关键词在上游只会换来空集合，这里直接判参数无效。 */
  async searchInstruments({ keyword, limit, assetTypes }: TspInstrumentSearchQuery): Promise<TspResult<TspInstrumentMatch>> {
    const text = this.freeText(keyword, MAX_SEARCH_KEYWORD_LENGTH, '检索关键词')
    const size = this.boundedRange(limit, 20, 1, 50, '检索结果数量')
    if (assetTypes !== undefined && (!Array.isArray(assetTypes) || assetTypes.length === 0 || assetTypes.length > 5)) {
      throw new DataManagementServiceError('action', 400, '标的类型列表无效')
    }
    const types = (assetTypes ?? ['stock']).map((assetType) => safeId(assetType, '标的类型')).join(',')
    return this.readTsp(
      TSP_READS.instrumentSearch,
      `?q=${encodeURIComponent(text)}&limit=${size}&asset_types=${encodeURIComponent(types)}`,
    )
  }

  /** 批量查名称：上游收的是裸数组，传 {symbols: [...]} 会被 422 拒绝。 */
  async getInstrumentNames({ symbols }: TspInstrumentNamesQuery): Promise<TspResult<TspInstrumentName>> {
    if (!Array.isArray(symbols) || symbols.length === 0 || symbols.length > MAX_NAME_LOOKUP_SYMBOLS) {
      throw new DataManagementServiceError('action', 400, '标的代码列表无效')
    }
    return this.readTsp(TSP_READS.instrumentNames, '', symbols.map((symbol) => this.tspSymbol(symbol)))
  }

  /**
   * 写侧配套只读。告警、自选与报告库都没有交易品种参数，缓存 TTL 按「刚刚发生了什么」定：
   * 告警与自选行情十几秒，选项与策略库几分钟。全部走同一条 readTsp 通道与四态信封。
   */
  async getAlerts({ days, limit, origin, type }: TspAlertQuery = {}): Promise<TspResult<TspAlertEvent>> {
    const span = this.boundedRange(days, 7, 1, 90, '告警回看天数')
    const size = this.boundedRange(limit, 500, 1, 5_000, '告警数量')
    const from = origin === undefined ? undefined : safeId(origin, '告警来源')
    const kind = type === undefined ? undefined : this.freeText(type, 40, '告警类型')
    return this.readTsp(
      TSP_READS.alerts,
      `?days=${span}&limit=${size}${from === undefined ? '' : `&source=${encodeURIComponent(from)}`}${
        kind === undefined ? '' : `&type=${encodeURIComponent(kind)}`
      }`,
    )
  }

  async listCustomSignals(): Promise<TspResult<TspCustomSignal>> {
    return this.readTsp(TSP_READS.customSignals)
  }

  async getCustomSignalOptions(): Promise<TspResult<TspSignalFieldOption>> {
    return this.readTsp(TSP_READS.customSignalOptions)
  }

  async listStrategies({ assetType, timeframe }: TspStrategyQuery = {}): Promise<TspResult<TspStrategyDefinition>> {
    const asset = safeId(assetType ?? 'stock', '标的类型')
    const frame = safeId(timeframe ?? '1d', '周期')
    return this.readTsp(
      TSP_READS.strategies,
      `?asset_type=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(frame)}`,
    )
  }

  async getStrategyDetail({ strategyId }: TspStrategyDetailQuery): Promise<TspResult<TspStrategyDefinition>> {
    return this.readTsp(TSP_READS.strategyDetail, `/${encodeURIComponent(safeId(strategyId, '策略标识'))}`)
  }

  async getStrategySource({ strategyId }: TspStrategyDetailQuery): Promise<TspResult<TspStrategySource>> {
    return this.readTsp(TSP_READS.strategySource, `/${encodeURIComponent(safeId(strategyId, '策略标识'))}/source`)
  }

  async getWatchlist(): Promise<TspResult<TspWatchlistEntry>> {
    return this.readTsp(TSP_READS.watchlist)
  }

  async getWatchlistEnriched(): Promise<TspResult<TspScalarRow>> {
    return this.readTsp(TSP_READS.watchlistEnriched)
  }

  async getWatchlistGroups(): Promise<TspResult<TspWatchlistGroup>> {
    return this.readTsp(TSP_READS.watchlistGroups)
  }

  async getOcrStatus(): Promise<TspResult<TspOcrStatus>> {
    return this.readTsp(TSP_READS.watchlistOcrStatus)
  }

  async listRecapReports(): Promise<TspResult<TspRecapReport>> {
    return this.readTsp(TSP_READS.recapReports)
  }

  async listStockReports(): Promise<TspResult<TspStockReport>> {
    return this.readTsp(TSP_READS.stockReports)
  }

  async listFinancialReports(): Promise<TspResult<TspFinancialReport>> {
    return this.readTsp(TSP_READS.financialReports)
  }

  /**
   * 自选截图导入：唯一的非 JSON 上游写。图片字节在代理侧就已受独立上限约束，这里再校验一次
   * 类型白名单与体积——服务端是唯一边界，不能指望调用方守规矩。上游的异常文案（含内部路径与
   * 异常字符串）一律不回传浏览器，只按状态码分类成脱敏文案。
   */
  async importWatchlistImage({ data, contentType }: TspWatchlistImage): Promise<TspOcrImport> {
    const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
    if (OCR_IMAGE_TYPES[mime] !== true) throw new DataManagementServiceError('action', 415, '仅支持 JPG / PNG / WebP / BMP / GIF 图片')
    if (data.byteLength === 0) throw new DataManagementServiceError('action', 400, '图片内容为空')
    if (data.byteLength > MAX_OCR_IMAGE_BYTES) throw new DataManagementServiceError('action', 413, '图片超出上限')

    const form = new FormData()
    form.append('file', new Blob([data], { type: mime }), `watchlist.${OCR_IMAGE_EXTENSIONS[mime] ?? 'png'}`)
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (this.authorization !== undefined) headers.Authorization = this.authorization

    let response: Response
    try {
      response = await this.fetcher(new URL(TSP_OCR_IMPORT_PATH, this.baseUrl), {
        method: 'POST',
        body: form,
        headers,
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(OCR_TIMEOUT_MS),
      })
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw new DataManagementServiceError(
        'upstream',
        502,
        timedOut ? '截图识别超时' : '截图识别失败',
        TSP_OCR_IMPORT_PATH,
        undefined,
        timedOut ? 'timeout' : 'transport',
      )
    }
    if (!response.ok) {
      // 400 是「图片不合规」这类用户可改的原因，透出上游的短说明；503 是引擎没装；其余只回状态码。
      const detail =
        PARAMETER_ERROR_STATUSES[response.status] === true
          ? await readBoundedText(response, MAX_UPSTREAM_DETAIL_LENGTH * 4).then(upstreamParameterDetail, () => undefined)
          : undefined
      throw new DataManagementServiceError(
        'upstream',
        502,
        response.status === 503 ? '上游 OCR 引擎不可用' : '截图识别失败',
        TSP_OCR_IMPORT_PATH,
        response.status,
        'status',
        detail,
      )
    }
    const body = await readBoundedText(response, MAX_OCR_RESPONSE_BYTES)
    let payload: unknown
    try {
      payload = JSON.parse(body) as unknown
    } catch {
      throw new DataManagementServiceError('upstream', 502, '截图识别失败', TSP_OCR_IMPORT_PATH, undefined, 'protocol')
    }
    const result = parseTspOcrImport(payload)
    if (result === null) {
      throw new DataManagementServiceError('upstream', 502, '截图识别失败', TSP_OCR_IMPORT_PATH, undefined, 'protocol')
    }
    return result
  }

  /**
   * 策略 AI 构建流：与四条分析流共用通道与解码，只是终止事件带载荷（见 TSP_STRATEGY_BUILD）。
   * 代码原样透传给面板，seam 不解析、不执行——校验要走 validateStrategyCode 交给上游。
   */
  async streamStrategyBuild(
    query: TspStrategyBuildQuery,
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspStrategyBuildFields>>> {
    if (query.step !== 1 && query.step !== 2) throw new DataManagementServiceError('action', 400, '策略构建步骤无效')
    const strategyId = query.strategyId === undefined ? '' : safeId(query.strategyId, '策略标识')
    const backend = this.oneOf(query.executionBackend, STRATEGY_BACKENDS, 'polars_expr', '策略执行后端')
    const text = (value: string | undefined, field: string): string => {
      if (value === undefined) return ''
      const parsed = boundedText(value, MAX_STRATEGY_PROMPT_LENGTH)
      if (parsed === undefined) throw new DataManagementServiceError('action', 400, `${field}无效`)
      return parsed
    }
    return this.openAnalysisStream(
      TSP_STRATEGY_BUILD,
      {
        step: query.step,
        strategy_id: strategyId,
        name: text(query.name, '策略名称'),
        description: text(query.description, '策略说明'),
        direction: query.direction === undefined ? 'long' : safeId(query.direction, '策略方向'),
        rules: text(query.rules, '策略规则描述'),
        execution_backend: backend,
        current_code: query.currentCode === undefined ? '' : this.strategyCode(query.currentCode),
        instruction: text(query.instruction, '修改指令'),
      },
      { step: query.step, strategyId: strategyId === '' ? null : strategyId },
      options,
    )
  }

  /** 现有代码只做体积边界：语法与安全校验归上游，seam 不解析、不执行策略代码。 */
  private strategyCode(code: string): string {
    if (code.length > MAX_STRATEGY_CODE_LENGTH) throw new DataManagementServiceError('action', 400, '策略代码过长')
    return code
  }
}

export function createDataManagementService(options: DataManagementServiceOptions = {}): DataManagementService {
  return new DataManagementService(options)
}
