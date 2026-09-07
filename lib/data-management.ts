import type { TspResult } from './tsp-envelope'
import type {
  TspAnalysisEvent,
  TspFinancialAnalysisFields,
  TspRecapAnalysisFields,
  TspRotationAnalysisFields,
  TspStockAnalysisFields,
} from './tsp-rotation-analysis'
import type {
  TspAbnormalOverviewRecord,
  TspAuctionBenchmarkItem,
  TspConceptRecord,
  TspDailyBar,
  TspDimensionIntradayPoint,
  TspDragonTigerBoardRecord,
  TspFinancialTable,
  TspFinancialTableStatus,
  TspInstrumentMatch,
  TspInstrumentName,
  TspLadderDirection,
  TspLimitUpTier,
  TspMainlineRecord,
  TspMarketOverviewRecord,
  TspMarketSnapshotRow,
  TspMonitorOption,
  TspMonitorRule,
  TspRegimePhaseSegment,
  TspRotationColumn,
  TspScalarRow,
  TspScreenerCacheEntry,
  TspScreenerHit,
  TspScreenerStrategy,
  TspSectorKind,
  TspStockLevel,
} from './tsp-market-flow'

export type JsonRecord = Record<string, unknown>
export type ExtensionMode = 'snapshot' | 'timeseries'
export type ExtensionFieldType = 'string' | 'int' | 'float' | 'bool' | 'date'

export type ExtensionField = {
  name: string
  dtype: ExtensionFieldType
  label: string
}

export type ExtensionMap =
  | { type: 'mapped'; col: string }
  | { type: 'computed'; from: 'symbol' | 'code'; method: 'strip_exchange' | 'append_exchange' }

export type ExtensionDefinition = {
  id: string
  label: string
  mode: ExtensionMode
  fields: ExtensionField[]
  description?: string
  symbolMap?: ExtensionMap
  codeMap?: ExtensionMap
}

export type ExtensionUpdate = Pick<ExtensionDefinition, 'label' | 'fields'> & { description?: string }

export type DataProviderPreferenceKey =
  | 'daily_data_provider'
  | 'adj_factor_provider'
  | 'minute_data_provider'
  | 'depth5_data_provider'
  | 'realtime_data_provider'
  | 'financial_data_provider'

export type DataProviderPreferences = Partial<Record<DataProviderPreferenceKey, string>>

export type DataCapabilitySource = {
  name: string
  display: string
  kind: 'builtin' | 'plugin' | 'custom'
  available: boolean
  status: string
  note: string | null
}

export type DataCapability = {
  id: string
  label: string
  desc: string
  field: string | null
  default: string
  tf_tier: string
  tf_available: boolean
  usable: boolean
  current: string
  current_display: string
  effective: string
  effective_display: string
  candidates: DataCapabilitySource[]
  pending: DataCapabilitySource[]
}

export type DataCapabilityMatrix = {
  tickflow_tier: string
  capabilities: DataCapability[]
}

export type DataAction =
  | { type: 'sync' }
  | { type: 'cancelPipelineJob'; id: string }
  | { type: 'repairDaily'; startDate: string }
  | { type: 'extendHistory'; value: number; unit: 'month' | 'year' }
  | { type: 'clearData'; confirmation: string }
  | { type: 'testEndpoint'; url: string; rounds?: number }
  | { type: 'switchEndpoint'; url: string }
  | { type: 'setRealtime'; enabled: boolean }
  | { type: 'setDataProviders'; providers: DataProviderPreferences }
  | { type: 'setQuoteInterval'; interval: number }
  | {
      type: 'setRealtimeScope'
      stock?: boolean
      etf?: boolean
      index?: boolean
      indexMode?: string
      indexSymbols?: string[]
    }
  | { type: 'refreshIntraday' }
  | { type: 'setSchedule'; schedule: 'pipeline' | 'instruments'; hour: number; minute: number }
  | { type: 'syncIndexInstruments' }
  | { type: 'syncSymbol'; symbol: string; days: number }
  | { type: 'setPullTypes'; aShare: true; index: boolean; etf: boolean }
  | { type: 'setMinuteSync'; enabled: boolean; days: number; segmentDays?: number }
  | { type: 'setPipelineRegime'; enabled: boolean }
  | { type: 'setRegimeBatch'; batchDays?: number; warmupDays?: number }
  | { type: 'syncMinute'; days?: number; extend: boolean }
  | { type: 'clearMinute'; confirmation: string }
  | { type: 'syncIndexDaily'; days: number }
  | { type: 'setEnrichedBatchSize'; size: number }
  | { type: 'setIndexDailyBatchSize'; size: number }
  | { type: 'createExtension'; definition: ExtensionDefinition }
  | { type: 'updateExtension'; id: string; update: ExtensionUpdate }
  | { type: 'deleteExtension'; id: string; confirmation: string }
  | { type: 'runExtension'; id: string }
  | { type: 'testExtensionPull'; id: string }
  | { type: 'fixExtensionSymbol'; id: string }
  | { type: 'rebuildEnriched' }
  | { type: 'refreshCache' }

export type UpstreamAction = {
  path: string
  method: 'POST' | 'PUT' | 'DELETE'
  body?: JsonRecord
}

