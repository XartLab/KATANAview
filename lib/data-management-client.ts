import type {
  DataAction,
  DataCapabilityMatrix,
  DataCapabilities,
  DataExtensions,
  DataManagementClient,
  DataMetric,
  DataOverview,
  DataPreferences,
  DataSchemaField,
  DataSchemaTable,
  DataStatus,
  EndpointRegistry,
  IntradayStatus,
  JsonRecord,
  PipelineJob,
  PipelineJobs,
  QuoteInterval,
  TspDailyQuery,
  TspFinancialQuery,
  TspLimitUpQuery,
  TspMinuteQuery,
  TspRotationQuery,
  TspScreenerCustomQuery,
  TspScreenerPresetQuery,
  TspStrategyListQuery,
  TspRotationAnalysisQuery,
  TspAbnormalIntradayQuery,
  TspAbnormalOverviewQuery,
  TspRegimeHistoryQuery,
  TspRegimeStatesQuery,
  TspRegimePhaseQuery,
  TspMainlineQuery,
  TspRecapQuery,
  TspMarketOverviewQuery,
  TspIndexQuotesQuery,
  TspIndexDailyQuery,
  TspIndexMinuteQuery,
  TspStockLevelsQuery,
  TspDimensionMembersQuery,
  TspDimensionIntradayQuery,
  TspInstrumentSearchQuery,
  TspInstrumentNamesQuery,
  TspRecapAnalysisQuery,
  TspStockAnalysisQuery,
  TspFinancialAnalysisQuery,
  TspAlertQuery,
  TspStrategyQuery,
  TspStrategyDetailQuery,
  TspStrategyBuildQuery,
  TspWatchlistImage,
} from './data-management'
import { isTspEnvelope, makeTspErrorResult, type TspResult } from './tsp-envelope'
import {
  TSP_READS,
  type TspAbnormalOverviewRecord,
  type TspAuctionBenchmarkItem,
  type TspDragonTigerBoardRecord,
  type TspDimensionIntradayPoint,
  type TspFinancialTableStatus,
  type TspInstrumentMatch,
  type TspInstrumentName,
  type TspStockLevel,
  type TspMainlineRecord,
  type TspMarketOverviewRecord,
  type TspRegimePhaseSegment,
  type TspConceptRecord,
  type TspDailyBar,
  type TspLimitUpTier,
  type TspMarketSnapshotRow,
  type TspMonitorOption,
  type TspMonitorRule,
  type TspRotationColumn,
  type TspScalarRow,
  type TspScreenerCacheEntry,
  type TspScreenerHit,
  type TspScreenerStrategy,
  type TspAlertEvent,
  type TspCustomSignal,
  type TspFinancialReport,
  type TspOcrImport,
  type TspOcrStatus,
  type TspRecapReport,
  type TspSignalFieldOption,
  type TspStockReport,
  type TspStrategyDefinition,
  type TspStrategySource,
  type TspWatchlistEntry,
  type TspWatchlistGroup,
} from './tsp-market-flow'
import {
  decodeTspAnalysisStream,
  TSP_FINANCIAL_ANALYSIS,
  TSP_RECAP_ANALYSIS,
  TSP_ROTATION_ANALYSIS,
  TSP_STOCK_ANALYSIS,
  TSP_STRATEGY_BUILD,
  type TspAnalysisEvent,
  type TspAnalysisStream,
  type TspFinancialAnalysisFields,
  type TspRecapAnalysisFields,
  type TspRotationAnalysisFields,
  type TspStockAnalysisFields,
  type TspStrategyBuildFields,
} from './tsp-rotation-analysis'

