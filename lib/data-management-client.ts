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
} from './data-management'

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

export class DataManagementHttpClient implements DataManagementClient {
  readonly basePath: string
  readonly fetcher: typeof fetch

  constructor(options: DataManagementHttpClientOptions = {}) {
    this.basePath = options.basePath ?? '/api/data-management'
    this.fetcher = options.fetcher ?? fetch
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
}

export function createDataManagementHttpClient(options: DataManagementHttpClientOptions = {}): DataManagementHttpClient {
  return new DataManagementHttpClient(options)
}
