import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTspReadCache } from '@/lib/data-management-service'
import { GET, POST } from './route'

const testEnv = (globalThis as typeof globalThis & {
  process?: { env: Record<string, string | undefined> }
}).process?.env ?? {}

const upstreamPaths = [
  '/api/data/status',
  '/api/regime/coverage',
  '/api/intraday/status',
  '/api/pipeline/jobs',
  '/api/settings/preferences',
  '/api/capabilities',
  '/api/ext-data',
  '/api/data/version',
]

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
const conceptsUrl = 'http://localhost/api/data-management?view=tsp-concepts'
type FetchMock = (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>
let fetchMock = vi.fn<FetchMock>()

describe('/api/data-management', () => {
  beforeEach(() => {
    delete testEnv.KATANA_DATA_API_URL
    delete testEnv.KATANA_DATA_API_ALLOW_REMOTE
    fetchMock = vi.fn<FetchMock>()
    vi.stubGlobal('fetch', fetchMock)
    resetTspReadCache()
  })

  afterEach(() => {
    delete testEnv.KATANA_DATA_API_URL
    delete testEnv.KATANA_DATA_API_ALLOW_REMOTE
    delete testEnv.KATANA_DATA_API_BEARER_TOKEN
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('aggregates the registered overview paths and strips sensitive preferences', async () => {
    const payloads: Record<string, unknown> = {
      '/api/data/status': {
        daily: { rows: 120, earliest_date: '2024-01-02', latest_date: '2024-08-23', symbols_covered: 3, trading_days: 160 },
        storage: { total_size_mb: 12.5 },
        database_password: 'status-secret',
      },
      '/api/regime/coverage': { rows: 80, earliest_date: '2024-01-02', latest_date: '2024-08-23' },
      '/api/intraday/status': { enabled: true, running: false, interval_s: 3 },
      '/api/pipeline/jobs': { active_id: null, jobs: [], error: 'job-secret' },
      '/api/settings/preferences': {
        realtime_quotes_enabled: true,
        daily_data_provider: 'tickflow',
        feishu_webhook_secret: 'must-not-leak',
      },
      '/api/capabilities': {
        label: 'TickFlow',
        capabilities: { 'kline.daily.batch': { rpm: 30, batch: 100, subscribe: null } },
        privateKey: 'capability-secret',
      },
      '/api/ext-data': { items: [{ id: 'concept', label: '概念', description: '概念数据', token: 'extension-secret' }] },
      '/api/data/version': { version: 'v1.2.3' },
    }
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => {
      const path = new URL(String(input)).pathname
      return jsonResponse(payloads[path])
    })

    const response = await GET(new Request('http://localhost/api/data-management'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(fetchMock).toHaveBeenCalledTimes(upstreamPaths.length)
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).origin).toBe('http://127.0.0.1:3018')
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual(
      expect.arrayContaining(upstreamPaths),
    )
    expect(new URL(String(fetchMock.mock.calls.find(([input]) => new URL(String(input)).pathname === '/api/pipeline/jobs')?.[0])).search).toBe(
      '?limit=20',
    )
    expect(body).toMatchObject({
      dataStatus: {
        daily: { rows: 120, earliest_date: '2024-01-02', latest_date: '2024-08-23', symbols_covered: 3, trading_days: 160 },
        storage: { total_size_mb: 12.5 },
      },
      regimeCoverage: { rows: 80, earliest_date: '2024-01-02', latest_date: '2024-08-23' },
      intradayStatus: { enabled: true, running: false, interval_s: 3 },
      jobs: { active_id: null, jobs: [] },
      preferences: { realtime_quotes_enabled: true, daily_data_provider: 'tickflow' },
      capabilities: {
        label: 'TickFlow',
        capabilities: { 'kline.daily.batch': { rpm: 30, batch: 100, subscribe: null } },
      },
      extensions: { items: [{ id: 'concept', label: '概念', description: '概念数据' }] },
      version: 'v1.2.3',
      warnings: [],
    })
    for (const secret of ['must-not-leak', 'status-secret', 'job-secret', 'capability-secret', 'extension-secret']) {
      expect(JSON.stringify(body)).not.toContain(secret)
    }
  })

  it('reports a failed aggregate without exposing its upstream response body', async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => {
      const path = new URL(String(input)).pathname
      if (path === '/api/data/status') {
        return new Response('database_password=upstream-secret', { status: 500 })
      }
      if (path === '/api/capabilities') return jsonResponse({ label: 'TickFlow', capabilities: {} })
      if (path === '/api/data/version') return jsonResponse({ version: 'v1.0.0' })
      return jsonResponse({})
    })

    const response = await GET(new Request('http://localhost/api/data-management'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.dataStatus).toBeNull()
    expect(body.warnings).toEqual([
      '/api/data/status 返回 HTTP 500',
      '/api/pipeline/jobs?limit=20 不可用',
      '/api/ext-data 不可用',
    ])
    expect(JSON.stringify(body)).not.toContain('upstream-secret')
  })

  it('returns 503 when every overview request fails', async () => {
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED bearer=upstream-secret'))

    const response = await GET(new Request('http://localhost/api/data-management'))
    const body = await response.json()

    expect(response.status).toBe(503)
    expect(body).toEqual({ error: '数据服务不可用' })
    expect(JSON.stringify(body)).not.toContain('upstream-secret')
  })

  it('returns only sanitized registered endpoints', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        version: 2,
        description: 'TickFlow endpoints',
        healthPath: '/health',
        testRounds: 4,
        source: 'remote',
        token: 'registry-secret',
        endpoints: [
          {
            id: 'sg',
            url: 'https://sg-api.tickflow.org/',
            label: 'Singapore',
            region: 'ap-southeast-1',
            description: 'APAC endpoint',
            premium: false,
            apiKey: 'endpoint-secret',
          },
          { id: 'credentials', url: 'https://user:password@example.com' },
          { id: 'query', url: 'https://example.com?token=secret' },
        ],
      }),
    )

    const response = await GET(new Request('http://localhost/api/data-management?view=endpoints'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({
      version: 2,
      description: 'TickFlow endpoints',
      healthPath: '/health',
      testRounds: 4,
      source: 'remote',
      endpoints: [
        {
          id: 'sg',
          url: 'https://sg-api.tickflow.org',
          label: 'Singapore',
          region: 'ap-southeast-1',
          description: 'APAC endpoint',
          premium: false,
        },
      ],
    })
    expect(JSON.stringify(body)).not.toContain('secret')
  })
  it('returns the sanitized capability routing matrix as an independent view', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        tickflow_tier: 'plugin',
        capabilities: [
          {
            id: 'daily',
            label: '日线',
            desc: '日线行情',
            field: 'daily_data_provider',
            default: 'tushare',
            tf_tier: 'full',
            tf_available: true,
            usable: true,
            current: 'tushare',
            current_display: 'Tushare',
            effective: 'custom',
            effective_display: 'Custom',
            candidates: [{ name: 'custom', display: 'Custom', kind: 'custom', available: true, status: 'ready', note: null }],
            pending: [],
          },
        ],
        secret: 'matrix-secret',
      }),
    )

    const response = await GET(new Request('http://localhost/api/data-management?view=capability-matrix'))

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.json()
    expect(body).toMatchObject({
      tickflow_tier: 'plugin',
      capabilities: [{ id: 'daily', field: 'daily_data_provider', effective: 'custom' }],
    })
    expect(JSON.stringify(body)).not.toContain('matrix-secret')
  })



  it('adapts reusable job, schema, and quote-interval reads to fixed upstream paths', async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => {
      const url = new URL(String(input))
      if (url.pathname === '/api/pipeline/jobs/job_1') return jsonResponse({ id: 'job_1', status: 'running', log: 'secret' })
      if (url.pathname === '/api/data/schema/enriched') return jsonResponse([{ name: 'close', type: 'float', desc: '收盘价' }])
      if (url.pathname === '/api/settings/preferences/quote-interval') {
        return jsonResponse({ interval: 3, min_interval: 0.5, max_interval: 60 })
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const job = await GET(new Request('http://localhost/api/data-management?view=job&id=job_1'))
    const schema = await GET(new Request('http://localhost/api/data-management?view=schema&table=enriched'))
    const quoteInterval = await GET(new Request('http://localhost/api/data-management?view=quote-interval'))
    const invalidLimit = await GET(new Request('http://localhost/api/data-management?view=jobs&limit=101'))

    expect(await job.json()).toEqual({ id: 'job_1', status: 'running' })
    expect(await schema.json()).toEqual([{ name: 'close', type: 'float', desc: '收盘价' }])
    expect(await quoteInterval.json()).toEqual({ interval: 3, min_interval: 0.5, max_interval: 60 })
    expect(invalidLimit.status).toBe(400)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
  it('rejects a cross-origin mutation before contacting the upstream service', async () => {
    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      }),
    )

    expect(response.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects mutations without Origin and never trusts a matching public request host', async () => {
    const missingOrigin = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      }),
    )
    const publicHost = await POST(
      new Request('https://attacker.example/api/data-management', {
        method: 'POST',
        headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      }),
    )
    expect(missingOrigin.status).toBe(403)
    expect(publicHost.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts equivalent loopback hostnames when Next normalizes the request URL', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, job_id: 'job_1' }))
    const response = await POST(
      new Request('http://localhost:3021/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:3021', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      }),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, job_id: 'job_1' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('allows endpoint tests only for a sanitized registered URL', async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname
      if (path === '/api/settings/endpoints') {
        return jsonResponse({ endpoints: [{ id: 'sg', url: 'https://sg-api.tickflow.org/' }] })
      }
      if (path === '/api/settings/test_endpoint') {
        expect(init?.method).toBe('POST')
        expect(JSON.parse(String(init?.body))).toEqual({ url: 'https://sg-api.tickflow.org', rounds: 5 })
        return jsonResponse({ ok: true, median_ms: 23 })
      }
      throw new Error(`unexpected path: ${path}`)
    })

    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'testEndpoint', url: 'https://sg-api.tickflow.org/' }),
      }),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, median_ms: 23 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('rejects an unregistered endpoint without invoking the endpoint test', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ endpoints: [{ id: 'sg', url: 'https://sg-api.tickflow.org' }] }),
    )

    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'testEndpoint', url: 'https://other.example' }),
      }),
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: '端点未登记' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('接受单个数据集路由更新并转发原始 provider id', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'setDataProviders',
          providers: { daily_data_provider: 'custom' },
        }),
      }),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [input, init] = fetchMock.mock.calls[0]!
    expect(new URL(String(input)).pathname).toBe('/api/settings/preferences/data-providers')
    expect(init).toMatchObject({
      method: 'PUT',
      body: JSON.stringify({ daily_data_provider: 'custom' }),
    })
  })
  it('supports cancelling running pipeline jobs', async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname
      if (path !== '/api/pipeline/jobs/job_123/cancel') {
        throw new Error(`unexpected path: ${path}`)
      }
      expect(init?.method).toBe('POST')
      return jsonResponse({ ok: true, status: 'cancel_requested' })
    })

    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'cancelPipelineJob', id: 'job_123' }),
      }),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, status: 'cancel_requested' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('返回缺失扩展时 404', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [{ id: 'concept' }] }))

    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'runExtension', id: 'missing' }),
      }),
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: '扩展数据不存在' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('requires explicit HTTPS and a bearer credential for a remote upstream', async () => {
    testEnv.KATANA_DATA_API_URL = 'https://data-service.example'
    testEnv.KATANA_DATA_API_ALLOW_REMOTE = 'true'

    const missingCredential = await GET(new Request('http://localhost/api/data-management?view=endpoints'))
    expect(missingCredential.status).toBe(503)
    expect(await missingCredential.json()).toEqual({ error: '数据服务配置无效' })
    expect(fetchMock).not.toHaveBeenCalled()

    testEnv.KATANA_DATA_API_URL = 'http://data-service.example'
    testEnv.KATANA_DATA_API_BEARER_TOKEN = 'remote-test-credential'
    const insecure = await GET(new Request('http://localhost/api/data-management?view=endpoints'))
    expect(insecure.status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()

    testEnv.KATANA_DATA_API_URL = 'https://data-service.example'
    fetchMock.mockResolvedValue(jsonResponse({ endpoints: [{ url: 'https://api.tickflow.org' }] }))
    const authorized = await GET(new Request('http://localhost/api/data-management?view=endpoints'))

    expect(authorized.status).toBe(200)
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://data-service.example/api/settings/endpoints')
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers).toMatchObject({
      Authorization: 'Bearer remote-test-credential',
    })
  })

  it('does not expose an upstream mutation error body', async () => {
    fetchMock.mockResolvedValue(new Response('{"detail":"filesystem D:/secret-data"}', { status: 500 }))

    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      }),
    )
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toEqual({ error: '数据服务请求失败' })
    expect(JSON.stringify(body)).not.toContain('secret-data')
  })

  it('requires the exact clear confirmation before contacting upstream', async () => {
    const response = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'clearData', confirmation: 'CLEAR LOCAL MARKET DATA ' }),
      }),
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: '清除确认短语不匹配' })
    expect(fetchMock).not.toHaveBeenCalled()
  })


  it('imports the route and enforces clear concurrency plus cooldown', async () => {
    vi.useFakeTimers({ now: Date.now() + 60_000 })
    let resolveFirst!: (response: Response) => void
    fetchMock
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockResolvedValue(jsonResponse({ ok: true }))
    const makeRequest = () =>
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'clearData', confirmation: 'CLEAR LOCAL MARKET DATA' }),
      })

    const running = POST(makeRequest())
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const concurrent = await POST(makeRequest())
    resolveFirst(jsonResponse({ ok: true }))
    const accepted = await running
    const coolingDown = await POST(makeRequest())
    await vi.advanceTimersByTimeAsync(60_001)
    const afterCooldown = await POST(makeRequest())

    expect(accepted.status).toBe(200)
    expect(concurrent.status).toBe(429)
    expect(coolingDown.status).toBe(429)
    expect(afterCooldown.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [input, init] = fetchMock.mock.calls[0]!
    expect(new URL(String(input)).pathname).toBe('/api/data/clear')
    expect(init).toMatchObject({ method: 'POST' })
    expect((init as RequestInit).body).toBeUndefined()
  })
  it('rejects oversized request and upstream response bodies without exposing their contents', async () => {
    const oversizedRequest = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync', padding: 'x'.repeat(20_000) }),
      }),
    )
    expect(oversizedRequest.status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValue(jsonResponse({ endpoints: [{ url: `https://${'x'.repeat(300_000)}.example` }] }))
    const oversizedResponse = await GET(new Request('http://localhost/api/data-management?view=endpoints'))
    expect(oversizedResponse.status).toBe(502)
    expect(await oversizedResponse.json()).toEqual({ error: '数据服务请求失败' })
  })

  it('bounds concurrent mutations and releases capacity after completion', async () => {
    const resolvers: Array<(response: Response) => void> = []
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve)
        }),
    )
    const makeRequest = () =>
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      })

    const running = Array.from({ length: 4 }, () => POST(makeRequest()))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    const rejected = await POST(makeRequest())
    expect(rejected.status).toBe(429)
    expect(fetchMock).toHaveBeenCalledTimes(4)

    for (const resolve of resolvers) resolve(jsonResponse({ ok: true }))
    const completed = await Promise.all(running)
    expect(completed.every((response) => response.status === 200)).toBe(true)
  })

  it('rate limits sustained mutation bursts', async () => {
    vi.useFakeTimers({ now: Date.now() + 300_000 })
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))
    const makeRequest = () =>
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      })

    const allowed: Response[] = []
    for (let index = 0; index < 30; index += 1) allowed.push(await POST(makeRequest()))
    const rejected = await POST(makeRequest())

    expect(allowed.every((response) => response.status === 200)).toBe(true)
    expect(rejected.status).toBe(429)
    expect(rejected.headers.get('retry-after')).toBe('60')
    expect(fetchMock).toHaveBeenCalledTimes(30)
  })

  it('把概念读代理成成功信封并归一化沪市后缀', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ id: 'ext_gn_ths', rows: [{ symbol: '600519.SH', name: '贵州茅台', 所属概念: '白酒;白酒' }] }),
    )

    const response = await GET(new Request(conceptsUrl))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const requested = new URL(String(fetchMock.mock.calls[0]?.[0]))
    expect(requested.origin).toBe('http://127.0.0.1:3018')
    expect(requested.pathname).toBe('/api/ext-data/ext_gn_ths/rows')
    expect(body).toMatchObject({
      status: 'ok',
      dropped: 0,
      records: [{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] }],
    })
    expect(typeof body.fetchedAt).toBe('number')
    expect(body.error).toBeUndefined()
    expect(body.warning).toBeUndefined()
  })

  it('把空上游响应当成 empty 而不是错误', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ rows: [] }))

    const response = await GET(new Request(conceptsUrl))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ status: 'empty', records: [], dropped: 0 })
    expect(typeof body.fetchedAt).toBe('number')
    expect(body.error).toBeUndefined()
  })

  it('丢弃非法记录后返回 partial 信封与丢弃计数', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([
        { symbol: '600519.SH', name: '贵州茅台', concepts: ['白酒'] },
        { symbol: 'not-a-code', name: '异常标的', concepts: ['白酒'] },
        { symbol: '000001.SZ', name: '', concepts: ['银行'] },
        42,
      ]),
    )

    const response = await GET(new Request(conceptsUrl))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      status: 'partial',
      dropped: 3,
      warning: '已丢弃 3 条非法概念成分记录',
      records: [{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] }],
    })
  })

  it('上游非 2xx 时返回 502 脱敏信封而不泄露上游响应体', async () => {
    fetchMock.mockResolvedValue(new Response('database_password=upstream-secret', { status: 500 }))

    const response = await GET(new Request(conceptsUrl))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toMatchObject({
      status: 'error',
      error: 'TSP 接口返回 HTTP 500',
      records: [],
      fetchedAt: null,
      dropped: 0,
    })
    for (const secret of ['database_password', 'upstream-secret']) {
      expect(JSON.stringify(body)).not.toContain(secret)
    }
  })

  it('上游传输异常不泄露 socket 与内部地址细节', async () => {
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED 10.1.2.3:3018 /internal/path'))

    const response = await GET(new Request(conceptsUrl))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toMatchObject({ status: 'error', error: 'TSP 接口请求失败', records: [], fetchedAt: null })
    for (const detail of ['ECONNREFUSED', '10.1.2.3', '/internal/path']) {
      expect(JSON.stringify(body)).not.toContain(detail)
    }
  })

  it('上游超时映射成专属的超时文案', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('upstream 127.0.0.1:3018 aborted'), { name: 'TimeoutError' }))

    const response = await GET(new Request(conceptsUrl))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toMatchObject({ status: 'error', error: 'TSP 接口请求超时', records: [], fetchedAt: null })
  })

  it('错误态不进入读缓存', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 503 }))

    const first = await GET(new Request(conceptsUrl))
    const second = await GET(new Request(conceptsUrl))

    expect(first.status).toBe(502)
    expect(second.status).toBe(502)
    expect(await second.json()).toMatchObject({ status: 'error', error: 'TSP 接口返回 HTTP 503' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('TTL 内复用成功的读结果', async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ symbol: '600519.SH', name: '贵州茅台', concepts: ['白酒'] }]))

    const first = await (await GET(new Request(conceptsUrl))).json()
    const second = await (await GET(new Request(conceptsUrl))).json()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(second.fetchedAt).toBe(first.fetchedAt)
    expect(second).toEqual(first)
  })

  it('拒绝非 A 股交易品种并把沪市代码转成 TSP 后缀', async () => {
    const rejected = await GET(new Request('http://localhost/api/data-management?view=tsp-daily&symbol=00700.HK'))

    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toEqual({ error: 'A 股交易品种代码无效' })
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValue(
      jsonResponse({ rows: [{ date: '2024-08-23', open: 1_700, high: 1_720, low: 1_690, close: 1_710, volume: 4_200 }] }),
    )
    const accepted = await GET(new Request('http://localhost/api/data-management?view=tsp-daily&symbol=600519.SS'))

    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toMatchObject({ status: 'ok', records: [{ date: '2024-08-23', close: 1_710 }] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const requested = new URL(String(fetchMock.mock.calls[0]?.[0]))
    expect(requested.pathname).toBe('/api/kline/daily')
    expect(requested.searchParams.get('symbol')).toBe('600519.SH')
    expect(requested.searchParams.get('days')).toBe('120')
  })

  it('拒绝越界的只读参数且不访问上游', async () => {
    const zeroDays = await GET(new Request('http://localhost/api/data-management?view=tsp-daily&symbol=600519.SS&days=0'))
    expect(zeroDays.status).toBe(400)
    expect(await zeroDays.json()).toEqual({ error: '日线天数范围无效' })

    const badKind = await GET(new Request('http://localhost/api/data-management?view=tsp-rotation&kind=hk'))
    expect(badKind.status).toBe(400)
    expect(await badKind.json()).toEqual({ error: '轮动维度无效' })

    const badDate = await GET(new Request('http://localhost/api/data-management?view=tsp-limit-up&asOf=2024-1-1'))
    expect(badDate.status).toBe(400)
    expect(await badDate.json()).toEqual({ error: '交易日期无效' })

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('自定义选股条件走只读 POST，条件在请求体里转发给上游', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ rows: [] }))
    const readRequest = (body: unknown) =>
      new Request('http://localhost/api/data-management?view=tsp-screener-custom', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    const response = await POST(readRequest({ conditions: ['close > ma20', 'vol_ratio_5d > 2'], limit: 50 }))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'empty', records: [] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [input, init] = fetchMock.mock.calls[0]!
    expect(new URL(String(input)).pathname).toBe('/api/screener/run')
    expect(init).toMatchObject({ method: 'POST' })
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
      conditions: ['close > ma20', 'vol_ratio_5d > 2'],
      limit: 50,
    })

    const missing = await POST(readRequest({ conditions: [] }))
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({ error: '自定义选股条件无效' })

    const crossSite = await POST(
      new Request('http://localhost/api/data-management?view=tsp-screener-custom', {
        method: 'POST',
        headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ conditions: ['close > ma20'] }),
      }),
    )
    expect(crossSite.status).toBe(403)

    const unknownPostView = await POST(
      new Request('http://localhost/api/data-management?view=tsp-unknown', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    expect(unknownPostView.status).toBe(400)
    expect(await unknownPostView.json()).toEqual({ error: '不支持的数据视图' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('未知视图仍然被拒绝', async () => {
    const response = await GET(new Request('http://localhost/api/data-management?view=tsp-unknown'))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: '不支持的数据视图' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('只读视图不消耗变更限流预算', async () => {
    vi.useFakeTimers({ now: Date.now() + 900_000 })
    fetchMock.mockImplementation(async () => jsonResponse({ rows: [] }))

    const reads: Response[] = []
    for (let index = 0; index < 20; index += 1) {
      reads.push(
        await GET(new Request(`http://localhost/api/data-management?view=tsp-daily&symbol=600519.SS&days=${index + 10}`)),
      )
      reads.push(
        await POST(
          new Request('http://localhost/api/data-management?view=tsp-screener-custom', {
            method: 'POST',
            headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
            body: JSON.stringify({ conditions: [`close > ma${index + 5}`] }),
          }),
        ),
      )
    }
    const mutation = await POST(
      new Request('http://localhost/api/data-management', {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sync' }),
      }),
    )

    expect(reads).toHaveLength(40)
    expect(reads.map((response) => response.status)).toEqual(Array.from({ length: 40 }, () => 200))
    expect(mutation.status).toBe(200)
  })

  describe('市场级只读视图', () => {
    const marketReadViews: Array<{ view: string; path: string; empty: unknown; extra?: string }> = [
      { view: 'tsp-abnormal-intraday', path: '/api/abnormal/intraday', empty: { cache_date: null, counts: {}, rows: [] } },
      { view: 'tsp-abnormal-overview', path: '/api/abnormal/overview', empty: { cache_date: '2026-09-07', rows: [] } },
      { view: 'tsp-regime-latest', path: '/api/regime/latest', empty: { row: null } },
      { view: 'tsp-regime-history', path: '/api/regime/history', empty: { rows: [], total: 0 } },
      { view: 'tsp-regime-states', path: '/api/regime/states', empty: { distribution: [], days: 0 } },
      { view: 'tsp-regime-phases', path: '/api/regime/phases', empty: { segments: [], total: 0 } },
      { view: 'tsp-regime-mainline', path: '/api/regime/mainline', empty: { rows: [], leaders: [] } },
      { view: 'tsp-dragon-tiger', path: '/api/market-recap/dragon-tiger', empty: { state: 'no_data' } },
      {
        view: 'tsp-auction-benchmark',
        path: '/api/market-recap/auction-benchmark',
        empty: { state: 'source_unavailable' },
      },
      { view: 'tsp-market-overview', path: '/api/overview/market', empty: { as_of: '2026-09-07', indices: [] } },
      { view: 'tsp-intraday-indices', path: '/api/intraday/indices', empty: { rows: [], count: 0 } },
      {
        view: 'tsp-index-daily',
        path: '/api/index/daily',
        empty: { rows: [], source: 'none' },
        extra: '&symbol=000001.SS',
      },
      {
        view: 'tsp-index-minute',
        path: '/api/index/minute',
        empty: { rows: [], source: 'none' },
        extra: '&symbol=000001.SS',
      },
    ]

    for (const { view, path, empty, extra } of marketReadViews) {
      it(`${view} 视图落到 ${path} 并返回四态信封`, async () => {
        fetchMock.mockResolvedValue(jsonResponse(empty))

        const response = await GET(new Request(`http://localhost/api/data-management?view=${view}${extra ?? ''}`))
        const body = await response.json()

        expect(response.status).toBe(200)
        expect(body).toMatchObject({ status: 'empty', records: [], dropped: 0 })
        expect(body.error).toBeUndefined()
        expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe(path)
      })
    }

    it('市场级读的错误态脱敏，不外泄上游响应体与地址', async () => {
      fetchMock.mockResolvedValue(new Response('upstream 10.1.2.3:3018 database_password=leak', { status: 500 }))

      const response = await GET(new Request('http://localhost/api/data-management?view=tsp-dragon-tiger'))
      const body = await response.json()

      expect(response.status).toBe(502)
      expect(body).toMatchObject({ status: 'error', error: 'TSP 接口返回 HTTP 500', records: [], fetchedAt: null })
      for (const secret of ['database_password', 'leak', '10.1.2.3', 'market-recap']) {
        expect(JSON.stringify(body)).not.toContain(secret)
      }
    })

    it('市场级读的错误态不进入缓存', async () => {
      fetchMock.mockResolvedValue(new Response('boom', { status: 503 }))

      const first = await GET(new Request('http://localhost/api/data-management?view=tsp-regime-latest'))
      const second = await GET(new Request('http://localhost/api/data-management?view=tsp-regime-latest'))

      expect([first.status, second.status]).toEqual([502, 502])
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('越界的市场级读参数在服务端边界被拒且不访问上游', async () => {
      const badCloseness = await GET(
        new Request('http://localhost/api/data-management?view=tsp-abnormal-overview&minCloseness=2'),
      )
      expect(badCloseness.status).toBe(400)
      expect(await badCloseness.json()).toEqual({ error: '异动接近度范围无效' })

      const badKind = await GET(new Request('http://localhost/api/data-management?view=tsp-regime-mainline&kind=hk'))
      expect(badKind.status).toBe(400)
      expect(await badKind.json()).toEqual({ error: '主线维度无效' })

      const badSymbol = await GET(
        new Request('http://localhost/api/data-management?view=tsp-index-daily&symbol=00700.HK'),
      )
      expect(badSymbol.status).toBe(400)
      expect(await badSymbol.json()).toEqual({ error: 'A 股交易品种代码无效' })

      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('市场级只读视图不消耗变更限流预算', async () => {
      vi.useFakeTimers({ now: Date.now() + 1_800_000 })
      fetchMock.mockImplementation(async () => jsonResponse({ rows: [], total: 0 }))

      const reads: Response[] = []
      for (let index = 0; index < 40; index += 1) {
        reads.push(
          await GET(new Request(`http://localhost/api/data-management?view=tsp-regime-history&limit=${index + 1}`)),
        )
      }
      const mutation = await POST(
        new Request('http://localhost/api/data-management', {
          method: 'POST',
          headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'sync' }),
        }),
      )

      expect(reads.map((response) => response.status)).toEqual(Array.from({ length: 40 }, () => 200))
      expect(mutation.status).toBe(200)
    })
  })

  describe('个股维度只读与分析流视图', () => {
    const stockReadViews: Array<{ view: string; path: string; empty: unknown; extra?: string }> = [
      {
        view: 'tsp-stock-levels',
        path: '/api/stock-analysis/levels',
        empty: { levels: {}, close: null, summary: '无数据', dates: [], series: {} },
        extra: '&symbol=600519.SS',
      },
      {
        view: 'tsp-financial-status',
        path: '/api/financials/status',
        empty: { available: true, tables: {}, last_sync: {}, syncing: false },
      },
      {
        view: 'tsp-dimension-members',
        path: '/api/ext-data/ext_gn_ths/dimension-members',
        empty: { id: 'ext_gn_ths', date: '2026-09-05', total: 0, limit: 1_000, rows: [] },
        extra: '&field=concept&value=liquor',
      },
      {
        view: 'tsp-dimension-intraday',
        path: '/api/ext-data/ext_gn_ths/dimension-intraday',
        empty: { status: 'no_data', reason: 'minute_missing', date: null, points: [] },
        extra: '&field=concept&value=liquor',
      },
      {
        view: 'tsp-instrument-search',
        path: '/api/kline/instruments/search',
        empty: { results: [] },
        extra: '&keyword=payh',
      },
    ]

    for (const { view, path, empty, extra } of stockReadViews) {
      it(`${view} 视图落到 ${path} 并返回四态信封`, async () => {
        fetchMock.mockResolvedValue(jsonResponse(empty))

        const response = await GET(new Request(`http://localhost/api/data-management?view=${view}${extra ?? ''}`))
        const body = await response.json()

        expect(response.status).toBe(200)
        expect(body).toMatchObject({ status: 'empty', records: [], dropped: 0 })
        expect(body.error).toBeUndefined()
        expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe(path)
      })
    }

    it('批量查名称走只读 POST，代理收 {symbols} 而上游收裸数组', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ names: { '600519.SH': '贵州茅台' } }))

      const response = await POST(
        new Request('http://localhost/api/data-management?view=tsp-instrument-names', {
          method: 'POST',
          headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbols: ['600519.SS'] }),
        }),
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ status: 'ok', records: [{ symbol: '600519.SS', name: '贵州茅台' }] })
      expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe('/api/kline/instruments/names')
      expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual(['600519.SH'])
    })

    it('三条分析流视图各自以 NDJSON 逐行转发，并禁用反代缓冲', async () => {
      const streamViews: Array<{ view: string; path: string; body: unknown }> = [
        { view: 'tsp-recap-analysis', path: '/api/market-recap/analyze', body: { asOf: '2026-09-07' } },
        { view: 'tsp-stock-analysis', path: '/api/stock-analysis/analyze', body: { symbol: '600519.SS' } },
        { view: 'tsp-financial-analysis', path: '/api/financials/analyze', body: { symbol: '600519.SS' } },
      ]

      for (const { view, path, body } of streamViews) {
        fetchMock.mockReset()
        fetchMock.mockResolvedValue(
          new Response('{"type":"delta","content":"结论"}\n{"type":"done"}\n', {
            status: 200,
            headers: { 'Content-Type': 'application/x-ndjson' },
          }),
        )

        const response = await POST(
          new Request(`http://localhost/api/data-management?view=${view}`, {
            method: 'POST',
            headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
        )
        const text = await response.text()

        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8')
        expect(response.headers.get('x-accel-buffering')).toBe('no')
        expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe(path)
        expect(text).toContain('"type":"provenance"')
        expect(text.trimEnd().split('\n')).toHaveLength(3)
      }
    })

    it('分析流视图同样挡跨站请求', async () => {
      const response = await POST(
        new Request('http://localhost/api/data-management?view=tsp-stock-analysis', {
          method: 'POST',
          headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: '600519.SS' }),
        }),
      )

      expect(response.status).toBe(403)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('越界的个股维度参数在服务端边界被拒且不访问上游', async () => {
      const badSymbol = await GET(new Request('http://localhost/api/data-management?view=tsp-stock-levels&symbol=00700.HK'))
      expect(badSymbol.status).toBe(400)
      expect(await badSymbol.json()).toEqual({ error: 'A 股交易品种代码无效' })

      const missingField = await GET(
        new Request('http://localhost/api/data-management?view=tsp-dimension-members&value=liquor'),
      )
      expect(missingField.status).toBe(400)
      expect(await missingField.json()).toEqual({ error: '扩展字段名无效' })

      const emptyKeyword = await GET(new Request('http://localhost/api/data-management?view=tsp-instrument-search'))
      expect(emptyKeyword.status).toBe(400)
      expect(await emptyKeyword.json()).toEqual({ error: '检索关键词无效' })

      expect(fetchMock).not.toHaveBeenCalled()
    })
  })
})