export type DataMetric = {
  rows?: number
  fields?: number
  earliest_date?: string
  latest_date?: string
  symbols_covered?: number
  trading_days?: number
  latest_as_of?: string | null
  named?: number
}
export type DataStatus = {
  daily?: DataMetric | null
  enriched?: DataMetric | null
  index_daily?: DataMetric | null
  index_enriched?: DataMetric | null
  index_instruments?: DataMetric | null
  etf_daily?: DataMetric | null
  etf_enriched?: DataMetric | null
  etf_instruments?: DataMetric | null
  minute?: DataMetric | null
  adj_factor?: DataMetric | null
  instruments?: DataMetric | null
  financials?: DataMetric | null
  storage?: Record<string, number>
  next_instruments_run?: string | null
  next_pipeline_run?: string | null
  last_instruments_run?: string | null
  last_pipeline_run?: string | null
  checked_at?: string
  indicators_ready?: boolean
}


export type IntradayStatus = {
  enabled?: boolean
  running?: boolean
  paused?: boolean
  mode?: string
  realtime_allowed?: boolean
  watchlist_symbol_count?: number
  interval_s?: number
  symbol_count?: number
  index_symbol_count?: number
  etf_symbol_count?: number
  quote_age_ms?: number | null
  is_trading_hours?: boolean
  is_polling_window?: boolean
  market_phase?: string
  final_sync_done?: boolean
  final_sync_failed?: boolean | null
  last_fetch_ms?: number | null
}

export type PipelineJob = {
  id: string
  status: string
  stage?: string
  progress?: number
  stage_pct?: number
  started_at?: string
  finished_at?: string | null
  duration_s?: number | null
  last_progress_at?: string | null
  timeout_s?: number
  result?: JsonRecord | null
}

export type PipelineJobs = { active_id: string | null; jobs: PipelineJob[] }
export type DataPreferences = JsonRecord
export type DataCapabilities = { label?: string; capabilities: Record<string, JsonRecord> }

export type DataExtension = {
  id: string
  label: string
  mode: ExtensionMode
  fields: ExtensionField[]
  description?: string
  created_at?: string
  updated_at?: string
  latest_sync_date?: string | null
  date_range?: JsonRecord | null
  pull?: {
    enabled?: boolean
    schedule_minutes?: number
    last_run?: string | null
    last_status?: string | null
    last_rows?: number | null
    next_run?: string | null
  }
}

export type DataExtensions = { items: DataExtension[] }
export type DataSchemaTable =
  | 'instruments'
  | 'daily'
  | 'adj_factor'
  | 'enriched'
  | 'minute'
  | 'index_instruments'
  | 'index_daily'
  | 'index_enriched'
  | 'etf_instruments'
  | 'etf_daily'
  | 'etf_enriched'
export type DataSchemaField = { name: string; type: string; desc: string }

export type RegisteredEndpoint = {
  id?: string
  url: string
  label?: string
  region?: string
  description?: string
  premium?: boolean
}
export type QuoteInterval = { interval: number; min_interval: number; max_interval: number }

export type EndpointRegistry = {
  version?: string | number
  description?: string
  healthPath: string
  testRounds: number
  source?: 'remote' | 'fallback'
  endpoints: RegisteredEndpoint[]
}

export type TspDailyQuery = { symbol: string; days?: number; startDate?: string; endDate?: string }
export type TspMinuteQuery = { symbol: string; date?: string }
export type TspFinancialQuery = { symbol: string; table?: TspFinancialTable }
export type TspStrategyListQuery = { assetType?: string; timeframe?: string }
export type TspScreenerPresetQuery = { strategy: string; asOf?: string; assetType?: string }
export type TspScreenerCustomQuery = { conditions: string[]; orderBy?: string; limit?: number; asOf?: string }
export type TspRotationQuery = { kind?: TspSectorKind; days?: number; level?: number }
export type TspLimitUpQuery = { asOf?: string; direction?: TspLadderDirection }
/** 轮动 AI 分析的请求参数；focus 是可选的关注点提示，与矩阵参数同源。 */
export type TspRotationAnalysisQuery = { kind?: TspSectorKind; days?: number; level?: number; focus?: string }

export type TspAbnormalIntradayQuery = { limit?: number }
export type TspAbnormalOverviewQuery = { minCloseness?: number; limit?: number }
export type TspRegimeHistoryQuery = { start?: string; end?: string; limit?: number }
export type TspRegimeStatesQuery = { days?: number }
export type TspRegimePhaseQuery = { start?: string; end?: string }
export type TspMainlineQuery = { kind?: TspSectorKind; start?: string; end?: string; top?: number }
/** 龙虎榜与盘前风向标共用：缺省交易日由上游取最近已发布的一日。 */
export type TspRecapQuery = { date?: string }
export type TspMarketOverviewQuery = { asOf?: string }
export type TspIndexQuotesQuery = { symbols?: string[] }
/** 指数日线走 limit（上游实例不接受 days），日期区间与个股日线同名。 */
export type TspIndexDailyQuery = { symbol: string; limit?: number; startDate?: string; endDate?: string }
export type TspIndexMinuteQuery = { symbol: string; date?: string }

