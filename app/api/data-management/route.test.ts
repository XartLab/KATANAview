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

// ── R2-A3 写侧：每个写方法覆盖成功 / 上游拒绝 / 限流命中三种结果 ──
// 破坏性冷却与限流窗口都是模块级状态，因此每个用例先把假时钟推到一个全新的时刻，
// 让上一个用例留下的时间戳全部过期，用例之间互不干扰。
// 起点要越过前面用例用过的假时钟（最远 +900s），否则那些用例留下的时间戳「还在未来」，
// 不会被窗口清理，本组用例一上来就被判成限流。
let clockOffset = 3_600_000

function advanceClock(): void {
  clockOffset += 600_000
  vi.useFakeTimers({ now: Date.now() + clockOffset })
}

function writeRequest(action: unknown): Request {
  return new Request('http://localhost/api/data-management', {
    method: 'POST',
    headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
  })
}

type WriteCase = {
  label: string
  action: Record<string, unknown>
  method: string
  path: string
  /** 期望转发给上游的 JSON 请求体；不写表示上游端点不收请求体。 */
  body?: unknown
}

const monitorRule = {
  id: 'ladder_600000',
  name: '封单监控',
  type: 'ladder',
  symbols: ['600000.SS'],
  metric: 'sealed_vol',
  threshold: 5_000,
  direction: 'up',
  cooldown_seconds: 600,
  enabled: true,
}
const strategyCode = 'META = {"id": "custom_x", "name": "自定义"}\n'

