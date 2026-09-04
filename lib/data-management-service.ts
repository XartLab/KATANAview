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
} from './data-management'

const DEFAULT_UPSTREAM_URL = 'http://127.0.0.1:3018'
const UPSTREAM_TIMEOUT_MS = 8_000
const MAX_RESPONSE_BYTES = 256 * 1024
const MAX_COLLECTION_ITEMS = 100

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

export type DataManagementServiceOptions = {
  baseUrl?: string
  allowRemote?: boolean
  bearerToken?: string
  fetcher?: typeof fetch
  timeoutMs?: number
  maxResponseBytes?: number
}

export type DataManagementErrorCode = 'configuration' | 'upstream' | 'unavailable' | 'action'

export class DataManagementServiceError extends Error {
  constructor(
    readonly code: DataManagementErrorCode,
    readonly status: number,
    message: string,
    readonly path?: string,
    readonly upstreamStatus?: number,
  ) {
    super(message)
  }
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

function sanitizePublicValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') return value.length <= 500 ? value : undefined
  if (depth >= 5) return undefined
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_COLLECTION_ITEMS)
      .map((item) => sanitizePublicValue(item, depth + 1))
      .filter((item) => item !== undefined)
  }
  if (!isObject(value)) return undefined

  const sanitized: JsonRecord = {}
  for (const key of Object.keys(PUBLIC_RESPONSE_KEYS)) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const child = sanitizePublicValue(value[key], depth + 1)
    if (child !== undefined) sanitized[key] = child
  }
  return sanitized
}

function sanitizePublicObject(value: unknown): JsonRecord | null {
  if (!isObject(value)) return null
  return sanitizePublicValue(value, 0) as JsonRecord
}

function sanitizeCapabilities(value: unknown): DataCapabilities | null {
  if (!isObject(value) || !isObject(value.capabilities)) return null
  const capabilities: Record<string, JsonRecord> = {}
  for (const [name, candidate] of Object.entries(value.capabilities).slice(0, MAX_COLLECTION_ITEMS)) {
    if (!/^[a-zA-Z0-9._-]{1,120}$/.test(name) || !isObject(candidate)) continue
    const capability: JsonRecord = {}
    for (const key of ['rpm', 'batch', 'subscribe'] as const) {
      if (!Object.prototype.hasOwnProperty.call(candidate, key)) continue
      const sanitized = sanitizePublicValue(candidate[key], 0)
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
  }
  private async request(path: string, init: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: JsonRecord } = {}): Promise<unknown> {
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
    } catch {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', path)
    }
    if (!response.ok) {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', path, response.status)
    }
    if (response.status === 204) return null

    const body = await readBoundedText(response, this.maxResponseBytes)
    if (!body) return null
    try {
      return JSON.parse(body) as unknown
    } catch {
      throw new DataManagementServiceError('upstream', 502, '数据服务请求失败', path)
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
    return sanitizePublicObject(result) ?? { ok: true }
  }
}

export function createDataManagementService(options: DataManagementServiceOptions = {}): DataManagementService {
  return new DataManagementService(options)
}