/** 个股维度只读的请求参数。维度成分与维度分时的扩展数据集缺省是实例侧的概念快照。 */
export type TspStockLevelsQuery = { symbol: string; days?: number }
export type TspDimensionMembersQuery = { configId?: string; field: string; value: string; date?: string; limit?: number }
export type TspDimensionIntradayQuery = { configId?: string; field: string; value: string; date?: string }
export type TspInstrumentSearchQuery = { keyword: string; limit?: number; assetTypes?: string[] }
export type TspInstrumentNamesQuery = { symbols: string[] }

/** 三条个股/大盘分析流的请求参数；focus 都是可选的关注点提示。 */
export type TspRecapAnalysisQuery = { asOf?: string; focus?: string }
export type TspStockAnalysisQuery = { symbol: string; focus?: string }
export type TspFinancialAnalysisQuery = { symbol: string; focus?: string }

export interface DataManagementClient {
  getOverview(): Promise<DataOverview>
  getDataStatus(): Promise<DataStatus>
  getRegimeCoverage(): Promise<DataMetric>
  getIntradayStatus(): Promise<IntradayStatus>
  getPreferences(): Promise<DataPreferences>
  getCapabilities(): Promise<DataCapabilities>
  getCapabilityMatrix(): Promise<DataCapabilityMatrix>
  listPipelineJobs(limit?: number): Promise<PipelineJobs>
  getPipelineJob(id: string): Promise<PipelineJob>
  getQuoteInterval(): Promise<QuoteInterval>
  getSchema(table: DataSchemaTable): Promise<DataSchemaField[]>
  listEndpoints(): Promise<EndpointRegistry>
  listExtensions(): Promise<DataExtensions>
  getVersion(): Promise<string>
  execute(action: DataAction): Promise<JsonRecord>

  /**
   * A 股研究读：统一四态信封，只在 A 股交易品种范围内生效，上游失败返回错误态而不是抛出，
   * 面板据此进入显式降级分支，禁止回落 fixture。
   */
  getConcepts(): Promise<TspResult<TspConceptRecord>>
  getDailyBars(query: TspDailyQuery): Promise<TspResult<TspDailyBar>>
  getMinuteBars(query: TspMinuteQuery): Promise<TspResult<TspScalarRow>>
  getFinancials(query: TspFinancialQuery): Promise<TspResult<TspScalarRow>>
  listScreenerStrategies(query?: TspStrategyListQuery): Promise<TspResult<TspScreenerStrategy>>
  runScreenerStrategy(query: TspScreenerPresetQuery): Promise<TspResult<TspScreenerHit>>
  runScreenerConditions(query: TspScreenerCustomQuery): Promise<TspResult<TspScreenerHit>>
  getScreenerCacheSummary(): Promise<TspResult<TspScreenerCacheEntry>>
  getCachedScreenerResult(strategy: string): Promise<TspResult<TspScreenerHit>>
  getMarketSnapshot(): Promise<TspResult<TspMarketSnapshotRow>>
  getRotationMatrix(query?: TspRotationQuery): Promise<TspResult<TspRotationColumn>>
  getLimitUpLadder(query?: TspLimitUpQuery): Promise<TspResult<TspLimitUpTier>>
  getMonitorRules(): Promise<TspResult<TspMonitorRule>>
  getMonitorRuleOptions(): Promise<TspResult<TspMonitorOption>>

  /**
   * 市场级只读：覆盖整个 A 股市场，没有单一交易品种可判，适用性由工作区市场范围门控
   * （见 lib/tsp-market-flow.ts 的 marketUniverseIncludesAShares）。同样是四态信封。
   */
  getAbnormalIntraday(query?: TspAbnormalIntradayQuery): Promise<TspResult<TspScalarRow>>
  getAbnormalOverview(query?: TspAbnormalOverviewQuery): Promise<TspResult<TspAbnormalOverviewRecord>>
  getRegimeLatest(): Promise<TspResult<TspScalarRow>>
  getRegimeHistory(query?: TspRegimeHistoryQuery): Promise<TspResult<TspScalarRow>>
  getRegimeStates(query?: TspRegimeStatesQuery): Promise<TspResult<TspScalarRow>>
  getRegimePhases(query?: TspRegimePhaseQuery): Promise<TspResult<TspRegimePhaseSegment>>
  getRegimeMainline(query?: TspMainlineQuery): Promise<TspResult<TspMainlineRecord>>
  getDragonTiger(query?: TspRecapQuery): Promise<TspResult<TspDragonTigerBoardRecord>>
  getAuctionBenchmark(query?: TspRecapQuery): Promise<TspResult<TspAuctionBenchmarkItem>>
  getMarketOverview(query?: TspMarketOverviewQuery): Promise<TspResult<TspMarketOverviewRecord>>
  getIntradayIndices(query?: TspIndexQuotesQuery): Promise<TspResult<TspScalarRow>>
  getIndexDailyBars(query: TspIndexDailyQuery): Promise<TspResult<TspDailyBar>>
  getIndexMinuteBars(query: TspIndexMinuteQuery): Promise<TspResult<TspScalarRow>>