const writeCases: WriteCase[] = [
  {
    label: '清空告警历史',
    action: { type: 'clearAlerts', confirmation: 'CLEAR LOCAL MARKET DATA' },
    method: 'DELETE',
    path: '/api/alerts',
  },
  { label: '删除单条告警', action: { type: 'deleteAlert', ts: 1_787_598_585_775 }, method: 'DELETE', path: '/api/alerts/1787598585775' },
  {
    label: '保存监控规则',
    action: { type: 'saveMonitorRule', rule: monitorRule },
    method: 'POST',
    path: '/api/monitor-rules',
    // 代码在边界上转成 TSP 后缀（.SS → .SH），其余字段按上游 RuleModel 原样转发。
    body: { ...monitorRule, symbols: ['600000.SH'] },
  },
  {
    label: '删除监控规则',
    action: { type: 'deleteMonitorRule', id: 'ladder_600000' },
    method: 'DELETE',
    path: '/api/monitor-rules/ladder_600000',
  },
  { label: '封单规则模拟', action: { type: 'testLadderRules' }, method: 'POST', path: '/api/monitor-rules/test-ladder' },
  {
    label: '封单真实触发',
    action: { type: 'triggerLadderAlerts', confirmation: 'TRIGGER LADDER ALERTS' },
    method: 'POST',
    path: '/api/monitor-rules/trigger-ladder',
  },
  {
    label: '保存复盘报告',
    action: {
      type: 'saveRecapReport',
      report: { as_of: '2026-08-24', content: '# 复盘', summary: '情绪冰点', emotion_score: 17, emotion_label: '冰点' },
    },
    method: 'POST',
    path: '/api/market-recap/reports',
    body: { content: '# 复盘', focus: '', summary: '情绪冰点', as_of: '2026-08-24', emotion_score: 17, emotion_label: '冰点' },
  },
  {
    label: '删除复盘报告',
    action: { type: 'deleteRecapReport', id: 'mkr_1787598585775' },
    method: 'DELETE',
    path: '/api/market-recap/reports/mkr_1787598585775',
  },
  {
    label: '保存个股报告',
    action: {
      type: 'saveStockReport',
      report: { symbol: '600519.SS', name: '贵州茅台', content: '# 个股', close: 1_309.79, levels: { sr: [{ value: 1_302.17 }] } },
    },
    method: 'POST',
    path: '/api/stock-analysis/reports',
    body: {
      content: '# 个股',
      focus: '',
      summary: '',
      symbol: '600519.SH',
      name: '贵州茅台',
      close: 1_309.79,
      levels: { sr: [{ value: 1_302.17 }] },
    },
  },
  { label: '删除个股报告', action: { type: 'deleteStockReport', id: 'sar_1' }, method: 'DELETE', path: '/api/stock-analysis/reports/sar_1' },
  {
    label: '保存财务报告',
    action: { type: 'saveFinancialReport', report: { symbol: '600519.SS', content: '# 财务', periods: 8 } },
    method: 'POST',
    path: '/api/financials/reports',
    body: { content: '# 财务', focus: '', summary: '', symbol: '600519.SH', name: '', periods: 8 },
  },
  { label: '删除财务报告', action: { type: 'deleteFinancialReport', id: 'afr_1' }, method: 'DELETE', path: '/api/financials/reports/afr_1' },
  {
    label: '加入自选',
    action: { type: 'addWatchlistSymbol', symbol: '300405.SZ', note: '打板池' },
    method: 'POST',
    path: '/api/watchlist',
    body: { symbol: '300405.SZ', note: '打板池', group_id: null },
  },
  {
    label: '批量加入自选',
    action: { type: 'addWatchlistSymbols', symbols: ['300405.SZ', '600519.SS'], groupId: 'g1' },
    method: 'POST',
    path: '/api/watchlist/batch',
    body: { symbols: ['300405.SZ', '600519.SH'], note: '', group_id: 'g1' },
  },
  { label: '移出自选', action: { type: 'removeWatchlistSymbol', symbol: '300405.SZ' }, method: 'DELETE', path: '/api/watchlist/300405.SZ' },
  {
    label: '自选置顶',
    action: { type: 'moveWatchlistSymbolToTop', symbol: '300405.SZ' },
    method: 'POST',
    path: '/api/watchlist/300405.SZ/top',
  },
  {
    label: '设定自选分组',
    action: { type: 'setWatchlistSymbolGroup', symbol: '300405.SZ', groupId: null },
    method: 'PUT',
    path: '/api/watchlist/300405.SZ/group',
    body: { group_id: null },
  },
  {
    label: '新建自选分组',
    action: { type: 'createWatchlistGroup', name: '打板池', color: 'blue' },
    method: 'POST',
    path: '/api/watchlist/groups',
    body: { name: '打板池', color: 'blue' },
  },
  {
    label: '重命名自选分组',
    action: { type: 'renameWatchlistGroup', id: 'g1', name: '新名字' },
    method: 'PUT',
    path: '/api/watchlist/groups/g1',
    body: { name: '新名字', color: null },
  },
  {
    label: '重排自选分组',
    action: { type: 'reorderWatchlistGroups', orderedIds: ['g2', 'g1'] },
    method: 'PUT',
    path: '/api/watchlist/groups/reorder',
    body: { ordered_ids: ['g2', 'g1'] },
  },
  { label: '删除自选分组', action: { type: 'deleteWatchlistGroup', id: 'g1' }, method: 'DELETE', path: '/api/watchlist/groups/g1' },
  { label: '清空自选分组', action: { type: 'clearWatchlistGroup', id: 'g1' }, method: 'POST', path: '/api/watchlist/groups/g1/clear' },
  {
    label: '加入分组成员',
    action: { type: 'addWatchlistGroupMember', id: 'g1', symbol: '300405.SZ' },
    method: 'POST',
    path: '/api/watchlist/groups/g1/members/300405.SZ',
  },
  {
    label: '移出分组成员',
    action: { type: 'removeWatchlistGroupMember', id: 'g1', symbol: '300405.SZ' },
    method: 'DELETE',
    path: '/api/watchlist/groups/g1/members/300405.SZ',
  },
  {
    label: '保存自定义信号',
    action: {
      type: 'saveCustomSignal',
      signal: { id: 'csg_ma', name: '均线金叉', kind: 'entry', conditions: [{ left: 'ma5', op: '>', right: 'field:ma20' }] },
    },
    method: 'POST',
    path: '/api/custom-signals',
    body: {
      id: 'csg_ma',
      name: '均线金叉',
      kind: 'entry',
      enabled: true,
      conditions: [{ left: 'ma5', op: '>', right: 'field:ma20', leftDays: 0, rightDays: 0 }],
    },
  },
  { label: '删除自定义信号', action: { type: 'deleteCustomSignal', id: 'csg_ma' }, method: 'DELETE', path: '/api/custom-signals/csg_ma' },
  {
    label: 'AI 生成信号条件',
    action: { type: 'generateCustomSignal', description: '放量突破 20 日均线' },
    method: 'POST',
    path: '/api/custom-signals/ai/generate',
    body: { description: '放量突破 20 日均线' },
  },
  {
    label: '保存策略配置',
    action: { type: 'saveStrategyConfig', strategyId: 'boll_breakout', overrides: { basic_filter: { price_min: 5 } } },
    method: 'POST',
    path: '/api/strategies/config',
    body: { strategy_id: 'boll_breakout', overrides: { basic_filter: { price_min: 5 } } },
  },
  {
    label: '合并策略配置',
    action: { type: 'saveStrategyConfig', strategyId: 'boll_breakout', overrides: { display_limit: 10 }, merge: true },
    method: 'PATCH',
    path: '/api/strategies/config',
    body: { strategy_id: 'boll_breakout', overrides: { display_limit: 10 } },
  },
  {
    label: '重置策略配置',
    action: { type: 'resetStrategyConfig', strategyId: 'boll_breakout' },
    method: 'DELETE',
    path: '/api/strategies/config/boll_breakout',
  },
  {
    label: '校验策略代码',
    action: { type: 'validateStrategyCode', code: strategyCode },
    method: 'POST',
    path: '/api/strategies/code/validate',
    body: { code: strategyCode, strategy_id: '', name: '', description: '' },
  },
  {
    label: '保存策略代码',
    action: { type: 'saveStrategyCode', code: strategyCode, strategyId: 'custom_x', targetSource: 'custom' },
    method: 'POST',
    path: '/api/strategies/code/save',
    body: { code: strategyCode, strategy_id: 'custom_x', target_source: 'custom', mode: 'create', name: '', description: '' },
  },
  {
    label: '保存叠加策略',
    action: {
      type: 'saveCompositeStrategy',
      strategyId: 'composite_x',
      children: [{ strategyId: 'boll_breakout', weight: 2 }],
      mergeMode: 'union',
      minConfirm: 1,
    },
    method: 'POST',
    path: '/api/strategies/composite/save',
    body: {
      strategy_id: 'composite_x',
      name: '',
      description: '',
      children: [{ strategy_id: 'boll_breakout', weight: 2 }],
      merge_mode: 'union',
      min_confirm: 1,
      mode: 'create',
    },
  },
  {
    label: '删除策略',
    action: { type: 'deleteStrategy', id: 'custom_x', confirmation: 'custom_x' },
    method: 'DELETE',
    path: '/api/strategies/custom_x',
  },
  { label: '重载策略', action: { type: 'reloadStrategies' }, method: 'POST', path: '/api/strategies/reload' },
]