export type {
  DataAction,
  DataCapabilityMatrix,
  DataCapabilities,
  DataExtensions,
  DataManagementClient,
  DataOverview,
  DataMetric,
  DataPreferences,
  DataSchemaField,
  DataSchemaTable,
  DataStatus,
  EndpointRegistry,
  ExtensionDefinition,
  ExtensionField,
  ExtensionMap,
  ExtensionMode,
  ExtensionUpdate,
  IntradayStatus,
  PipelineJob,
  PipelineJobs,
  QuoteInterval,
  RegisteredEndpoint,
  TspDailyQuery,
  TspFinancialQuery,
  TspLimitUpQuery,
  TspMinuteQuery,
  TspRotationQuery,
  TspScreenerCustomQuery,
  TspScreenerPresetQuery,
  TspStrategyListQuery,
  TspRotationAnalysisQuery,
  TspAbnormalIntradayQuery,
  TspAbnormalOverviewQuery,
  TspRegimeHistoryQuery,
  TspRegimeStatesQuery,
  TspRegimePhaseQuery,
  TspMainlineQuery,
  TspRecapQuery,
  TspMarketOverviewQuery,
  TspStockLevelsQuery,
  TspDimensionMembersQuery,
  TspDimensionIntradayQuery,
  TspInstrumentSearchQuery,
  TspInstrumentNamesQuery,
  TspRecapAnalysisQuery,
  TspStockAnalysisQuery,
  TspFinancialAnalysisQuery,
  TspIndexQuotesQuery,
  TspAlertQuery,
  TspStrategyQuery,
  TspStrategyDetailQuery,
  TspStrategyBuildQuery,
  TspWatchlistImage,
  TspIndexDailyQuery,
  TspIndexMinuteQuery,
} from './data-management'

export type DataManagementHttpClientOptions = {
  basePath?: string
  fetcher?: typeof fetch
}

export class DataManagementHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** 只把给定的参数写进查询串；缺省参数整体缺席，交由服务端唯一边界应用默认值。 */
function tspQuery(params: Record<string, string | number | string[] | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue
    if (Array.isArray(value)) for (const item of value) search.append(key, item)
    else search.set(key, String(value))
  }
  return `?${search.toString()}`
}

export class DataManagementHttpClient implements DataManagementClient {
  readonly basePath: string
  readonly fetcher: typeof fetch

  constructor(options: DataManagementHttpClientOptions = {}) {
    this.basePath = options.basePath ?? '/api/data-management'
    // 默认 fetcher 必须保持全局接收者：`this.fetcher(...)` 直接持有裸 `fetch` 时，
    // 浏览器会以客户端实例为接收者调用 window.fetch 并抛 "Illegal invocation"。
    // 包一层箭头函数同时做到晚绑定（构造之后再替换全局 fetch 也生效）。
    this.fetcher = options.fetcher ?? ((input, init) => globalThis.fetch(input, init))
  }

