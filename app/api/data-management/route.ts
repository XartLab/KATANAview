import { mutationHasSameOrigin, parseDataAction, type DataAction, type DataSchemaTable } from '@/lib/data-management'
import {
  createDataManagementService,
  DataManagementServiceError,
  type DataManagementService,
} from '@/lib/data-management-service'
import type { TspResult } from '@/lib/tsp-envelope'
import type { TspFinancialTable, TspLadderDirection, TspSectorKind } from '@/lib/tsp-market-flow'
import { encodeTspAnalysisNdjson, type TspAnalysisEvent } from '@/lib/tsp-rotation-analysis'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_MUTATION_BODY_BYTES = 16 * 1024
const MAX_MUTATIONS_PER_MINUTE = 30
const MAX_CONCURRENT_MUTATIONS = 4
/**
 * 截图导入的请求体上限：与 16 KiB 的 JSON 变更体分开设。正常自选截图都在 2MB 以内，
 * 4 MiB 留足余量，同时把「4 个并发变更 × 单张图」的驻留内存钉死在 16 MiB
 * （上游自己的硬上限是 12MB，代理只放更小的过去）。
 */
const MAX_IMAGE_BODY_BYTES = 4 * 1024 * 1024
const WATCHLIST_OCR_VIEW = 'tsp-watchlist-ocr'
const DESTRUCTIVE_MUTATION_COOLDOWN_MS = 60_000
const DESTRUCTIVE_ACTIONS: Record<DataAction['type'], boolean> = {
  sync: false,
  cancelPipelineJob: false,
  repairDaily: false,
  extendHistory: false,
  clearData: true,
  testEndpoint: false,
  switchEndpoint: false,
  setRealtime: false,
  setDataProviders: false,
  setRealtimeScope: false,
  setQuoteInterval: false,
  refreshIntraday: false,
  setSchedule: false,
  syncIndexInstruments: false,
  syncSymbol: false,
  setPullTypes: false,
  setMinuteSync: false,
  syncMinute: false,
  setPipelineRegime: false,
  setRegimeBatch: false,
  clearMinute: true,
  syncIndexDaily: false,
  setEnrichedBatchSize: false,
  setIndexDailyBatchSize: false,
  createExtension: false,
  updateExtension: false,
  deleteExtension: true,
  runExtension: false,
  testExtensionPull: false,
  fixExtensionSymbol: false,
  rebuildEnriched: false,
  refreshCache: false,
  // ── R2-A3 写侧 ──
  // 破坏性只给三条：清空全部告警历史、封单真实触发（落盘 + 飞书 + SSE，会真的把预警推到
  // 用户面前）、删除策略（删源文件，与删除扩展同级）。其余写都是可撤销或影响面有限的单条
  // 操作——把它们也标成破坏性会让 60s 全局冷却把正常编辑流程锁死。
  clearAlerts: true,
  deleteAlert: false,
  saveMonitorRule: false,
  deleteMonitorRule: false,
  testLadderRules: false,
  triggerLadderAlerts: true,
  saveRecapReport: false,
  deleteRecapReport: false,
  saveStockReport: false,
  deleteStockReport: false,
  saveFinancialReport: false,
  deleteFinancialReport: false,
  addWatchlistSymbol: false,
  addWatchlistSymbols: false,
  removeWatchlistSymbol: false,
  moveWatchlistSymbolToTop: false,
  setWatchlistSymbolGroup: false,
  createWatchlistGroup: false,
  renameWatchlistGroup: false,
  reorderWatchlistGroups: false,
  deleteWatchlistGroup: false,
  clearWatchlistGroup: false,
  addWatchlistGroupMember: false,
  removeWatchlistGroupMember: false,
  saveCustomSignal: false,
  deleteCustomSignal: false,
  generateCustomSignal: false,
  saveStrategyConfig: false,
  resetStrategyConfig: false,
  validateStrategyCode: false,
  saveStrategyCode: false,
  saveCompositeStrategy: false,
  deleteStrategy: true,
  reloadStrategies: false,
}

class RequestBodyTooLargeError extends Error {}