describe('TSP 写契约 · 代理边界', () => {
  beforeEach(() => {
    delete testEnv.KATANA_DATA_API_URL
    fetchMock = vi.fn<FetchMock>()
    vi.stubGlobal('fetch', fetchMock)
    resetTspReadCache()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe.each(writeCases)('$label', (writeCase) => {
    it('转发到核实过的上游端点并回结果信封', async () => {
      advanceClock()
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }))

      const response = await POST(writeRequest(writeCase.action))

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true })
      const [input, init] = fetchMock.mock.calls[0]!
      const url = new URL(String(input))
      expect(url.origin).toBe('http://127.0.0.1:3018')
      expect(url.pathname).toBe(writeCase.path)
      expect((init as RequestInit).method).toBe(writeCase.method)
      const sent = (init as RequestInit).body
      if (writeCase.body === undefined) expect(sent).toBeUndefined()
      else expect(JSON.parse(String(sent))).toEqual(writeCase.body)
    })

    it('上游拒绝时回 502 并带上游的诊断说明', async () => {
      advanceClock()
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail: '上游校验不过' }), { status: 400 }))

      const response = await POST(writeRequest(writeCase.action))

      expect(response.status).toBe(502)
      expect(await response.json()).toEqual({ error: '数据服务请求失败：上游校验不过' })
    })

    it('限流命中时回 429 且不访问上游', async () => {
      advanceClock()
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }))
      // 非破坏性操作把 30 次/分钟的窗口填满，破坏性操作同样受这条闸门约束。
      for (let filled = 0; filled < 30; filled += 1) {
        expect((await POST(writeRequest({ type: 'reloadStrategies' }))).status).toBe(200)
      }
      fetchMock.mockClear()

      const response = await POST(writeRequest(writeCase.action))

      expect(response.status).toBe(429)
      expect(response.headers.get('Retry-After')).toBe('60')
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })
})