  /**
   * 个股维度只读：关键价位按类别分组展平，财务同步状态的空结果就是「上游没同步」，
   * 维度成分与分时按扩展数据集穿透，标的检索与批量名称服务于代码/名称互查。
   */
  getStockLevels(query: TspStockLevelsQuery): Promise<TspResult<TspStockLevel>>
  getFinancialStatus(): Promise<TspResult<TspFinancialTableStatus>>
  getDimensionMembers(query: TspDimensionMembersQuery): Promise<TspResult<TspScalarRow>>
  getDimensionIntraday(query: TspDimensionIntradayQuery): Promise<TspResult<TspDimensionIntradayPoint>>
  searchInstruments(query: TspInstrumentSearchQuery): Promise<TspResult<TspInstrumentMatch>>
  getInstrumentNames(query: TspInstrumentNamesQuery): Promise<TspResult<TspInstrumentName>>

  /**
   * 四条分析流：上游是 NDJSON 流，返回事件流而不是四态信封——四态由调用方按已接收内容、
   * 丢弃数与中断信号结算（见 lib/tsp-rotation-analysis.ts）。各流的 meta 字段不同，
   * 事件类型按流声明的字段参数化，解码、结算与上限共用一份。
   */
  streamRotationAnalysis(
    query?: TspRotationAnalysisQuery,
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<TspAnalysisEvent<TspRotationAnalysisFields>>>
  streamRecapAnalysis(
    query?: TspRecapAnalysisQuery,
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<TspAnalysisEvent<TspRecapAnalysisFields>>>
  streamStockAnalysis(
    query: TspStockAnalysisQuery,
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<TspAnalysisEvent<TspStockAnalysisFields>>>
  streamFinancialAnalysis(
    query: TspFinancialAnalysisQuery,
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<TspAnalysisEvent<TspFinancialAnalysisFields>>>
}

export type DataOverview = {
  dataStatus: DataStatus | null
  intradayStatus: IntradayStatus | null
  jobs: PipelineJobs | null
  preferences: DataPreferences | null
  capabilities: DataCapabilities | null
  extensions: DataExtensions | null
  regimeCoverage: DataMetric | null
  version: string | null
  warnings: string[]
  fetchedAt: string
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const EXTENSION_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/
const JOB_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/
const PROVIDER_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/
const CLEAR_CONFIRMATION = 'CLEAR LOCAL MARKET DATA'
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const
const BOOLEAN_PREFERENCE_KEYS = [
  'realtime_quotes_enabled',
  'realtime_allowed',
  'minute_sync_enabled',
  'pipeline_pull_a_share',
  'pipeline_pull_etf',
  'pipeline_pull_index',
  'pipeline_regime_enabled',
  'realtime_pull_stock',
  'realtime_pull_etf',
  'realtime_pull_index',
] as const
const INTEGER_PREFERENCE_KEYS = [
  'minute_sync_days',
  'minute_sync_segment_days',
  'enriched_batch_size',
  'index_daily_batch_size',
] as const
const PROVIDER_PREFERENCE_KEYS = [
  'daily_data_provider',
  'adj_factor_provider',
  'minute_data_provider',
  'depth5_data_provider',
  'realtime_data_provider',
  'financial_data_provider',
] as const satisfies readonly DataProviderPreferenceKey[]
const SYMBOL_RE = /^\d{6}\.(?:SH|SZ|BJ)$/
const SCHEDULE_PREFERENCE_KEYS = ['pipeline_schedule', 'instruments_schedule'] as const

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function canonicalEndpointUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() !== value) return null

  try {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== '/' && url.pathname !== '')
    ) {
      return null
    }
    return url.origin
  } catch {
    return null
  }
}

function isValidCalendarDate(value: string): boolean {
  const match = DATE_RE.exec(value)
  if (!match) return false

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false

  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const maxDay = month === 2 && isLeapYear ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0)
  return day <= maxDay
}

function assertBoolean(value: unknown, field: string): asserts value is boolean {
  if (typeof value !== 'boolean') throw new Error(`${field} 必须是布尔值`)
}

function assertInteger(value: unknown, field: string, min: number, max: number): asserts value is number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`${field}必须是 ${min} 到 ${max} 的整数`)
  }
}

function parseRealtimeScope(input: Record<string, unknown>): Extract<DataAction, { type: 'setRealtimeScope' }> {
  const action: Extract<DataAction, { type: 'setRealtimeScope' }> = { type: 'setRealtimeScope' }
  for (const [inputKey, actionKey] of [
    ['stock', 'stock'],
    ['etf', 'etf'],
    ['index', 'index'],
  ] as const) {
    if (input[inputKey] === undefined) continue
    assertBoolean(input[inputKey], `${inputKey} 实时范围`)
    action[actionKey] = input[inputKey]
  }
  if (input.indexMode !== undefined) {
    const indexMode = parseBoundedText(input.indexMode, '指数实时模式', 32)!
    if (!PROVIDER_ID_RE.test(indexMode)) throw new Error('指数实时模式无效')
    action.indexMode = indexMode
  }
  if (input.indexSymbols !== undefined) {
    if (!Array.isArray(input.indexSymbols) || input.indexSymbols.length > 50) throw new Error('指数实时标的无效')
    const symbols = input.indexSymbols.map((symbol) => {
      if (typeof symbol !== 'string' || !SYMBOL_RE.test(symbol)) throw new Error('指数实时标的无效')
      return symbol
    })
    if (new Set(symbols).size !== symbols.length) throw new Error('指数实时标的不能重复')
    action.indexSymbols = symbols
  }
  if (Object.keys(action).length === 1) throw new Error('实时行情范围不能为空')
  return action
}

