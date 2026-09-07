import type { TspResult } from './tsp-envelope'
import type {
  TspAnalysisEvent,
  TspFinancialAnalysisFields,
  TspRecapAnalysisFields,
  TspRotationAnalysisFields,
  TspStockAnalysisFields,
  TspStrategyBuildFields,
} from './tsp-rotation-analysis'
import { toTspSymbol } from './tsp-market-flow'
import type {
  TspAbnormalOverviewRecord,
  TspAlertEvent,
  TspAuctionBenchmarkItem,
  TspConceptRecord,
  TspCustomSignal,
  TspDailyBar,
  TspDimensionIntradayPoint,
  TspDragonTigerBoardRecord,
  TspFinancialReport,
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
  TspOcrImport,
  TspOcrStatus,
  TspRecapReport,
  TspRegimePhaseSegment,
  TspRotationColumn,
  TspScalarRow,
  TspScreenerCacheEntry,
  TspScreenerHit,
  TspScreenerStrategy,
  TspSectorKind,
  TspSignalFieldOption,
  TspStockLevel,
  TspStockReport,
  TspStrategyDefinition,
  TspStrategySource,
  TspWatchlistEntry,
  TspWatchlistGroup,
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
  // ── 写侧（R2-A3）：告警历史、监控规则、封单模拟/触发、三个报告库、自选、信号库、策略 ──
  // 规则、信号、策略覆盖与报告关键价位沿用**上游自身的字段命名**：驱动这些表单的选项端点
  // （monitor-rules/options、custom-signals/options、strategies）回的就是这套键名，
  // 在 seam 上再翻译一遍只会让两侧命名漂移。字段白名单与取值校验在 parseDataAction 里。
  | { type: 'clearAlerts'; confirmation: string }
  | { type: 'deleteAlert'; ts: number }
  | { type: 'saveMonitorRule'; rule: JsonRecord }
  | { type: 'deleteMonitorRule'; id: string }
  /** 封单规则模拟：不落盘、不推送，只回命中与未命中的原因。 */
  | { type: 'testLadderRules' }
  /** 封单规则真实触发：落盘 alerts.jsonl + SSE + 飞书推送，破坏性操作。 */
  | { type: 'triggerLadderAlerts'; confirmation: string }
  | { type: 'saveRecapReport'; report: JsonRecord }
  | { type: 'deleteRecapReport'; id: string }
  | { type: 'saveStockReport'; report: JsonRecord }
  | { type: 'deleteStockReport'; id: string }
  | { type: 'saveFinancialReport'; report: JsonRecord }
  | { type: 'deleteFinancialReport'; id: string }
  | { type: 'addWatchlistSymbol'; symbol: string; note: string; groupId: string | null }
  | { type: 'addWatchlistSymbols'; symbols: string[]; note: string; groupId: string | null }
  | { type: 'removeWatchlistSymbol'; symbol: string }
  | { type: 'moveWatchlistSymbolToTop'; symbol: string }
  | { type: 'setWatchlistSymbolGroup'; symbol: string; groupId: string | null }
  | { type: 'createWatchlistGroup'; name: string; color: string | null }
  | { type: 'renameWatchlistGroup'; id: string; name: string; color: string | null }
  | { type: 'reorderWatchlistGroups'; orderedIds: string[] }
  | { type: 'deleteWatchlistGroup'; id: string }
  | { type: 'clearWatchlistGroup'; id: string }
  | { type: 'addWatchlistGroupMember'; id: string; symbol: string }
  | { type: 'removeWatchlistGroupMember'; id: string; symbol: string }
  | { type: 'saveCustomSignal'; signal: JsonRecord }
  | { type: 'deleteCustomSignal'; id: string }
  /** 自然语言 → 信号条件：上游不落盘，只回 {name, conditions} 供表单回填。 */
  | { type: 'generateCustomSignal'; description: string }
  /** merge=true 走 PATCH（合并覆盖），false 走 POST（整体替换）。 */
  | { type: 'saveStrategyConfig'; strategyId: string; overrides: JsonRecord; merge: boolean }
  | { type: 'resetStrategyConfig'; strategyId: string }
  /** 代码校验一律交给上游：seam 不解析、不执行策略代码，只转发并展示上游判定。 */
  | { type: 'validateStrategyCode'; code: string; strategyId: string; name: string; description: string }
  | {
      type: 'saveStrategyCode'
      code: string
      strategyId: string
      targetSource: 'ai' | 'custom'
      mode: 'create' | 'update'
      name: string
      description: string
    }
  | {
      type: 'saveCompositeStrategy'
      strategyId: string
      children: Array<{ strategyId: string; weight: number }>
      mergeMode: 'union' | 'intersect'
      minConfirm: number
      mode: 'create' | 'update'
      name: string
      description: string
    }
  | { type: 'deleteStrategy'; id: string; confirmation: string }
  | { type: 'reloadStrategies' }

export type UpstreamAction = {
  path: string
  /** PATCH 只有策略配置的合并覆盖用到（上游同路径区分整体替换与合并）。 */
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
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

/** 写侧配套只读的请求参数。 */
export type TspAlertQuery = { days?: number; limit?: number; origin?: string; type?: string }
export type TspStrategyQuery = { assetType?: string; timeframe?: string }
export type TspStrategyDetailQuery = { strategyId: string }

/**
 * 自选截图导入：浏览器把图片字节交给代理，代理组装上游要的 multipart。上限单独设，
 * 与 16 KiB 的 JSON 变更体不共用——图片必然更大，但同样必须有硬上限。
 */
export type TspWatchlistImage = { data: Uint8Array<ArrayBuffer>; contentType: string }

/** 策略 AI 构建的两步请求：step1 从需求描述生成，step2 按指令改现有代码。 */
export type TspStrategyBuildQuery = {
  step: 1 | 2
  strategyId?: string
  name?: string
  description?: string
  direction?: string
  rules?: string
  executionBackend?: 'polars_expr' | 'matrix_native'
  currentCode?: string
  instruction?: string
}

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
   * 写侧配套只读：告警历史、自定义信号与字段选项、策略列表/详情/源码、自选与分组、
   * OCR 引擎状态、三个报告库。同样是四态信封，同样不进入变更限流。
   */
  getAlerts(query?: TspAlertQuery): Promise<TspResult<TspAlertEvent>>
  listCustomSignals(): Promise<TspResult<TspCustomSignal>>
  getCustomSignalOptions(): Promise<TspResult<TspSignalFieldOption>>
  listStrategies(query?: TspStrategyQuery): Promise<TspResult<TspStrategyDefinition>>
  getStrategyDetail(query: TspStrategyDetailQuery): Promise<TspResult<TspStrategyDefinition>>
  getStrategySource(query: TspStrategyDetailQuery): Promise<TspResult<TspStrategySource>>
  getWatchlist(): Promise<TspResult<TspWatchlistEntry>>
  getWatchlistEnriched(): Promise<TspResult<TspScalarRow>>
  getWatchlistGroups(): Promise<TspResult<TspWatchlistGroup>>
  getOcrStatus(): Promise<TspResult<TspOcrStatus>>
  listRecapReports(): Promise<TspResult<TspRecapReport>>
  listStockReports(): Promise<TspResult<TspStockReport>>
  listFinancialReports(): Promise<TspResult<TspFinancialReport>>

  /**
   * 自选截图导入：唯一的非 JSON 写入。上游只回识别候选，不写自选——写入要用户确认后
   * 走 addWatchlistSymbols。上游异常只回脱敏文案，内部路径与异常细节不回传浏览器。
   */
  importWatchlistImage(image: TspWatchlistImage): Promise<TspOcrImport>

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
  /** 策略 AI 构建流：终止事件带上游对生成代码的判定，代码本身只透传，不在 seam 解析。 */
  streamStrategyBuild(
    query: TspStrategyBuildQuery,
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<TspAnalysisEvent<TspStrategyBuildFields>>>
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
/** 写侧自由结构（规则子块、策略覆盖、报告关键价位）的转发上限：限深、限宽、限文本。 */
const MAX_BLOB_DEPTH = 4
const MAX_BLOB_KEYS = 80
const MAX_BLOB_KEY_LENGTH = 80
const MAX_BLOB_ITEMS = 400
const MAX_BLOB_TEXT_LENGTH = 500
const MAX_RULE_SYMBOLS = 200
const MAX_SIGNAL_CONDITIONS = 20
const MAX_SIGNAL_DAYS = 1_000
const MAX_REPORT_CONTENT_LENGTH = 200_000
const MAX_STRATEGY_CODE_LENGTH = 200_000
const MAX_STRATEGY_CHILDREN = 20
const MAX_WATCHLIST_BATCH = 200
const MAX_WATCHLIST_GROUPS = 100
const MAX_SIGNAL_DESCRIPTION_LENGTH = 500
/** 封单真实触发要的确认短语：与清空数据同级，避免误点就把预警推到飞书。 */
const TRIGGER_LADDER_CONFIRMATION = 'TRIGGER LADDER ALERTS'
/** 毫秒时间戳上界（公元 33658 年）：挡住把秒当毫秒传上来的删除请求。 */
const MAX_EPOCH_MS = 1e15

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

/** 上游侧的安全标识（规则 id、策略 id、报告 id、分组 id）共用一套字符集与长度上限。 */
function parseSafeId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !EXTENSION_ID_RE.test(value)) throw new Error(`${field}无效`)
  return value
}

/** 自选与报告的交易品种：A 股门控在这里生效，写请求同样不接受港美股与无后缀代码。 */
function parseTradingSymbol(value: unknown): string {
  const symbol = toTspSymbol(value)
  if (symbol === null) throw new Error('A 股交易品种代码无效')
  return symbol
}

/**
 * 上游自有 schema 的自由结构（规则的 sector_targets / basic_filter、策略覆盖、报告关键价位）：
 * 逐层限深、限键数、限文本长度后原样转发。不翻译键名——这些键就是上游选项端点给出的键。
 */
function parseJsonValue(value: unknown, field: string, depth: number): unknown {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${field}含无效数值`)
    return value
  }
  if (typeof value === 'string') {
    if (value.length > MAX_BLOB_TEXT_LENGTH) throw new Error(`${field}含过长文本`)
    return value
  }
  if (depth >= MAX_BLOB_DEPTH) throw new Error(`${field}嵌套过深`)
  if (Array.isArray(value)) {
    if (value.length > MAX_BLOB_ITEMS) throw new Error(`${field}条目过多`)
    return value.map((item) => parseJsonValue(item, field, depth + 1))
  }
  if (isObject(value)) {
    const entries = Object.entries(value)
    if (entries.length > MAX_BLOB_KEYS) throw new Error(`${field}字段过多`)
    return Object.fromEntries(
      entries.map(([key, item]) => {
        if (key.length > MAX_BLOB_KEY_LENGTH) throw new Error(`${field}字段名过长`)
        return [key, parseJsonValue(item, field, depth + 1)]
      }),
    )
  }
  throw new Error(`${field}含不支持的值`)
}

function parseJsonObject(value: unknown, field: string): JsonRecord {
  if (!isObject(value)) throw new Error(`${field}无效`)
  return parseJsonValue(value, field, 0) as JsonRecord
}

function parseStringList(value: unknown, field: string, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw new Error(`${field}无效`)
  return value.map((item) => {
    if (typeof item !== 'string' || item.length === 0 || item.length > maxLength) throw new Error(`${field}无效`)
    return item
  })
}

/**
 * 监控规则的字段白名单：键取自上游 RuleModel，未登记的键一律拒绝，不做静默丢弃——
 * 静默丢弃会让用户以为存进去了。id / name / type 必填，其余缺省由上游的 pydantic 默认值给。
 */
type MonitorRuleField = {
  kind: 'text' | 'boolean' | 'number' | 'integer' | 'symbols' | 'texts' | 'json'
  max?: number
  nullable?: true
}

const MONITOR_RULE_FIELDS: Record<string, MonitorRuleField> = {
  name: { kind: 'text', max: 120 },
  type: { kind: 'text', max: 40 },
  enabled: { kind: 'boolean' },
  asset_type: { kind: 'text', max: 40 },
  scope: { kind: 'text', max: 40 },
  symbols: { kind: 'symbols' },
  group_id: { kind: 'text', max: 80, nullable: true },
  sector: { kind: 'text', max: 80, nullable: true },
  sector_kind: { kind: 'text', max: 40, nullable: true },
  sector_targets: { kind: 'json' },
  sector_trigger: { kind: 'text', max: 40 },
  threshold_pct: { kind: 'number' },
  window_minutes: { kind: 'integer', max: 1_440 },
  strategy_id: { kind: 'text', max: 80, nullable: true },
  direction: { kind: 'text', max: 20 },
  notify_events: { kind: 'texts', nullable: true },
  score_min: { kind: 'number', nullable: true },
  score_max: { kind: 'number', nullable: true },
  conditions: { kind: 'json' },
  logic: { kind: 'text', max: 10 },
  cooldown_seconds: { kind: 'integer', max: 86_400 },
  severity: { kind: 'text', max: 20 },
  webhook_url: { kind: 'text', max: 500 },
  webhook_enabled: { kind: 'boolean' },
  webhook_channels: { kind: 'texts' },
  message: { kind: 'text', max: 500 },
  abnormal_window: { kind: 'text', max: 20 },
  metric: { kind: 'text', max: 40 },
  threshold: { kind: 'number' },
  threshold_volume: { kind: 'number' },
  threshold_amount: { kind: 'number' },
  basic_filter: { kind: 'json' },
}

function parseMonitorRulePayload(value: unknown): JsonRecord {
  if (!isObject(value)) throw new Error('监控规则无效')
  const rule: JsonRecord = {
    id: parseSafeId(value.id, '监控规则标识'),
    name: parseBoundedText(value.name, '监控规则名称', 120) ?? '',
    type: parseBoundedText(value.type, '监控规则类型', 40) ?? '',
  }
  for (const [key, field] of Object.entries(value)) {
    if (key === 'id') continue
    const spec = MONITOR_RULE_FIELDS[key]
    if (spec === undefined) throw new Error(`监控规则字段 ${key} 不受支持`)
    if (field === null) {
      if (spec.nullable !== true) throw new Error(`监控规则字段 ${key} 不能为空`)
      rule[key] = null
      continue
    }
    switch (spec.kind) {
      case 'text':
        if (typeof field !== 'string' || field.length > (spec.max ?? 120)) throw new Error(`监控规则字段 ${key} 无效`)
        rule[key] = field
        break
      case 'boolean':
        assertBoolean(field, `监控规则字段 ${key}`)
        rule[key] = field
        break
      case 'number':
        if (typeof field !== 'number' || !Number.isFinite(field)) throw new Error(`监控规则字段 ${key} 无效`)
        rule[key] = field
        break
      case 'integer':
        assertInteger(field, `监控规则字段 ${key}`, 0, spec.max ?? 86_400)
        rule[key] = field
        break
      case 'symbols':
        rule[key] = parseStringList(field, `监控规则字段 ${key}`, MAX_RULE_SYMBOLS, 20).map(parseTradingSymbol)
        break
      case 'texts':
        rule[key] = parseStringList(field, `监控规则字段 ${key}`, 20, 80)
        break
      case 'json':
        rule[key] = parseJsonValue(field, `监控规则字段 ${key}`, 0)
        break
    }
  }
  if (typeof rule.type !== 'string' || rule.type.length === 0) throw new Error('监控规则类型无效')
  return rule
}

function parseCustomSignalPayload(value: unknown): JsonRecord {
  if (!isObject(value) || !Array.isArray(value.conditions)) throw new Error('自定义信号无效')
  if (value.conditions.length === 0 || value.conditions.length > MAX_SIGNAL_CONDITIONS) {
    throw new Error('自定义信号条件数量无效')
  }
  if (value.kind !== 'entry' && value.kind !== 'exit' && value.kind !== 'both') throw new Error('自定义信号类型无效')
  const conditions = value.conditions.map((candidate) => {
    if (!isObject(candidate)) throw new Error('自定义信号条件无效')
    const left = parseBoundedText(candidate.left, '信号条件左值', 80)
    const op = parseBoundedText(candidate.op, '信号条件运算符', 4)
    const right = parseBoundedText(candidate.right, '信号条件右值', 120)
    if (left === undefined || op === undefined || right === undefined) throw new Error('自定义信号条件无效')
    if (candidate.leftDays !== undefined) assertInteger(candidate.leftDays, '信号条件左值回看天数', 0, MAX_SIGNAL_DAYS)
    if (candidate.rightDays !== undefined) assertInteger(candidate.rightDays, '信号条件右值回看天数', 0, MAX_SIGNAL_DAYS)
    return {
      left,
      op,
      right,
      leftDays: candidate.leftDays ?? 0,
      rightDays: candidate.rightDays ?? 0,
    }
  })
  if (value.enabled !== undefined) assertBoolean(value.enabled, '自定义信号开关')
  return {
    id: parseSafeId(value.id, '自定义信号标识'),
    name: parseBoundedText(value.name, '自定义信号名称', 80) ?? '',
    kind: value.kind,
    enabled: value.enabled ?? true,
    conditions,
  }
}

/** 三个报告库的公共字段；各库的专属字段由调用方在此基础上追加。 */
function parseReportBase(value: unknown): JsonRecord {
  if (!isObject(value)) throw new Error('报告内容无效')
  const content = value.content
  if (typeof content !== 'string' || content.length === 0 || content.length > MAX_REPORT_CONTENT_LENGTH) {
    throw new Error('报告正文无效')
  }
  return {
    content,
    focus: parseBoundedText(value.focus, '报告关注点', 500, true) ?? '',
    summary: parseBoundedText(value.summary, '报告摘要', 1_000, true) ?? '',
  }
}

/**
 * 策略代码只做长度边界检查：**不解析、不执行**。语法、安全与 META 语义校验一律归上游
 * `/api/strategies/code/validate`，seam 复述判定，不自己实现一套。
 */
function parseStrategyCode(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_STRATEGY_CODE_LENGTH) {
    throw new Error('策略代码无效')
  }
  return value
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
    // ── 告警历史 ──
    case 'clearAlerts':
      if (input.confirmation !== CLEAR_CONFIRMATION) throw new Error('清除确认短语不匹配')
      return { type: 'clearAlerts', confirmation: CLEAR_CONFIRMATION }
    case 'deleteAlert':
      // ts 是上游 alerts.jsonl 的毫秒时间戳，也是删除的唯一定位方式。
      assertInteger(input.ts, '告警时间戳', 0, MAX_EPOCH_MS)
      return { type: 'deleteAlert', ts: input.ts }
    // ── 监控规则与封单模拟/触发 ──
    case 'saveMonitorRule':
      return { type: 'saveMonitorRule', rule: parseMonitorRulePayload(input.rule) }
    case 'deleteMonitorRule':
      return { type: 'deleteMonitorRule', id: parseSafeId(input.id, '监控规则标识') }
    case 'testLadderRules':
      return { type: 'testLadderRules' }
    case 'triggerLadderAlerts':
      // 真实推送不接受「顺手点一下」：与清空数据同级的确认短语。
      if (input.confirmation !== TRIGGER_LADDER_CONFIRMATION) throw new Error('触发确认短语不匹配')
      return { type: 'triggerLadderAlerts', confirmation: TRIGGER_LADDER_CONFIRMATION }
    // ── 三个报告库 ──
    case 'saveRecapReport': {
      const base = parseReportBase(input.report)
      const report = isObject(input.report) ? input.report : {}
      if (typeof report.as_of !== 'string' || !isValidCalendarDate(report.as_of)) {
        throw new Error('复盘日期必须是有效的 YYYY-MM-DD 日期')
      }
      if (report.emotion_score !== undefined && report.emotion_score !== null) {
        assertInteger(report.emotion_score, '情绪分', 0, 100)
      }
      return {
        type: 'saveRecapReport',
        report: {
          ...base,
          as_of: report.as_of,
          emotion_score: report.emotion_score ?? null,
          emotion_label: parseBoundedText(report.emotion_label, '情绪标签', 20, true) ?? '',
        },
      }
    }
    case 'saveStockReport': {
      const base = parseReportBase(input.report)
      const report = isObject(input.report) ? input.report : {}
      if (report.close !== undefined && report.close !== null && (typeof report.close !== 'number' || !Number.isFinite(report.close))) {
        throw new Error('报告收盘价无效')
      }
      return {
        type: 'saveStockReport',
        report: {
          ...base,
          symbol: parseTradingSymbol(report.symbol),
          name: parseBoundedText(report.name, '标的名称', 40, true) ?? '',
          close: report.close ?? null,
          // 关键价位是上游 /levels 的分组对象，原样归档供报告回放，不在这里重排。
          levels: report.levels === undefined || report.levels === null ? null : parseJsonObject(report.levels, '报告关键价位'),
        },
      }
    }
    case 'saveFinancialReport': {
      const base = parseReportBase(input.report)
      const report = isObject(input.report) ? input.report : {}
      if (report.periods !== undefined && report.periods !== null) assertInteger(report.periods, '财务期数', 0, 1_000)
      return {
        type: 'saveFinancialReport',
        report: {
          ...base,
          symbol: parseTradingSymbol(report.symbol),
          name: parseBoundedText(report.name, '标的名称', 40, true) ?? '',
          periods: report.periods ?? null,
        },
      }
    }
    case 'deleteRecapReport':
    case 'deleteStockReport':
    case 'deleteFinancialReport':
      return { type: input.type, id: parseSafeId(input.id, '报告标识') }
    // ── 自选 ──
    case 'addWatchlistSymbol':
      return {
        type: 'addWatchlistSymbol',
        symbol: parseTradingSymbol(input.symbol),
        note: parseBoundedText(input.note, '自选备注', 500, true) ?? '',
        groupId: input.groupId === undefined || input.groupId === null ? null : parseSafeId(input.groupId, '自选分组标识'),
      }
    case 'addWatchlistSymbols': {
      const symbols = parseStringList(input.symbols, '自选代码列表', MAX_WATCHLIST_BATCH, 20).map(parseTradingSymbol)
      if (symbols.length === 0) throw new Error('自选代码列表无效')
      return {
        type: 'addWatchlistSymbols',
        symbols,
        note: parseBoundedText(input.note, '自选备注', 500, true) ?? '',
        groupId: input.groupId === undefined || input.groupId === null ? null : parseSafeId(input.groupId, '自选分组标识'),
      }
    }
    case 'removeWatchlistSymbol':
    case 'moveWatchlistSymbolToTop':
      return { type: input.type, symbol: parseTradingSymbol(input.symbol) }
    case 'setWatchlistSymbolGroup':
      // groupId 为 null 是「移出全部分组」，不是缺参数。
      return {
        type: 'setWatchlistSymbolGroup',
        symbol: parseTradingSymbol(input.symbol),
        groupId: input.groupId === null ? null : parseSafeId(input.groupId, '自选分组标识'),
      }
    case 'createWatchlistGroup':
      return {
        type: 'createWatchlistGroup',
        name: parseBoundedText(input.name, '分组名称', 80) ?? '',
        color: input.color === undefined || input.color === null ? null : parseBoundedText(input.color, '分组颜色', 40) ?? null,
      }
    case 'renameWatchlistGroup':
      return {
        type: 'renameWatchlistGroup',
        id: parseSafeId(input.id, '自选分组标识'),
        name: parseBoundedText(input.name, '分组名称', 80) ?? '',
        color: input.color === undefined || input.color === null ? null : parseBoundedText(input.color, '分组颜色', 40) ?? null,
      }
    case 'reorderWatchlistGroups': {
      const orderedIds = parseStringList(input.orderedIds, '分组顺序', MAX_WATCHLIST_GROUPS, 80)
      if (orderedIds.length === 0) throw new Error('分组顺序无效')
      return { type: 'reorderWatchlistGroups', orderedIds: orderedIds.map((id) => parseSafeId(id, '自选分组标识')) }
    }
    case 'deleteWatchlistGroup':
    case 'clearWatchlistGroup':
      return { type: input.type, id: parseSafeId(input.id, '自选分组标识') }
    case 'addWatchlistGroupMember':
    case 'removeWatchlistGroupMember':
      return {
        type: input.type,
        id: parseSafeId(input.id, '自选分组标识'),
        symbol: parseTradingSymbol(input.symbol),
      }
    // ── 自定义信号库 ──
    case 'saveCustomSignal':
      return { type: 'saveCustomSignal', signal: parseCustomSignalPayload(input.signal) }
    case 'deleteCustomSignal':
      return { type: 'deleteCustomSignal', id: parseSafeId(input.id, '自定义信号标识') }
    case 'generateCustomSignal': {
      const description = parseBoundedText(input.description, '信号思路描述', MAX_SIGNAL_DESCRIPTION_LENGTH)
      if (description === undefined) throw new Error('信号思路描述无效')
      return { type: 'generateCustomSignal', description }
    }
    // ── 策略管理 ──
    case 'saveStrategyConfig':
      if (input.merge !== undefined) assertBoolean(input.merge, '策略配置合并开关')
      return {
        type: 'saveStrategyConfig',
        strategyId: parseSafeId(input.strategyId, '策略标识'),
        overrides: parseJsonObject(input.overrides, '策略配置覆盖'),
        merge: input.merge === true,
      }
    case 'resetStrategyConfig':
      return { type: 'resetStrategyConfig', strategyId: parseSafeId(input.strategyId, '策略标识') }
    case 'validateStrategyCode':
      return {
        type: 'validateStrategyCode',
        code: parseStrategyCode(input.code),
        // 校验可以不带 id（上游据此决定是否规范化 META）。
        strategyId: input.strategyId === undefined || input.strategyId === '' ? '' : parseSafeId(input.strategyId, '策略标识'),
        name: parseBoundedText(input.name, '策略名称', 80, true) ?? '',
        description: parseBoundedText(input.description, '策略说明', 500, true) ?? '',
      }
    case 'saveStrategyCode':
      if (input.targetSource !== 'ai' && input.targetSource !== 'custom') throw new Error('策略保存目录无效')
      if (input.mode !== undefined && input.mode !== 'create' && input.mode !== 'update') throw new Error('策略保存模式无效')
      return {
        type: 'saveStrategyCode',
        code: parseStrategyCode(input.code),
        strategyId: parseSafeId(input.strategyId, '策略标识'),
        targetSource: input.targetSource,
        mode: input.mode ?? 'create',
        name: parseBoundedText(input.name, '策略名称', 80, true) ?? '',
        description: parseBoundedText(input.description, '策略说明', 500, true) ?? '',
      }
    case 'saveCompositeStrategy': {
      if (!Array.isArray(input.children) || input.children.length === 0 || input.children.length > MAX_STRATEGY_CHILDREN) {
        throw new Error('叠加策略子策略列表无效')
      }
      if (input.mergeMode !== 'union' && input.mergeMode !== 'intersect') throw new Error('叠加合并方式无效')
      if (input.mode !== undefined && input.mode !== 'create' && input.mode !== 'update') throw new Error('策略保存模式无效')
      const children = input.children.map((candidate) => {
        if (!isObject(candidate)) throw new Error('叠加策略子策略无效')
        if (candidate.weight !== undefined && (typeof candidate.weight !== 'number' || !Number.isFinite(candidate.weight))) {
          throw new Error('叠加策略权重无效')
        }
        return { strategyId: parseSafeId(candidate.strategyId, '子策略标识'), weight: candidate.weight ?? 1 }
      })
      if (input.minConfirm !== undefined) assertInteger(input.minConfirm, '最少确认数', 0, children.length)
      return {
        type: 'saveCompositeStrategy',
        strategyId: parseSafeId(input.strategyId, '策略标识'),
        children,
        mergeMode: input.mergeMode,
        minConfirm: input.minConfirm ?? 0,
        mode: input.mode ?? 'create',
        name: parseBoundedText(input.name, '策略名称', 80, true) ?? '',
        description: parseBoundedText(input.description, '策略说明', 500, true) ?? '',
      }
    }
    case 'deleteStrategy': {
      const id = parseSafeId(input.id, '策略标识')
      if (input.confirmation !== id) throw new Error('删除策略确认不匹配')
      return { type: 'deleteStrategy', id, confirmation: id }
    }
    case 'reloadStrategies':
      return { type: 'reloadStrategies' }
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
    // ── 告警历史 ──
    case 'clearAlerts':
      return { path: '/api/alerts', method: 'DELETE' }
    case 'deleteAlert':
      return { path: `/api/alerts/${action.ts}`, method: 'DELETE' }
    // ── 监控规则与封单模拟/触发 ──
    case 'saveMonitorRule':
      return { path: '/api/monitor-rules', method: 'POST', body: action.rule }
    case 'deleteMonitorRule':
      return { path: `/api/monitor-rules/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    case 'testLadderRules':
      // 上游不收请求体；模拟只回命中判定，不落盘、不推送。
      return { path: '/api/monitor-rules/test-ladder', method: 'POST' }
    case 'triggerLadderAlerts':
      return { path: '/api/monitor-rules/trigger-ladder', method: 'POST' }
    // ── 三个报告库 ──
    case 'saveRecapReport':
      return { path: '/api/market-recap/reports', method: 'POST', body: action.report }
    case 'deleteRecapReport':
      return { path: `/api/market-recap/reports/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    case 'saveStockReport':
      return { path: '/api/stock-analysis/reports', method: 'POST', body: action.report }
    case 'deleteStockReport':
      return { path: `/api/stock-analysis/reports/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    case 'saveFinancialReport':
      return { path: '/api/financials/reports', method: 'POST', body: action.report }
    case 'deleteFinancialReport':
      return { path: `/api/financials/reports/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    // ── 自选 ──
    case 'addWatchlistSymbol':
      return {
        path: '/api/watchlist',
        method: 'POST',
        body: { symbol: action.symbol, note: action.note, group_id: action.groupId },
      }
    case 'addWatchlistSymbols':
      return {
        path: '/api/watchlist/batch',
        method: 'POST',
        body: { symbols: action.symbols, note: action.note, group_id: action.groupId },
      }
    case 'removeWatchlistSymbol':
      return { path: `/api/watchlist/${encodeURIComponent(action.symbol)}`, method: 'DELETE' }
    case 'moveWatchlistSymbolToTop':
      return { path: `/api/watchlist/${encodeURIComponent(action.symbol)}/top`, method: 'POST' }
    case 'setWatchlistSymbolGroup':
      return {
        path: `/api/watchlist/${encodeURIComponent(action.symbol)}/group`,
        method: 'PUT',
        body: { group_id: action.groupId },
      }
    case 'createWatchlistGroup':
      return { path: '/api/watchlist/groups', method: 'POST', body: { name: action.name, color: action.color } }
    case 'renameWatchlistGroup':
      return {
        path: `/api/watchlist/groups/${encodeURIComponent(action.id)}`,
        method: 'PUT',
        body: { name: action.name, color: action.color },
      }
    case 'reorderWatchlistGroups':
      return { path: '/api/watchlist/groups/reorder', method: 'PUT', body: { ordered_ids: action.orderedIds } }
    case 'deleteWatchlistGroup':
      return { path: `/api/watchlist/groups/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    case 'clearWatchlistGroup':
      return { path: `/api/watchlist/groups/${encodeURIComponent(action.id)}/clear`, method: 'POST' }
    case 'addWatchlistGroupMember':
      return {
        path: `/api/watchlist/groups/${encodeURIComponent(action.id)}/members/${encodeURIComponent(action.symbol)}`,
        method: 'POST',
      }
    case 'removeWatchlistGroupMember':
      return {
        path: `/api/watchlist/groups/${encodeURIComponent(action.id)}/members/${encodeURIComponent(action.symbol)}`,
        method: 'DELETE',
      }
    // ── 自定义信号库 ──
    case 'saveCustomSignal':
      return { path: '/api/custom-signals', method: 'POST', body: action.signal }
    case 'deleteCustomSignal':
      return { path: `/api/custom-signals/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    case 'generateCustomSignal':
      return { path: '/api/custom-signals/ai/generate', method: 'POST', body: { description: action.description } }
    // ── 策略管理 ──
    case 'saveStrategyConfig':
      return {
        path: '/api/strategies/config',
        method: action.merge ? 'PATCH' : 'POST',
        body: { strategy_id: action.strategyId, overrides: action.overrides },
      }
    case 'resetStrategyConfig':
      return { path: `/api/strategies/config/${encodeURIComponent(action.strategyId)}`, method: 'DELETE' }
    case 'validateStrategyCode':
      return {
        path: '/api/strategies/code/validate',
        method: 'POST',
        body: {
          code: action.code,
          strategy_id: action.strategyId,
          name: action.name,
          description: action.description,
        },
      }
    case 'saveStrategyCode':
      return {
        path: '/api/strategies/code/save',
        method: 'POST',
        body: {
          code: action.code,
          strategy_id: action.strategyId,
          target_source: action.targetSource,
          mode: action.mode,
          name: action.name,
          description: action.description,
        },
      }
    case 'saveCompositeStrategy':
      return {
        path: '/api/strategies/composite/save',
        method: 'POST',
        body: {
          strategy_id: action.strategyId,
          name: action.name,
          description: action.description,
          children: action.children.map((child) => ({ strategy_id: child.strategyId, weight: child.weight })),
          merge_mode: action.mergeMode,
          min_confirm: action.minConfirm,
          mode: action.mode,
        },
      }
    case 'deleteStrategy':
      return { path: `/api/strategies/${encodeURIComponent(action.id)}`, method: 'DELETE' }
    case 'reloadStrategies':
      return { path: '/api/strategies/reload', method: 'POST' }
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