let lastDestructiveMutationAt = Number.NEGATIVE_INFINITY
let activeMutations = 0
let activeDestructiveMutations = 0
const mutationTimestamps: number[] = []

function noStoreJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

/**
 * 上游对参数错误的说明（已在服务端过脱敏白名单：单行、无路径、无 URL）必须带到调用方——
 * 策略代码保存被拒、规则字段非法这类失败，不给 detail 就只能瞎猜。
 */
function serviceFailure(error: unknown): Response {
  if (error instanceof DataManagementServiceError) {
    const detail = error.upstreamDetail === undefined ? '' : `：${error.upstreamDetail}`
    return noStoreJson({ error: `${error.message}${detail}` }, error.status)
  }
  return noStoreJson({ error: '数据服务请求失败' }, 502)
}

function rateLimitedResponse(): Response {
  return Response.json(
    { error: '数据操作过于频繁，请稍后重试' },
    { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
  )
}

function sameOriginMutation(request: Request): boolean {
  return mutationHasSameOrigin(request) && request.headers.get('sec-fetch-site') !== 'cross-site'
}

/** 按上限读完请求体；超限即拒，绝不截断后当成完整请求处理。 */
async function readBoundedBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const contentLength = request.headers.get('content-length')
  const declaredLength = contentLength === null ? null : Number(contentLength)
  if (declaredLength !== null && (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > limit)) {
    throw new RequestBodyTooLargeError()
  }
  if (request.body === null) throw new SyntaxError()

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel()
        throw new RequestBodyTooLargeError()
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
  return bytes
}

async function readMutationBody(request: Request): Promise<unknown> {
  const bytes = await readBoundedBody(request, MAX_MUTATION_BODY_BYTES)
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    throw new SyntaxError('请求体必须是有效 JSON')
  }
}

/** 截图导入没有 DataAction，因此按「是否破坏性」取额度，而不是按操作类型。 */
function acquireMutation(destructive: boolean): (() => void) | null {
  const now = Date.now()
  const windowStart = now - 60_000
  let expired = 0
  while (expired < mutationTimestamps.length && mutationTimestamps[expired]! <= windowStart) expired += 1
  if (expired > 0) mutationTimestamps.splice(0, expired)

  const rateLimited = mutationTimestamps.length >= MAX_MUTATIONS_PER_MINUTE
  const concurrencyLimited = activeMutations >= MAX_CONCURRENT_MUTATIONS
  const destructiveLimited =
    destructive &&
    (activeDestructiveMutations >= 1 || now - lastDestructiveMutationAt < DESTRUCTIVE_MUTATION_COOLDOWN_MS)
  if (rateLimited || concurrencyLimited || destructiveLimited) return null

  mutationTimestamps.push(now)
  activeMutations += 1
  if (destructive) {
    lastDestructiveMutationAt = now
    activeDestructiveMutations += 1
  }
  let released = false
  return () => {
    if (released) return
    released = true
    activeMutations -= 1
    if (destructive) activeDestructiveMutations -= 1
  }
}

function positiveInteger(value: string | null, fallback: number, max: number): number | null {
  if (value === null) return fallback
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : null
}

/**
 * A 股研究读视图：只读，不进入变更限流/并发/冷却计数，仍受服务端超时与体积上限约束。
 * 参数只做存在性提取，范围与门控校验由服务端唯一边界负责。
 */