function parseExtensionId(value: unknown): string {
  if (typeof value !== 'string' || !EXTENSION_ID_RE.test(value)) throw new Error('扩展数据标识无效')
  return value
}

function parsePipelineJobId(value: unknown): string {
  if (typeof value !== 'string' || !JOB_ID_RE.test(value)) throw new Error('任务标识无效')
  return value
}

function parseBoundedText(value: unknown, field: string, maxLength: number, optional = false): string | undefined {
  if (optional && (value === undefined || value === '')) return undefined
  if (typeof value !== 'string' || value.trim() !== value || value.length < 1 || value.length > maxLength) {
    throw new Error(`${field}无效`)
  }
  return value
}

function parseExtensionFields(value: unknown): ExtensionField[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('扩展字段无效')
  const names = new Set<string>()
  const fields = value.map((candidate) => {
    if (!isObject(candidate)) throw new Error('扩展字段无效')
    const name = parseBoundedText(candidate.name, '扩展字段名', 80)!
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || names.has(name)) throw new Error('扩展字段名无效')
    names.add(name)
    if (!['string', 'int', 'float', 'bool', 'date'].includes(String(candidate.dtype))) throw new Error('扩展字段类型无效')
    return {
      name,
      dtype: candidate.dtype as ExtensionFieldType,
      label: parseBoundedText(candidate.label, '扩展字段标签', 120)!,
    }
  })
  const requiredFields: ExtensionField[] = []
  if (!names.has('symbol')) requiredFields.push({ name: 'symbol', dtype: 'string', label: '标的代码' })
  if (!names.has('code')) requiredFields.push({ name: 'code', dtype: 'string', label: '代码' })
  if (requiredFields.length + fields.length > 100) throw new Error('扩展字段无效')
  return [...requiredFields, ...fields]
}

function parseExtensionMap(value: unknown, fieldNames: Set<string>): ExtensionMap | undefined {
  if (value === undefined) return undefined
  if (!isObject(value)) throw new Error('扩展映射无效')
  if (value.type === 'mapped') {
    if (typeof value.col !== 'string' || !fieldNames.has(value.col)) throw new Error('扩展映射字段无效')
    return { type: 'mapped', col: value.col }
  }
  if (
    value.type === 'computed' &&
    ((value.from === 'symbol' && value.method === 'strip_exchange') ||
      (value.from === 'code' && value.method === 'append_exchange'))
  ) {
    return { type: 'computed', from: value.from, method: value.method }
  }
  throw new Error('扩展映射无效')
}

function parseExtensionDefinition(value: unknown): ExtensionDefinition {
  if (!isObject(value)) throw new Error('扩展定义无效')
  const fields = parseExtensionFields(value.fields)
  const fieldNames = new Set(fields.map(({ name }) => name))
  if (value.mode !== 'snapshot' && value.mode !== 'timeseries') throw new Error('扩展数据模式无效')
  const definition: ExtensionDefinition = {
    id: parseExtensionId(value.id),
    label: parseBoundedText(value.label, '扩展名称', 120)!,
    mode: value.mode,
    fields,
  }
  const description = parseBoundedText(value.description, '扩展说明', 500, true)
  const symbolMap = parseExtensionMap(value.symbolMap, fieldNames)
  const codeMap = parseExtensionMap(value.codeMap, fieldNames)
  if (description !== undefined) definition.description = description
  if (symbolMap !== undefined) definition.symbolMap = symbolMap
  if (codeMap !== undefined) definition.codeMap = codeMap
  return definition
}

function parseExtensionUpdate(value: unknown): ExtensionUpdate {
  if (!isObject(value)) throw new Error('扩展更新无效')
  const update: ExtensionUpdate = {
    label: parseBoundedText(value.label, '扩展名称', 120)!,
    fields: parseExtensionFields(value.fields),
  }
  const description = parseBoundedText(value.description, '扩展说明', 500, true)
  if (description !== undefined) update.description = description
  return update
}