describe('写侧的专项闸门', () => {
  beforeEach(() => {
    delete testEnv.KATANA_DATA_API_URL
    fetchMock = vi.fn<FetchMock>()
    vi.stubGlobal('fetch', fetchMock)
    resetTspReadCache()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('封单真实触发进破坏性冷却，模拟触发不进', async () => {
    advanceClock()
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, triggered: 1, events: [] }))
    const trigger = () => POST(writeRequest({ type: 'triggerLadderAlerts', confirmation: 'TRIGGER LADDER ALERTS' }))

    const first = await trigger()
    const secondWithinCooldown = await trigger()
    // 模拟触发不落盘、不推送，因此不占冷却，冷却期内照样能跑。
    const simulated = await POST(writeRequest({ type: 'testLadderRules' }))
    const simulatedAgain = await POST(writeRequest({ type: 'testLadderRules' }))
    await vi.advanceTimersByTimeAsync(60_001)
    const afterCooldown = await trigger()

    expect(first.status).toBe(200)
    expect(secondWithinCooldown.status).toBe(429)
    expect(simulated.status).toBe(200)
    expect(simulatedAgain.status).toBe(200)
    expect(afterCooldown.status).toBe(200)
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      '/api/monitor-rules/trigger-ladder',
      '/api/monitor-rules/test-ladder',
      '/api/monitor-rules/test-ladder',
      '/api/monitor-rules/trigger-ladder',
    ])
  })

  it('封单模拟的命中与未命中原因都回传，真实触发的推送计数同样回传', async () => {
    advanceClock()
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ok: true,
        as_of: '2026-09-05',
        sealed_count: 12,
        triggered: [{ rule_id: 'ladder_600000', symbol: '600000.SH', message: '炸板预警 · 封单不足', severity: 'warn' }],
        not_triggered: [{ rule_id: 'ladder_2', reason: '封单 9,000 > 阈值 5,000', current_value: 9_000 }],
      }),
    )

    const simulated = await POST(writeRequest({ type: 'testLadderRules' }))

    expect(await simulated.json()).toEqual({
      ok: true,
      as_of: '2026-09-05',
      sealed_count: 12,
      triggered: [{ rule_id: 'ladder_600000', symbol: '600000.SH', message: '炸板预警 · 封单不足', severity: 'warn' }],
      not_triggered: [{ rule_id: 'ladder_2', reason: '封单 9,000 > 阈值 5,000', current_value: 9_000 }],
    })
  })

  it('策略代码校验失败时判定与原因都可见，且只访问校验端点', async () => {
    advanceClock()
    // 上游校验端点恒回 200：判定在 valid / error 里，不是 HTTP 状态。
    fetchMock.mockResolvedValue(
      jsonResponse({ valid: false, error: '禁止导入模块 subprocess', code: 'import subprocess\n', meta: {} }),
    )

    const response = await POST(writeRequest({ type: 'validateStrategyCode', code: 'import subprocess\n' }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ valid: false, error: '禁止导入模块 subprocess' })
    // 校验不落盘：只碰 /code/validate，绝不顺手调 /code/save。
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      '/api/strategies/code/validate',
    ])
  })

  it('策略保存回执不带上游文件路径', async () => {
    advanceClock()
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, path: 'D:/tickflow/data/strategies/custom/custom_x.py', id: 'custom_x' }))

    const response = await POST(
      writeRequest({ type: 'saveStrategyCode', code: 'META = {}\n', strategyId: 'custom_x', targetSource: 'custom' }),
    )

    const body = await response.json()
    expect(body).toEqual({ ok: true, id: 'custom_x' })
    expect(JSON.stringify(body)).not.toContain('tickflow')
  })

  it('拒绝未登记的规则字段与非 A 股代码，且不访问上游', async () => {
    advanceClock()
    const unknownField = await POST(
      writeRequest({ type: 'saveMonitorRule', rule: { id: 'r1', name: '规则', type: 'price', 危险字段: 1 } }),
    )
    const foreignSymbol = await POST(writeRequest({ type: 'addWatchlistSymbol', symbol: '00700.HK' }))
    const badConfirmation = await POST(writeRequest({ type: 'triggerLadderAlerts', confirmation: 'yes' }))

    expect(unknownField.status).toBe(400)
    expect(await unknownField.json()).toEqual({ error: '监控规则字段 危险字段 不受支持' })
    expect(foreignSymbol.status).toBe(400)
    expect(await foreignSymbol.json()).toEqual({ error: 'A 股交易品种代码无效' })
    expect(badConfirmation.status).toBe(400)
    expect(await badConfirmation.json()).toEqual({ error: '触发确认短语不匹配' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // P0：写侧同样遵守敏感信息不外泄。上游回执里出现的 database_password / 内网 IP / 上游文件路径
  // 不得出现在 agent 响应里。这条与 GET 的「上游非 2xx 不泄露响应体」同级 —— 是安全边界。
  // 表驱动覆盖 R2-E / R2-F 的关键写：封单真实触发、监控规则 CRUD、自选分组、三个报告库。
  it.each<[string, Record<string, unknown>]>([
    [
      '封单真实触发回执不外泄上游细节',
      { type: 'triggerLadderAlerts', confirmation: 'TRIGGER LADDER ALERTS' },
    ],
    [
      '监控规则保存回执不外泄上游路径与内网',
      {
        type: 'saveMonitorRule',
        rule: {
          id: 'r_ladder_600000',
          name: '封单监控',
          type: 'ladder',
          symbols: ['600000.SS'],
          metric: 'sealed_vol',
          threshold: 5_000,
          direction: 'up',
          cooldown_seconds: 600,
          enabled: true,
        },
      },
    ],
    [
      '监控规则删除回执不外泄上游路径',
      { type: 'deleteMonitorRule', id: 'r_ladder_600000' },
    ],
    [
      '新建自选分组回执不外泄上游细节',
      { type: 'createWatchlistGroup', name: '打板池', color: 'blue' },
    ],
    [
      '重命名自选分组回执不外泄上游细节',
      { type: 'renameWatchlistGroup', id: 'g_p1', name: '新名字' },
    ],
    [
      '复盘报告保存回执不外泄上游路径',
      {
        type: 'saveRecapReport',
        report: { as_of: '2026-09-05', content: '# 复盘', summary: '情绪冰点' },
      },
    ],
    [
      '个股报告保存回执不外泄上游路径',
      {
        type: 'saveStockReport',
        report: { symbol: '600519.SS', name: '贵州茅台', content: '# 个股', close: 1_309.79 },
      },
    ],
    [
      '财务报告保存回执不外泄上游路径',
      {
        type: 'saveFinancialReport',
        report: { symbol: '600519.SS', content: '# 财务', periods: 8 },
      },
    ],
  ])('%s', async (_label, action) => {
    advanceClock()
    // 上游回执里掺最常见的几类泄漏物：数据库口令、内网 IP、上游文件绝对路径、上游 token。
    fetchMock.mockResolvedValue(
      jsonResponse({
        ok: true,
        id: 'leak-check',
        path: 'D:/tickflow/data/monitor/leak.json',
        database_password: 'database_password=upstream-secret',
        upstream_url: 'http://10.1.2.3:3018/internal/path',
        apiKey: 'apiKey=endpoint-secret',
      }),
    )

    const response = await POST(writeRequest(action))
    const body = await response.json()

    expect(response.status).toBe(200)
    const serialized = JSON.stringify(body)
    for (const detail of [
      'tickflow',
      'database_password',
      'upstream-secret',
      '10.1.2.3',
      '/internal/path',
      'apiKey',
      'endpoint-secret',
    ]) {
      expect(serialized, `${_label} 漏出了 ${detail}`).not.toContain(detail)
    }
  })
})

describe('自选截图导入', () => {
  const imageRequest = (bytes: number, contentType = 'image/png') =>
    new Request('http://localhost/api/data-management?view=tsp-watchlist-ocr', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': contentType },
      body: new Uint8Array(bytes),
    })

  beforeEach(() => {
    delete testEnv.KATANA_DATA_API_URL
    fetchMock = vi.fn<FetchMock>()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('把图片字节组装成上游要的 multipart 并回识别候选', async () => {
    advanceClock()
    fetchMock.mockResolvedValue(
      jsonResponse({
        provider: 'tesseract',
        codes: ['300405', '999999'],
        candidates: [
          { code: '300405', symbol: '300405.SZ', name: '科隆股份', matched: true, already_in_watchlist: true },
          { code: '999999', symbol: null, name: null, matched: false, already_in_watchlist: false },
        ],
        matched_count: 1,
        unmatched_count: 1,
      }),
    )

    const response = await POST(imageRequest(2_048))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      provider: 'tesseract',
      codes: ['300405', '999999'],
      candidates: [
        { code: '300405', symbol: '300405.SZ', name: '科隆股份', matched: true, alreadyInWatchlist: true },
        { code: '999999', symbol: null, name: null, matched: false, alreadyInWatchlist: false },
      ],
      matchedCount: 1,
      unmatchedCount: 1,
    })
    const [input, init] = fetchMock.mock.calls[0]!
    expect(new URL(String(input)).pathname).toBe('/api/watchlist/import-image')
    expect((init as RequestInit).method).toBe('POST')
    expect((init as RequestInit).body).toBeInstanceOf(FormData)
    expect(((init as RequestInit).body as FormData).get('file')).toBeInstanceOf(Blob)
  })

  it('超过 4 MiB 上限的图片被拒且不访问上游', async () => {
    advanceClock()
    const response = await POST(imageRequest(4 * 1024 * 1024 + 1))

    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({ error: '图片超出 4 MiB 上限' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('非图片请求体被拒且不访问上游', async () => {
    advanceClock()
    const response = await POST(imageRequest(64, 'application/json'))

    expect(response.status).toBe(415)
    expect(await response.json()).toEqual({ error: '请求体必须是图片' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('上游识别异常不把内部细节回传浏览器', async () => {
    advanceClock()
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ detail: '识别失败: /srv/tickflow/data/user_data/tesseract.log 打不开' }), { status: 500 }),
    )

    const response = await POST(imageRequest(1_024))
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toEqual({ error: '截图识别失败' })
    expect(JSON.stringify(body)).not.toContain('tickflow')
  })

  it('OCR 引擎不可用时给出可诊断的专属文案', async () => {
    advanceClock()
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail: 'OCR 引擎不可用' }), { status: 503 }))

    const response = await POST(imageRequest(1_024))

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: '上游 OCR 引擎不可用' })
  })

  it('截图导入同样进变更限流', async () => {
    advanceClock()
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }))
    for (let filled = 0; filled < 30; filled += 1) {
      expect((await POST(writeRequest({ type: 'reloadStrategies' }))).status).toBe(200)
    }
    fetchMock.mockClear()

    const response = await POST(imageRequest(1_024))

    expect(response.status).toBe(429)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})