const TSP_READ_VIEWS: Record<string, (service: DataManagementService, search: URLSearchParams) => Promise<TspResult<unknown>>> = {
  'tsp-concepts': (service) => service.getConcepts(),
  'tsp-daily': (service, search) =>
    service.getDailyBars({
      symbol: search.get('symbol') ?? '',
      days: optionalCount(search.get('days')),
      ...optionalText(search.get('startDate'), 'startDate'),
      ...optionalText(search.get('endDate'), 'endDate'),
    }),
  'tsp-minute': (service, search) =>
    service.getMinuteBars({ symbol: search.get('symbol') ?? '', ...optionalText(search.get('date'), 'date') }),
  'tsp-financials': (service, search) =>
    service.getFinancials({
      symbol: search.get('symbol') ?? '',
      ...optionalText(search.get('table') as TspFinancialTable | null, 'table'),
    }),
  'tsp-screener-strategies': (service, search) =>
    service.listScreenerStrategies({
      ...optionalText(search.get('assetType'), 'assetType'),
      ...optionalText(search.get('timeframe'), 'timeframe'),
    }),
  'tsp-screener-preset': (service, search) =>
    service.runScreenerStrategy({
      strategy: search.get('strategy') ?? '',
      ...optionalText(search.get('asOf'), 'asOf'),
      ...optionalText(search.get('assetType'), 'assetType'),
    }),
  // 自定义选股条件走只读 POST（见 TSP_READ_POST_VIEWS）：条件表达式体积不适合塞进 URL。
  'tsp-screener-cache': (service) => service.getScreenerCacheSummary(),
  'tsp-screener-cached-result': (service, search) => service.getCachedScreenerResult(search.get('strategy') ?? ''),
  'tsp-market-snapshot': (service) => service.getMarketSnapshot(),
  'tsp-rotation': (service, search) =>
    service.getRotationMatrix({
      ...optionalText(search.get('kind') as TspSectorKind | null, 'kind'),
      days: optionalCount(search.get('days')),
      level: optionalCount(search.get('level')),
    }),
  'tsp-limit-up': (service, search) =>
    service.getLimitUpLadder({
      ...optionalText(search.get('asOf'), 'asOf'),
      ...optionalText(search.get('direction') as TspLadderDirection | null, 'direction'),
    }),
  'tsp-monitor-rules': (service) => service.getMonitorRules(),
  'tsp-monitor-options': (service) => service.getMonitorRuleOptions(),
  // 市场级只读：与个股读走同一条只读通道，同样不进入变更限流/并发/冷却计数。
  'tsp-abnormal-intraday': (service, search) => service.getAbnormalIntraday({ limit: optionalCount(search.get('limit')) }),
  'tsp-abnormal-overview': (service, search) =>
    service.getAbnormalOverview({
      minCloseness: optionalCount(search.get('minCloseness')),
      limit: optionalCount(search.get('limit')),
    }),
  'tsp-regime-latest': (service) => service.getRegimeLatest(),
  'tsp-regime-history': (service, search) =>
    service.getRegimeHistory({
      ...optionalText(search.get('start'), 'start'),
      ...optionalText(search.get('end'), 'end'),
      limit: optionalCount(search.get('limit')),
    }),
  'tsp-regime-states': (service, search) => service.getRegimeStates({ days: optionalCount(search.get('days')) }),
  'tsp-regime-phases': (service, search) =>
    service.getRegimePhases({
      ...optionalText(search.get('start'), 'start'),
      ...optionalText(search.get('end'), 'end'),
    }),
  'tsp-regime-mainline': (service, search) =>
    service.getRegimeMainline({
      ...optionalText(search.get('kind') as TspSectorKind | null, 'kind'),
      ...optionalText(search.get('start'), 'start'),
      ...optionalText(search.get('end'), 'end'),
      top: optionalCount(search.get('top')),
    }),
  'tsp-dragon-tiger': (service, search) => service.getDragonTiger({ ...optionalText(search.get('date'), 'date') }),
  'tsp-auction-benchmark': (service, search) => service.getAuctionBenchmark({ ...optionalText(search.get('date'), 'date') }),
  'tsp-market-overview': (service, search) => service.getMarketOverview({ ...optionalText(search.get('asOf'), 'asOf') }),
  'tsp-intraday-indices': (service, search) => {
    const symbols = search.getAll('symbols')
    return service.getIntradayIndices(symbols.length === 0 ? {} : { symbols })
  },
  'tsp-index-daily': (service, search) =>
    service.getIndexDailyBars({
      symbol: search.get('symbol') ?? '',
      limit: optionalCount(search.get('limit')),
      ...optionalText(search.get('startDate'), 'startDate'),
      ...optionalText(search.get('endDate'), 'endDate'),
    }),
  'tsp-index-minute': (service, search) =>
    service.getIndexMinuteBars({ symbol: search.get('symbol') ?? '', ...optionalText(search.get('date'), 'date') }),
  // 个股维度只读：关键价位、财务同步状态、维度成分穿透与分时、标的检索。
  'tsp-stock-levels': (service, search) =>
    service.getStockLevels({ symbol: search.get('symbol') ?? '', days: optionalCount(search.get('days')) }),
  'tsp-financial-status': (service) => service.getFinancialStatus(),
  'tsp-dimension-members': (service, search) =>
    service.getDimensionMembers({
      ...optionalText(search.get('configId'), 'configId'),
      field: search.get('field') ?? '',
      value: search.get('value') ?? '',
      ...optionalText(search.get('date'), 'date'),
      limit: optionalCount(search.get('limit')),
    }),
  'tsp-dimension-intraday': (service, search) =>
    service.getDimensionIntraday({
      ...optionalText(search.get('configId'), 'configId'),
      field: search.get('field') ?? '',
      value: search.get('value') ?? '',
      ...optionalText(search.get('date'), 'date'),
    }),
  'tsp-instrument-search': (service, search) => {
    const assetTypes = search.getAll('assetTypes')
    return service.searchInstruments({
      keyword: search.get('keyword') ?? '',
      limit: optionalCount(search.get('limit')),
      ...(assetTypes.length === 0 ? {} : { assetTypes }),
    })
  },
  // 写侧配套只读：与其余读同一条只读通道，同样不进入变更限流/并发/冷却计数。
  'tsp-alerts': (service, search) =>
    service.getAlerts({
      days: optionalCount(search.get('days')),
      limit: optionalCount(search.get('limit')),
      ...optionalText(search.get('origin'), 'origin'),
      ...optionalText(search.get('type'), 'type'),
    }),
  'tsp-custom-signals': (service) => service.listCustomSignals(),
  'tsp-signal-options': (service) => service.getCustomSignalOptions(),
  'tsp-strategies': (service, search) =>
    service.listStrategies({
      ...optionalText(search.get('assetType'), 'assetType'),
      ...optionalText(search.get('timeframe'), 'timeframe'),
    }),
  'tsp-strategy': (service, search) => service.getStrategyDetail({ strategyId: search.get('strategyId') ?? '' }),
  'tsp-strategy-source': (service, search) => service.getStrategySource({ strategyId: search.get('strategyId') ?? '' }),
  'tsp-watchlist': (service) => service.getWatchlist(),
  'tsp-watchlist-enriched': (service) => service.getWatchlistEnriched(),
  'tsp-watchlist-groups': (service) => service.getWatchlistGroups(),
  'tsp-ocr-status': (service) => service.getOcrStatus(),
  'tsp-recap-reports': (service) => service.listRecapReports(),
  'tsp-stock-reports': (service) => service.listStockReports(),
  'tsp-financial-reports': (service) => service.listFinancialReports(),
}