function parseDataProviders(value: unknown): Extract<DataAction, { type: 'setDataProviders' }> {
  if (!isObject(value)) throw new Error('数据源路由参数无效')
  const providers: DataProviderPreferences = {}
  for (const key of PROVIDER_PREFERENCE_KEYS) {
    if (value[key] === undefined) continue
    if (typeof value[key] !== 'string' || !PROVIDER_ID_RE.test(value[key])) throw new Error('数据源标识无效')
    providers[key] = value[key]
  }
  if (Object.keys(providers).length === 0) throw new Error('至少选择一个数据集路由')
  return { type: 'setDataProviders', providers }
}
export function parseDataAction(input: unknown): DataAction {
  if (!isObject(input) || typeof input.type !== 'string') throw new Error('缺少操作类型')

  switch (input.type) {
    case 'sync':
    case 'cancelPipelineJob':
    case 'refreshIntraday':
    case 'rebuildEnriched':
    case 'syncIndexInstruments':
    case 'refreshCache':
      return input.type === 'cancelPipelineJob'
        ? { type: 'cancelPipelineJob', id: parsePipelineJobId(input.id) }
        : { type: input.type }
    case 'repairDaily': {
      if (typeof input.startDate !== 'string' || !isValidCalendarDate(input.startDate)) {
        throw new Error('起始日期必须是有效的 YYYY-MM-DD 日期')
      }
      if (input.startDate > new Date().toISOString().slice(0, 10)) throw new Error('起始日期不能晚于今天')
      return { type: 'repairDaily', startDate: input.startDate }
    }
    case 'extendHistory': {
      if (input.unit !== 'month' && input.unit !== 'year') throw new Error('扩展单位无效')
      assertInteger(input.value, '扩展范围', 1, input.unit === 'year' ? 10 : 36)
      return { type: 'extendHistory', value: input.value, unit: input.unit }
    }
    case 'clearData':
      if (input.confirmation !== CLEAR_CONFIRMATION) throw new Error('清除确认短语不匹配')
      return { type: 'clearData', confirmation: CLEAR_CONFIRMATION }
    case 'testEndpoint': {
      const url = canonicalEndpointUrl(input.url)
      if (url === null) throw new Error('端点必须是已登记的 HTTPS 地址')
      return { type: 'testEndpoint', url }
    }
    case 'switchEndpoint': {
      const url = canonicalEndpointUrl(input.url)
      if (url === null) throw new Error('端点必须是已登记的 HTTPS 地址')
      return { type: 'switchEndpoint', url }
    }
    case 'setRealtime':
      assertBoolean(input.enabled, '实时行情开关')
      return { type: 'setRealtime', enabled: input.enabled }
    case 'setQuoteInterval':
      if (typeof input.interval !== 'number' || !Number.isFinite(input.interval) || input.interval < 0.5 || input.interval > 60) {
        throw new Error('轮询间隔必须在 0.5 到 60 秒之间')
      }
      return { type: 'setQuoteInterval', interval: input.interval }
    case 'setRealtimeScope':
      return parseRealtimeScope(input)
    case 'setMinuteSync': {
      assertBoolean(input.enabled, '分钟线同步开关')
      assertInteger(input.days, '分钟线同步天数', 1, 30)
      if (input.segmentDays !== undefined) assertInteger(input.segmentDays, '分钟线分段天数', 5, 30)
      return {
        type: 'setMinuteSync',
        enabled: input.enabled,
        days: input.days,
        ...(input.segmentDays === undefined ? {} : { segmentDays: input.segmentDays }),
      }
    }
    case 'syncMinute':
      assertBoolean(input.extend, '分钟线扩展开关')
      if (input.days !== undefined) assertInteger(input.days, '分钟线同步范围', 1, 365)
      return {
        type: 'syncMinute',
        extend: input.extend,
        ...(input.days === undefined ? {} : { days: input.days }),
      }
    case 'clearMinute':
      if (input.confirmation !== CLEAR_CONFIRMATION) throw new Error('清除确认短语不匹配')
      return { type: 'clearMinute', confirmation: CLEAR_CONFIRMATION }
    case 'syncIndexDaily':
      assertInteger(input.days, '指数同步范围', 1, 3650)
      return { type: 'syncIndexDaily', days: input.days }
    case 'setEnrichedBatchSize':
    case 'setIndexDailyBatchSize':
      assertInteger(input.size, '批处理大小', 1, 10_000)
      return { type: input.type, size: input.size }
    case 'setDataProviders':
      return parseDataProviders(input.providers)
    case 'syncSymbol':
      if (typeof input.symbol !== 'string' || !SYMBOL_RE.test(input.symbol)) throw new Error('证券标识无效')
      assertInteger(input.days, '证券同步范围', 1, 3650)
      return { type: 'syncSymbol', symbol: input.symbol, days: input.days }
    case 'setSchedule':
      if (input.schedule !== 'pipeline' && input.schedule !== 'instruments') throw new Error('调度类型无效')
      assertInteger(input.hour, '小时', 0, 23)
      assertInteger(input.minute, '分钟', 0, 59)
      return { type: 'setSchedule', schedule: input.schedule, hour: input.hour, minute: input.minute }
    case 'setPullTypes':
      if (input.aShare !== true) throw new Error('A 股基础数据不能关闭')
      assertBoolean(input.index, '指数数据开关')
      assertBoolean(input.etf, 'ETF 数据开关')
      return { type: 'setPullTypes', aShare: true, index: input.index, etf: input.etf }
    case 'setPipelineRegime':
      assertBoolean(input.enabled, '市场环境计算开关')
      return { type: 'setPipelineRegime', enabled: input.enabled }
    case 'setRegimeBatch': {
      if (input.batchDays === undefined && input.warmupDays === undefined) throw new Error('市场环境批处理参数不能为空')
      if (input.batchDays !== undefined) assertInteger(input.batchDays, '市场环境批处理天数', 25, 500)
      if (input.warmupDays !== undefined) assertInteger(input.warmupDays, '市场环境预热天数', 35, 90)
      return {
        type: 'setRegimeBatch',
        ...(input.batchDays === undefined ? {} : { batchDays: input.batchDays }),
        ...(input.warmupDays === undefined ? {} : { warmupDays: input.warmupDays }),
      }
    }
    case 'createExtension':
      return { type: 'createExtension', definition: parseExtensionDefinition(input.definition) }
    case 'updateExtension':
      return { type: 'updateExtension', id: parseExtensionId(input.id), update: parseExtensionUpdate(input.update) }
    case 'deleteExtension': {
      const id = parseExtensionId(input.id)
      if (input.confirmation !== id) throw new Error('删除扩展确认不匹配')
      return { type: 'deleteExtension', id, confirmation: id }
    }
    case 'runExtension':
    case 'testExtensionPull':
    case 'fixExtensionSymbol':
      return { type: input.type, id: parseExtensionId(input.id) }
    default:
      throw new Error('不支持的数据管理操作')
  }
}