  private async request<T>(query = '', init?: RequestInit): Promise<T> {
    const response = await this.fetcher(`${this.basePath}${query}`, {
      cache: 'no-store',
      ...init,
      headers: { Accept: 'application/json', ...init?.headers },
    })
    const payload: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const message =
        typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
          ? payload.error
          : `数据管理请求失败，HTTP ${response.status}`
      throw new DataManagementHttpError(response.status, message)
    }
    return payload as T
  }

  getOverview(): Promise<DataOverview> {
    return this.request<DataOverview>()
  }

  getDataStatus(): Promise<DataStatus> {
    return this.request<DataStatus>('?view=status')
  }

  getRegimeCoverage(): Promise<DataMetric> {
    return this.request<DataMetric>('?view=regime')
  }

  getIntradayStatus(): Promise<IntradayStatus> {
    return this.request<IntradayStatus>('?view=intraday')
  }

  getPreferences(): Promise<DataPreferences> {
    return this.request<DataPreferences>('?view=preferences')
  }

  getCapabilities(): Promise<DataCapabilities> {
    return this.request<DataCapabilities>('?view=capabilities')
  }
  getCapabilityMatrix(): Promise<DataCapabilityMatrix> {
    return this.request<DataCapabilityMatrix>('?view=capability-matrix')
  }

  listPipelineJobs(limit = 20): Promise<PipelineJobs> {
    return this.request<PipelineJobs>(`?view=jobs&limit=${encodeURIComponent(String(limit))}`)
  }

  getPipelineJob(id: string): Promise<PipelineJob> {
    return this.request<PipelineJob>(`?view=job&id=${encodeURIComponent(id)}`)
  }

  getQuoteInterval(): Promise<QuoteInterval> {
    return this.request<QuoteInterval>('?view=quote-interval')
  }

  getSchema(table: DataSchemaTable): Promise<DataSchemaField[]> {
    return this.request<DataSchemaField[]>(`?view=schema&table=${encodeURIComponent(table)}`)
  }

  listEndpoints(): Promise<EndpointRegistry> {
    return this.request<EndpointRegistry>('?view=endpoints')
  }

  listExtensions(): Promise<DataExtensions> {
    return this.request<DataExtensions>('?view=extensions')
  }

  async getVersion(): Promise<string> {
    const payload = await this.request<{ version: string }>('?view=version')
    return payload.version
  }

  execute(action: DataAction): Promise<JsonRecord> {
    return this.request<JsonRecord>('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action),
    })
  }

  /**
   * TSP 读走同一个代理，但保持四态信封：代理的错误信封（HTTP 502）与参数/传输失败都
   * 转成错误态返回，而不是抛出，面板据此渲染显式降级而非回落 fixture。
   */
  private async requestTsp<T>(query: string, source: string, body?: unknown): Promise<TspResult<T>> {
    let payload: unknown
    try {
      const response = await this.fetcher(`${this.basePath}${query}`, {
        cache: 'no-store',
        ...(body === undefined
          ? { headers: { Accept: 'application/json' } }
          : {
              method: 'POST',
              headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }),
      })
      payload = await response.json().catch(() => null)
    } catch {
      return makeTspErrorResult<T>(source, 'TSP 数据请求失败')
    }
    if (isTspEnvelope(payload)) return payload as TspResult<T>
    const message =
      typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : 'TSP 数据请求失败'
    return makeTspErrorResult<T>(source, message)
  }

  getConcepts(): Promise<TspResult<TspConceptRecord>> {
    return this.requestTsp('?view=tsp-concepts', TSP_READS.concepts.source)
  }

  getDailyBars({ symbol, days, startDate, endDate }: TspDailyQuery): Promise<TspResult<TspDailyBar>> {
    const query = tspQuery({ view: 'tsp-daily', symbol, days, startDate, endDate })
    return this.requestTsp(query, TSP_READS.daily.source)
  }

  getMinuteBars({ symbol, date }: TspMinuteQuery): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp(tspQuery({ view: 'tsp-minute', symbol, date }), TSP_READS.minute.source)
  }

  getFinancials({ symbol, table }: TspFinancialQuery): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp(tspQuery({ view: 'tsp-financials', symbol, table }), TSP_READS.financials.source)
  }

  listScreenerStrategies({ assetType, timeframe }: TspStrategyListQuery = {}): Promise<TspResult<TspScreenerStrategy>> {
    const query = tspQuery({ view: 'tsp-screener-strategies', assetType, timeframe })
    return this.requestTsp(query, TSP_READS.screenerStrategies.source)
  }

  runScreenerStrategy({ strategy, asOf, assetType }: TspScreenerPresetQuery): Promise<TspResult<TspScreenerHit>> {
    const query = tspQuery({ view: 'tsp-screener-preset', strategy, asOf, assetType })
    return this.requestTsp(query, TSP_READS.screenerPresetRun.source)
  }

  /** 自定义条件可能很长，走只读 POST，条件放请求体而不是 URL。 */
  runScreenerConditions({ conditions, orderBy, limit, asOf }: TspScreenerCustomQuery): Promise<TspResult<TspScreenerHit>> {
    return this.requestTsp('?view=tsp-screener-custom', TSP_READS.screenerCustomRun.source, {
      conditions,
      ...(orderBy === undefined ? {} : { orderBy }),
      ...(limit === undefined ? {} : { limit }),
      ...(asOf === undefined ? {} : { asOf }),
    })
  }

  getScreenerCacheSummary(): Promise<TspResult<TspScreenerCacheEntry>> {
    return this.requestTsp('?view=tsp-screener-cache', TSP_READS.screenerCacheSummary.source)
  }

  getCachedScreenerResult(strategy: string): Promise<TspResult<TspScreenerHit>> {
    const query = tspQuery({ view: 'tsp-screener-cached-result', strategy })
    return this.requestTsp(query, TSP_READS.screenerCachedResult.source)
  }

  getMarketSnapshot(): Promise<TspResult<TspMarketSnapshotRow>> {
    return this.requestTsp('?view=tsp-market-snapshot', TSP_READS.marketSnapshot.source)
  }

  getRotationMatrix({ kind, days, level }: TspRotationQuery = {}): Promise<TspResult<TspRotationColumn>> {
    return this.requestTsp(tspQuery({ view: 'tsp-rotation', kind, days, level }), TSP_READS.rotationMatrix.source)
  }

  getLimitUpLadder({ asOf, direction }: TspLimitUpQuery = {}): Promise<TspResult<TspLimitUpTier>> {
    return this.requestTsp(tspQuery({ view: 'tsp-limit-up', asOf, direction }), TSP_READS.limitUpLadder.source)
  }

  getMonitorRules(): Promise<TspResult<TspMonitorRule>> {
    return this.requestTsp('?view=tsp-monitor-rules', TSP_READS.monitorRules.source)
  }

  getMonitorRuleOptions(): Promise<TspResult<TspMonitorOption>> {
    return this.requestTsp('?view=tsp-monitor-options', TSP_READS.monitorRuleOptions.source)
  }

  /**
   * 市场级只读：与个股读同一个代理入口与四态信封。适用性门控在面板侧按工作区市场范围判
   * （lib/tsp-market-flow.ts 的 marketUniverseIncludesAShares），这里不做隐式过滤。
   */
  getAbnormalIntraday({ limit }: TspAbnormalIntradayQuery = {}): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp(tspQuery({ view: 'tsp-abnormal-intraday', limit }), TSP_READS.abnormalIntraday.source)
  }

  getAbnormalOverview({ minCloseness, limit }: TspAbnormalOverviewQuery = {}): Promise<TspResult<TspAbnormalOverviewRecord>> {
    const query = tspQuery({ view: 'tsp-abnormal-overview', minCloseness, limit })
    return this.requestTsp(query, TSP_READS.abnormalOverview.source)
  }

  getRegimeLatest(): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp('?view=tsp-regime-latest', TSP_READS.regimeLatest.source)
  }

  getRegimeHistory({ start, end, limit }: TspRegimeHistoryQuery = {}): Promise<TspResult<TspScalarRow>> {
    const query = tspQuery({ view: 'tsp-regime-history', start, end, limit })
    return this.requestTsp(query, TSP_READS.regimeHistory.source)
  }

  getRegimeStates({ days }: TspRegimeStatesQuery = {}): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp(tspQuery({ view: 'tsp-regime-states', days }), TSP_READS.regimeStates.source)
  }

  getRegimePhases({ start, end }: TspRegimePhaseQuery = {}): Promise<TspResult<TspRegimePhaseSegment>> {
    return this.requestTsp(tspQuery({ view: 'tsp-regime-phases', start, end }), TSP_READS.regimePhases.source)
  }

  getRegimeMainline({ kind, start, end, top }: TspMainlineQuery = {}): Promise<TspResult<TspMainlineRecord>> {
    const query = tspQuery({ view: 'tsp-regime-mainline', kind, start, end, top })
    return this.requestTsp(query, TSP_READS.regimeMainline.source)
  }

  getDragonTiger({ date }: TspRecapQuery = {}): Promise<TspResult<TspDragonTigerBoardRecord>> {
    return this.requestTsp(tspQuery({ view: 'tsp-dragon-tiger', date }), TSP_READS.dragonTiger.source)
  }

  getAuctionBenchmark({ date }: TspRecapQuery = {}): Promise<TspResult<TspAuctionBenchmarkItem>> {
    return this.requestTsp(tspQuery({ view: 'tsp-auction-benchmark', date }), TSP_READS.auctionBenchmark.source)
  }

  getMarketOverview({ asOf }: TspMarketOverviewQuery = {}): Promise<TspResult<TspMarketOverviewRecord>> {
    return this.requestTsp(tspQuery({ view: 'tsp-market-overview', asOf }), TSP_READS.marketOverview.source)
  }

  getIntradayIndices({ symbols }: TspIndexQuotesQuery = {}): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp(tspQuery({ view: 'tsp-intraday-indices', symbols }), TSP_READS.intradayIndices.source)
  }

  getIndexDailyBars({ symbol, limit, startDate, endDate }: TspIndexDailyQuery): Promise<TspResult<TspDailyBar>> {
    const query = tspQuery({ view: 'tsp-index-daily', symbol, limit, startDate, endDate })
    return this.requestTsp(query, TSP_READS.indexDaily.source)
  }

  getIndexMinuteBars({ symbol, date }: TspIndexMinuteQuery): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp(tspQuery({ view: 'tsp-index-minute', symbol, date }), TSP_READS.indexMinute.source)
  }

  /**
   * 个股维度只读：与其余读同一个代理入口与四态信封。批量名称的裸数组请求体是上游侧的
   * 形状，代理边界这里仍走常规的 {symbols} JSON，转换在服务端唯一边界完成。
   */
  getStockLevels({ symbol, days }: TspStockLevelsQuery): Promise<TspResult<TspStockLevel>> {
    return this.requestTsp(tspQuery({ view: 'tsp-stock-levels', symbol, days }), TSP_READS.stockLevels.source)
  }

  getFinancialStatus(): Promise<TspResult<TspFinancialTableStatus>> {
    return this.requestTsp('?view=tsp-financial-status', TSP_READS.financialStatus.source)
  }

  getDimensionMembers({
    configId,
    field,
    value,
    date,
    limit,
  }: TspDimensionMembersQuery): Promise<TspResult<TspScalarRow>> {
    const query = tspQuery({ view: 'tsp-dimension-members', configId, field, value, date, limit })
    return this.requestTsp(query, TSP_READS.dimensionMembers.source)
  }

  getDimensionIntraday({
    configId,
    field,
    value,
    date,
  }: TspDimensionIntradayQuery): Promise<TspResult<TspDimensionIntradayPoint>> {
    const query = tspQuery({ view: 'tsp-dimension-intraday', configId, field, value, date })
    return this.requestTsp(query, TSP_READS.dimensionIntraday.source)
  }

  searchInstruments({ keyword, limit, assetTypes }: TspInstrumentSearchQuery): Promise<TspResult<TspInstrumentMatch>> {
    const query = tspQuery({ view: 'tsp-instrument-search', keyword, limit, assetTypes })
    return this.requestTsp(query, TSP_READS.instrumentSearch.source)
  }

  getInstrumentNames({ symbols }: TspInstrumentNamesQuery): Promise<TspResult<TspInstrumentName>> {
    return this.requestTsp('?view=tsp-instrument-names', TSP_READS.instrumentNames.source, { symbols })
  }

  /**
   * 写侧配套只读：与其余读同一个代理入口与四态信封。策略详情/源码带路径参数，
   * 但在代理边界一律走查询串，路径拼装留在服务端唯一边界。
   */
  getAlerts({ days, limit, origin, type }: TspAlertQuery = {}): Promise<TspResult<TspAlertEvent>> {
    return this.requestTsp(tspQuery({ view: 'tsp-alerts', days, limit, origin, type }), TSP_READS.alerts.source)
  }

  listCustomSignals(): Promise<TspResult<TspCustomSignal>> {
    return this.requestTsp('?view=tsp-custom-signals', TSP_READS.customSignals.source)
  }

  getCustomSignalOptions(): Promise<TspResult<TspSignalFieldOption>> {
    return this.requestTsp('?view=tsp-signal-options', TSP_READS.customSignalOptions.source)
  }

  listStrategies({ assetType, timeframe }: TspStrategyQuery = {}): Promise<TspResult<TspStrategyDefinition>> {
    return this.requestTsp(tspQuery({ view: 'tsp-strategies', assetType, timeframe }), TSP_READS.strategies.source)
  }

  getStrategyDetail({ strategyId }: TspStrategyDetailQuery): Promise<TspResult<TspStrategyDefinition>> {
    return this.requestTsp(tspQuery({ view: 'tsp-strategy', strategyId }), TSP_READS.strategyDetail.source)
  }

  getStrategySource({ strategyId }: TspStrategyDetailQuery): Promise<TspResult<TspStrategySource>> {
    return this.requestTsp(tspQuery({ view: 'tsp-strategy-source', strategyId }), TSP_READS.strategySource.source)
  }

  getWatchlist(): Promise<TspResult<TspWatchlistEntry>> {
    return this.requestTsp('?view=tsp-watchlist', TSP_READS.watchlist.source)
  }

  getWatchlistEnriched(): Promise<TspResult<TspScalarRow>> {
    return this.requestTsp('?view=tsp-watchlist-enriched', TSP_READS.watchlistEnriched.source)
  }

  getWatchlistGroups(): Promise<TspResult<TspWatchlistGroup>> {
    return this.requestTsp('?view=tsp-watchlist-groups', TSP_READS.watchlistGroups.source)
  }

  getOcrStatus(): Promise<TspResult<TspOcrStatus>> {
    return this.requestTsp('?view=tsp-ocr-status', TSP_READS.watchlistOcrStatus.source)
  }

  listRecapReports(): Promise<TspResult<TspRecapReport>> {
    return this.requestTsp('?view=tsp-recap-reports', TSP_READS.recapReports.source)
  }

  listStockReports(): Promise<TspResult<TspStockReport>> {
    return this.requestTsp('?view=tsp-stock-reports', TSP_READS.stockReports.source)
  }

  listFinancialReports(): Promise<TspResult<TspFinancialReport>> {
    return this.requestTsp('?view=tsp-financial-reports', TSP_READS.financialReports.source)
  }

  /**
   * 自选截图导入：唯一的二进制请求体，Content-Type 就是图片类型（不是 JSON，也不是
   * multipart——multipart 由代理组装）。失败按 HTTP 错误抛出，面板据此显式提示，不静默。
   */
  async importWatchlistImage({ data, contentType }: TspWatchlistImage): Promise<TspOcrImport> {
    return this.request<TspOcrImport>('?view=tsp-watchlist-ocr', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: data,
    })
  }

  /**
   * 四条分析流：代理以 NDJSON 流式转发，这里只做行解码，不缓冲整段结论——面板 `for await`
   * 逐事件增量渲染。非法行由解码器降级成 invalid 事件继续读，代理返回非 2xx 时抛出，
   * 面板据此进入显式错误态而不是回落 fixture。解码按流声明走，各流只有 meta 字段不同。
   */
  private async openAnalysisStream<F extends object>(
    view: string,
    stream: TspAnalysisStream<F>,
    query: unknown,
    options: { signal?: AbortSignal },
  ): Promise<AsyncIterable<TspAnalysisEvent<F>>> {
    const response = await this.fetcher(`${this.basePath}?view=${view}`, {
      method: 'POST',
      cache: 'no-store',
      headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
    if (!response.ok || response.body === null) {
      const payload: unknown = await response.json().catch(() => null)
      const message =
        typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
          ? payload.error
          : `TSP ${stream.recordLabel}请求失败`
      throw new DataManagementHttpError(response.status, message)
    }
    return decodeTspAnalysisStream(response.body, stream)
  }

  streamRotationAnalysis(
    query: TspRotationAnalysisQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspRotationAnalysisFields>>> {
    return this.openAnalysisStream('tsp-rotation-analysis', TSP_ROTATION_ANALYSIS, query, options)
  }

  streamRecapAnalysis(
    query: TspRecapAnalysisQuery = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspRecapAnalysisFields>>> {
    return this.openAnalysisStream('tsp-recap-analysis', TSP_RECAP_ANALYSIS, query, options)
  }

  streamStockAnalysis(
    query: TspStockAnalysisQuery,
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspStockAnalysisFields>>> {
    return this.openAnalysisStream('tsp-stock-analysis', TSP_STOCK_ANALYSIS, query, options)
  }

  streamFinancialAnalysis(
    query: TspFinancialAnalysisQuery,
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspFinancialAnalysisFields>>> {
    return this.openAnalysisStream('tsp-financial-analysis', TSP_FINANCIAL_ANALYSIS, query, options)
  }

  /** 策略 AI 构建流：同一条 NDJSON 通道，终止事件带上游对生成代码的判定。 */
  streamStrategyBuild(
    query: TspStrategyBuildQuery,
    options: { signal?: AbortSignal } = {},
  ): Promise<AsyncIterable<TspAnalysisEvent<TspStrategyBuildFields>>> {
    return this.openAnalysisStream('tsp-strategy-build', TSP_STRATEGY_BUILD, query, options)
  }
}

export function createDataManagementHttpClient(options: DataManagementHttpClientOptions = {}): DataManagementHttpClient {
  return new DataManagementHttpClient(options)
}