/** 缺省参数必须整体缺席，而不是显式 undefined，否则会盖掉服务端的默认值语义。 */
function optionalText<K extends string, V extends string>(value: V | null, key: K): Partial<Record<K, V>> {
  return value === null ? {} : ({ [key]: value } as Record<K, V>)
}

function optionalCount(value: string | null): number | undefined {
  return value === null ? undefined : Number(value)
}

/**
 * 只读 POST 视图：请求体承载体积较大的读参数（自定义选股条件）。仍走同源校验、Content-Type
 * 与 16 KiB 请求体上限，但不进入变更限流/并发/破坏性冷却计数。
 */
const TSP_READ_POST_VIEWS: Record<string, (service: DataManagementService, input: unknown) => Promise<TspResult<unknown>>> = {
  'tsp-screener-custom': (service, input) => {
    const body = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
    return service.runScreenerConditions({
      conditions: Array.isArray(body.conditions) ? (body.conditions as string[]) : [],
      ...(typeof body.orderBy === 'string' ? { orderBy: body.orderBy } : {}),
      ...(typeof body.limit === 'number' ? { limit: body.limit } : {}),
      ...(typeof body.asOf === 'string' ? { asOf: body.asOf } : {}),
    })
  },
  // 批量查名称：代码列表体积可观且是集合参数，走只读 POST；裸数组的上游形状在服务端组装。
  'tsp-instrument-names': (service, input) => {
    const body = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
    return service.getInstrumentNames({ symbols: Array.isArray(body.symbols) ? (body.symbols as string[]) : [] })
  },
}