export function toUpstreamAction(action: DataAction): UpstreamAction {
  switch (action.type) {
    case 'sync':
      return { path: '/api/pipeline/run', method: 'POST' }
    case 'cancelPipelineJob':
      return { path: `/api/pipeline/jobs/${encodeURIComponent(action.id)}/cancel`, method: 'POST' }
    case 'repairDaily':
      return { path: '/api/kline/repair_daily', method: 'POST', body: { start_date: action.startDate } }
    case 'extendHistory':
      return { path: '/api/kline/extend_history', method: 'POST', body: { value: action.value, unit: action.unit } }
    case 'clearData':
      return { path: '/api/data/clear', method: 'POST' }
    case 'testEndpoint':
      return {
        path: '/api/settings/test_endpoint',
        method: 'POST',
        body: action.rounds === undefined ? { url: action.url } : { url: action.url, rounds: action.rounds },
      }
    case 'switchEndpoint':
      return { path: '/api/settings/switch_endpoint', method: 'POST', body: { url: action.url } }
    case 'setRealtime':
      return {
        path: '/api/settings/preferences/realtime-quotes',
        method: 'PUT',
        body: { realtime_quotes_enabled: action.enabled },
      }
    case 'setDataProviders':
      return {
        path: '/api/settings/preferences/data-providers',
        method: 'PUT',
        body: action.providers,
      }
    case 'setQuoteInterval':
      return {
        path: '/api/settings/preferences/quote-interval',
        method: 'PUT',
        body: { interval: action.interval },
      }
    case 'setRealtimeScope':
      return {
        path: '/api/settings/preferences/realtime-quote-scope',
        method: 'PUT',
        body: {
          ...(action.stock === undefined ? {} : { realtime_pull_stock: action.stock }),
          ...(action.etf === undefined ? {} : { realtime_pull_etf: action.etf }),
          ...(action.index === undefined ? {} : { realtime_pull_index: action.index }),
          ...(action.indexMode === undefined ? {} : { realtime_index_mode: action.indexMode }),
          ...(action.indexSymbols === undefined ? {} : { realtime_index_symbols: action.indexSymbols }),
        },
      }
    case 'refreshIntraday':
      return { path: '/api/intraday/refresh', method: 'POST' }
    case 'setMinuteSync':
      return {
        path: '/api/settings/preferences/minute-sync',
        method: 'PUT',
        body: {
          minute_sync_enabled: action.enabled,
          minute_sync_days: action.days,
          ...(action.segmentDays === undefined ? {} : { minute_sync_segment_days: action.segmentDays }),
        },
      }
    case 'syncMinute':
      return {
        path: '/api/kline/sync_minute',
        method: 'POST',
        body: {
          ...(action.days === undefined ? {} : { days: action.days }),
          ...(action.extend ? { extend: true } : {}),
        },
      }
    case 'clearMinute':
      return { path: '/api/kline/clear_minute', method: 'POST', body: { confirm: true } }
    case 'syncIndexDaily':
      return { path: `/api/index/sync_daily?days=${action.days}`, method: 'POST' }
    case 'setEnrichedBatchSize':
      return {
        path: '/api/settings/preferences/enriched-batch-size',
        method: 'PUT',
        body: { size: action.size },
      }
    case 'syncIndexInstruments':
      return { path: '/api/index/sync_instruments', method: 'POST' }
    case 'syncSymbol':
      return {
        path: `/api/kline/sync?symbol=${encodeURIComponent(action.symbol)}&days=${action.days}`,
        method: 'POST',
      }
    case 'setIndexDailyBatchSize':
      return {
        path: '/api/settings/preferences/index-daily-batch-size',
        method: 'PUT',
        body: { size: action.size },
      }
    case 'setSchedule':
      return {
        path: `/api/settings/preferences/${action.schedule === 'pipeline' ? 'pipeline' : 'instruments'}-schedule`,
        method: 'PUT',
        body: { hour: action.hour, minute: action.minute },
      }
    case 'setPullTypes':
      return {
        path: '/api/settings/preferences/pipeline-pull-types',
        method: 'PUT',
        body: {
          pipeline_pull_a_share: true,
          pipeline_pull_index: action.index,
          pipeline_pull_etf: action.etf,
        },
      }
    case 'createExtension':
      return {
        path: '/api/ext-data',
        method: 'POST',
        body: {
          id: action.definition.id,
          label: action.definition.label,
          mode: action.definition.mode,
          fields: action.definition.fields,
          ...(action.definition.description === undefined ? {} : { description: action.definition.description }),
          ...(action.definition.symbolMap === undefined ? {} : { symbol_map: action.definition.symbolMap }),
          ...(action.definition.codeMap === undefined ? {} : { code_map: action.definition.codeMap }),
        },
      }
    case 'updateExtension':
      return {
        path: `/api/ext-data/${encodeURIComponent(action.id)}`,
        method: 'PUT',
        body: {
          label: action.update.label,
          fields: action.update.fields,
          description: action.update.description ?? '',
        },
      }
    case 'setPipelineRegime':
      return {
        path: '/api/settings/preferences/pipeline-regime-enabled',
        method: 'PUT',
        body: { pipeline_regime_enabled: action.enabled },
      }
    case 'setRegimeBatch':
      return {
        path: '/api/settings/preferences/regime-batch-params',
        method: 'PUT',
        body: {
          ...(action.batchDays === undefined ? {} : { batch_days: action.batchDays }),
          ...(action.warmupDays === undefined ? {} : { warmup_days: action.warmupDays }),
        },
      }
    case 'deleteExtension':
      return { path: `/api/ext-data/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    case 'testExtensionPull':
      return { path: `/api/ext-data/${encodeURIComponent(action.id)}/pull/test`, method: 'POST' }
    case 'fixExtensionSymbol':
      return { path: `/api/ext-data/${encodeURIComponent(action.id)}/fix-symbol`, method: 'POST' }
    case 'runExtension':
      return { path: `/api/ext-data/${encodeURIComponent(action.id)}/pull/run`, method: 'POST' }
    case 'rebuildEnriched':
      return { path: '/api/kline/rebuild_enriched', method: 'POST' }
    case 'refreshCache':
      return { path: '/api/data/refresh-cache', method: 'POST' }
  }
}

export function sanitizePreferences(input: unknown): Record<string, unknown> | null {
  if (!isObject(input)) return null

  const sanitized: Record<string, unknown> = {}
  for (const key of BOOLEAN_PREFERENCE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, key) && typeof input[key] === 'boolean') sanitized[key] = input[key]
  }
  for (const key of INTEGER_PREFERENCE_KEYS) {
    const value = input[key]
    if (Object.prototype.hasOwnProperty.call(input, key) && Number.isSafeInteger(value) && (value as number) >= 0) {
      sanitized[key] = value
    }
  }
  for (const key of PROVIDER_PREFERENCE_KEYS) {
    const value = input[key]
    if (Object.prototype.hasOwnProperty.call(input, key) && typeof value === 'string' && PROVIDER_ID_RE.test(value)) {
      sanitized[key] = value
    }
  }
  for (const key of SCHEDULE_PREFERENCE_KEYS) {
    const value = input[key]
    if (
      Object.prototype.hasOwnProperty.call(input, key) &&
      isObject(value) &&
      Object.prototype.hasOwnProperty.call(value, 'hour') &&
      Object.prototype.hasOwnProperty.call(value, 'minute') &&
      Number.isInteger(value.hour) &&
      Number.isInteger(value.minute) &&
      (value.hour as number) >= 0 &&
      (value.hour as number) <= 23 &&
      (value.minute as number) >= 0 &&
      (value.minute as number) <= 59
    ) {
      sanitized[key] = { hour: value.hour, minute: value.minute }
    }
  }
  if (
    Object.prototype.hasOwnProperty.call(input, 'realtime_index_mode') &&
    typeof input.realtime_index_mode === 'string' &&
    PROVIDER_ID_RE.test(input.realtime_index_mode)
  ) {
    sanitized.realtime_index_mode = input.realtime_index_mode
  }
  if (
    Object.prototype.hasOwnProperty.call(input, 'realtime_index_symbols') &&
    Array.isArray(input.realtime_index_symbols) &&
    input.realtime_index_symbols.length <= 50 &&
    input.realtime_index_symbols.every((symbol) => typeof symbol === 'string' && SYMBOL_RE.test(symbol))
  ) {
    sanitized.realtime_index_symbols = [...new Set(input.realtime_index_symbols)]
  }

  return sanitized
}

export function mutationHasSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return false

  try {
    const source = new URL(origin)
    const target = new URL(request.url)
    const sourceHostname = source.hostname.toLowerCase()
    const targetHostname = target.hostname.toLowerCase()
    const sourceIsLoopback =
      sourceHostname === 'localhost' || sourceHostname === '127.0.0.1' || sourceHostname === '[::1]'
    const targetIsLoopback =
      targetHostname === 'localhost' || targetHostname === '127.0.0.1' || targetHostname === '[::1]'
    return sourceIsLoopback && targetIsLoopback && source.protocol === target.protocol && source.port === target.port
  } catch {
    return false
  }
}

export const dataClearConfirmation = CLEAR_CONFIRMATION