/**
 * 流式只读视图：四条 AI 分析流。与其余只读 POST 视图同样走同源校验、Content-Type 与 16 KiB
 * 请求体上限，但响应是 NDJSON 流——逐行转发，绝不缓冲整段结论。
 */
const TSP_STREAM_POST_VIEWS: Record<
  string,
  (service: DataManagementService, input: unknown) => Promise<AsyncIterable<TspAnalysisEvent<object>>>
> = {
  'tsp-rotation-analysis': (service, input) => {
    const body = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
    return service.streamRotationAnalysis({
      ...(body.kind === 'concept' || body.kind === 'industry' ? { kind: body.kind } : {}),
      ...(typeof body.days === 'number' ? { days: body.days } : {}),
      ...(typeof body.level === 'number' ? { level: body.level } : {}),
      ...(typeof body.focus === 'string' ? { focus: body.focus } : {}),
    })
  },
  'tsp-recap-analysis': (service, input) => {
    const body = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
    return service.streamRecapAnalysis({
      ...(typeof body.asOf === 'string' ? { asOf: body.asOf } : {}),
      ...(typeof body.focus === 'string' ? { focus: body.focus } : {}),
    })
  },
  'tsp-stock-analysis': (service, input) => {
    const body = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
    return service.streamStockAnalysis({
      symbol: typeof body.symbol === 'string' ? body.symbol : '',
      ...(typeof body.focus === 'string' ? { focus: body.focus } : {}),
    })
  },
  'tsp-financial-analysis': (service, input) => {
    const body = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
    return service.streamFinancialAnalysis({
      symbol: typeof body.symbol === 'string' ? body.symbol : '',
      ...(typeof body.focus === 'string' ? { focus: body.focus } : {}),
    })
  },
  'tsp-strategy-build': (service, input) => {
    const body = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
    return service.streamStrategyBuild({
      step: body.step === 2 ? 2 : 1,
      ...(typeof body.strategyId === 'string' ? { strategyId: body.strategyId } : {}),
      ...(typeof body.name === 'string' ? { name: body.name } : {}),
      ...(typeof body.description === 'string' ? { description: body.description } : {}),
      ...(typeof body.direction === 'string' ? { direction: body.direction } : {}),
      ...(typeof body.rules === 'string' ? { rules: body.rules } : {}),
      ...(body.executionBackend === 'polars_expr' || body.executionBackend === 'matrix_native'
        ? { executionBackend: body.executionBackend }
        : {}),
      ...(typeof body.currentCode === 'string' ? { currentCode: body.currentCode } : {}),
      ...(typeof body.instruction === 'string' ? { instruction: body.instruction } : {}),
    })
  },
}

export async function GET(request: Request): Promise<Response> {
  try {
    const search = new URL(request.url).searchParams
    const view = search.get('view')
    const service = createDataManagementService()
    if (view === null || view === 'overview') return noStoreJson(await service.getOverview())
    if (view === 'status') return noStoreJson(await service.getDataStatus())
    if (view === 'regime') return noStoreJson(await service.getRegimeCoverage())
    if (view === 'intraday') return noStoreJson(await service.getIntradayStatus())
    if (view === 'preferences') return noStoreJson(await service.getPreferences())
    if (view === 'capabilities') return noStoreJson(await service.getCapabilities())
    if (view === 'capability-matrix') return noStoreJson(await service.getCapabilityMatrix())
    if (view === 'extensions') return noStoreJson(await service.listExtensions())
    if (view === 'endpoints') return noStoreJson(await service.listEndpoints())
    if (view === 'quote-interval') return noStoreJson(await service.getQuoteInterval())
    if (view === 'version') return noStoreJson({ version: await service.getVersion() })
    if (view === 'jobs') {
      const limit = positiveInteger(search.get('limit'), 20, 100)
      return limit === null ? noStoreJson({ error: '任务数量范围无效' }, 400) : noStoreJson(await service.listPipelineJobs(limit))
    }
    if (view === 'job') {
      const id = search.get('id')
      return id === null ? noStoreJson({ error: '缺少任务标识' }, 400) : noStoreJson(await service.getPipelineJob(id))
    }
    if (view === 'schema') {
      const table = search.get('table')
      return table === null
        ? noStoreJson({ error: '缺少数据表标识' }, 400)
        : noStoreJson(await service.getSchema(table as DataSchemaTable))
    }
    const tspRead = view === null ? undefined : TSP_READ_VIEWS[view]
    if (tspRead !== undefined) {
      const result = await tspRead(service, search)
      return noStoreJson(result, result.status === 'error' ? 502 : 200)
    }
    return noStoreJson({ error: '不支持的数据视图' }, 400)
  } catch (error) {
    return serviceFailure(error)
  }
}

/**
 * 自选截图导入：唯一的二进制写入。请求体上限 4 MiB（不与 16 KiB 的 JSON 变更体共用），
 * 同样进变更限流与并发计数，但不是破坏性操作——上游只识别、不写自选。
 */
async function importWatchlistImage(request: Request): Promise<Response> {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (!contentType.startsWith('image/')) return noStoreJson({ error: '请求体必须是图片' }, 415)

  let data: Uint8Array<ArrayBuffer>
  try {
    data = await readBoundedBody(request, MAX_IMAGE_BODY_BYTES)
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return noStoreJson({ error: '图片超出 4 MiB 上限' }, 413)
    return noStoreJson({ error: '请求体无效' }, 400)
  }

  const releaseMutation = acquireMutation(false)
  if (releaseMutation === null) return rateLimitedResponse()
  try {
    return noStoreJson(await createDataManagementService().importWatchlistImage({ data, contentType }))
  } catch (error) {
    return serviceFailure(error)
  } finally {
    releaseMutation()
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!sameOriginMutation(request)) return noStoreJson({ error: '拒绝跨站请求' }, 403)

  let readView: string | null = null
  try {
    readView = new URL(request.url).searchParams.get('view')
  } catch {
    return noStoreJson({ error: '请求地址无效' }, 400)
  }
  if (readView === WATCHLIST_OCR_VIEW) return importWatchlistImage(request)

  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
    return noStoreJson({ error: '请求体必须是 JSON' }, 415)
  }

  let input: unknown
  try {
    input = await readMutationBody(request)
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return noStoreJson({ error: '请求体过大' }, 413)
    return noStoreJson({ error: '请求体必须是有效 JSON' }, 400)
  }

  if (readView !== null) {
    const tspStream = TSP_STREAM_POST_VIEWS[readView]
    if (tspStream !== undefined) {
      try {
        const events = await tspStream(createDataManagementService(), input)
        return new Response(encodeTspAnalysisNdjson(events), {
          status: 200,
          headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-store',
            // 反代/网关缓冲会把增量渲染变成一次性输出。
            'X-Accel-Buffering': 'no',
          },
        })
      } catch (error) {
        return serviceFailure(error)
      }
    }
    const tspRead = TSP_READ_POST_VIEWS[readView]
    if (tspRead === undefined) return noStoreJson({ error: '不支持的数据视图' }, 400)
    try {
      const result = await tspRead(createDataManagementService(), input)
      return noStoreJson(result, result.status === 'error' ? 502 : 200)
    } catch (error) {
      return serviceFailure(error)
    }
  }

  let action: DataAction
  try {
    action = parseDataAction(input)
  } catch (error) {
    const message = error instanceof Error ? error.message : '请求体无效'
    return noStoreJson({ error: message }, 400)
  }

  const releaseMutation = acquireMutation(DESTRUCTIVE_ACTIONS[action.type])
  if (releaseMutation === null) return rateLimitedResponse()

  try {
    return noStoreJson(await createDataManagementService().execute(action))
  } catch (error) {
    return serviceFailure(error)
  } finally {
    releaseMutation()
  }
}
