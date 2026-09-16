import { describe, expect, it, vi } from 'vitest'
import { DataManagementHttpClient, DataManagementHttpError } from './data-management-client'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('DataManagementHttpClient', () => {
  it('exposes one typed read/action surface over the fixed route adapter', async () => {
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async (input, init) => {
      const url = new URL(String(input), 'http://localhost')
      if (init?.method === 'POST') return jsonResponse({ ok: true, job_id: 'job_1' })
      if (url.searchParams.get('view') === 'endpoints') {
        return jsonResponse({ healthPath: '/health', testRounds: 4, endpoints: [{ url: 'https://sg.example' }] })
      }
      if (url.searchParams.get('view') === 'job') return jsonResponse({ id: url.searchParams.get('id'), status: 'running' })
      if (url.searchParams.get('view') === 'schema') return jsonResponse([{ name: 'close', type: 'float', desc: '收盘价' }])
      if (url.searchParams.get('view') === 'capability-matrix') {
        return jsonResponse({ tickflow_tier: 'plugin', capabilities: [] })
      }
      return jsonResponse({ warnings: [], fetchedAt: '2026-08-24T00:00:00.000Z' })
    })
    const client = new DataManagementHttpClient({ fetcher })

    await expect(client.getOverview()).resolves.toMatchObject({ warnings: [] })
    await expect(client.getCapabilityMatrix()).resolves.toEqual({ tickflow_tier: 'plugin', capabilities: [] })
    await expect(client.listEndpoints()).resolves.toMatchObject({ testRounds: 4 })
    await expect(client.getPipelineJob('job 1')).resolves.toEqual({ id: 'job 1', status: 'running' })
    await expect(client.getSchema('enriched')).resolves.toEqual([{ name: 'close', type: 'float', desc: '收盘价' }])
    await expect(client.execute({ type: 'sync' })).resolves.toEqual({ ok: true, job_id: 'job_1' })
    await expect(client.execute({ type: 'cancelPipelineJob', id: 'job 1' })).resolves.toEqual({ ok: true, job_id: 'job_1' })

    expect(fetcher.mock.calls.map(([input]: [URL | RequestInfo, RequestInit?]) => String(input))).toEqual([
      '/api/data-management',
      '/api/data-management?view=capability-matrix',
      '/api/data-management?view=endpoints',
      '/api/data-management?view=job&id=job%201',
      '/api/data-management?view=schema&table=enriched',
      '/api/data-management',
      '/api/data-management',
    ])
    expect(fetcher.mock.calls[5]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ type: 'sync' }),
    })
    expect(fetcher.mock.calls[6]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ type: 'cancelPipelineJob', id: 'job 1' }),
    })
  })
  it('surfaces the route adapter status and redacted error', async () => {
    const client = new DataManagementHttpClient({
      fetcher: vi.fn().mockResolvedValue(jsonResponse({ error: '端点未登记' }, 400)),
    })

    await expect(client.listEndpoints()).rejects.toEqual(new DataManagementHttpError(400, '端点未登记'))
  })

  it('keeps TSP reads in the four-state envelope instead of throwing on degraded upstreams', async () => {
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      const view = url.searchParams.get('view')
      if (view === 'tsp-concepts') {
        return jsonResponse({
          records: [{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] }],
          fetchedAt: 1_000,
          source: 'TSP ths-concepts · 低频研究数据',
          status: 'ok',
          dropped: 0,
        })
      }
      if (view === 'tsp-daily') {
        return jsonResponse(
          {
            records: [],
            fetchedAt: null,
            source: 'TSP 日线 · A 股研究数据',
            status: 'error',
            dropped: 0,
            error: 'TSP 接口返回 HTTP 500',
          },
          502,
        )
      }
      return jsonResponse({ error: 'A 股交易品种代码无效' }, 400)
    })
    const client = new DataManagementHttpClient({ fetcher })

    await expect(client.getConcepts()).resolves.toMatchObject({ status: 'ok', records: [{ symbol: '600519.SS' }] })
    await expect(client.getDailyBars({ symbol: '600519.SS', days: 30 })).resolves.toMatchObject({
      status: 'error',
      records: [],
      fetchedAt: null,
      error: 'TSP 接口返回 HTTP 500',
    })
    await expect(client.getMinuteBars({ symbol: '00700.HK' })).resolves.toMatchObject({
      status: 'error',
      error: 'A 股交易品种代码无效',
    })

    expect(fetcher.mock.calls.map(([input]: [URL | RequestInfo, RequestInit?]) => String(input))).toEqual([
      '/api/data-management?view=tsp-concepts',
      '/api/data-management?view=tsp-daily&symbol=600519.SS&days=30',
      '/api/data-management?view=tsp-minute&symbol=00700.HK',
    ])
  })

  it('sends long custom screener conditions as a read-only POST body', async () => {
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse({
        records: [],
        fetchedAt: 1_000,
        source: 'TSP 选股 · A 股研究数据',
        status: 'empty',
        dropped: 0,
      }),
    )
    const client = new DataManagementHttpClient({ fetcher })

    await expect(
      client.runScreenerConditions({ conditions: ['close > ma20', 'vol_ratio_5d > 2'], limit: 50 }),
    ).resolves.toMatchObject({ status: 'empty', records: [] })

    const [input, init] = fetcher.mock.calls[0]!
    expect(String(input)).toBe('/api/data-management?view=tsp-screener-custom')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ conditions: ['close > ma20', 'vol_ratio_5d > 2'], limit: 50 })
  })

  it('turns a transport failure into an error envelope rather than a rejected read', async () => {
    const client = new DataManagementHttpClient({
      fetcher: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 10.1.2.3:3018')),
    })

    const result = await client.getMonitorRules()
    expect(result).toMatchObject({ status: 'error', records: [], fetchedAt: null, error: 'TSP 数据请求失败' })
    expect(JSON.stringify(result)).not.toContain('10.1.2.3')
  })

  // 浏览器的 window.fetch 会检查接收者：客户端直接持有裸 `fetch` 并以 `this.fetcher(...)`
  // 调用时会抛 "Illegal invocation"，面板据此错判成上游故障。这里用同样的接收者检查复现。
  it('默认 fetcher 用全局接收者调用平台 fetch，且构造后替换全局 fetch 仍生效', async () => {
    const client = new DataManagementHttpClient()
    vi.stubGlobal(
      'fetch',
      vi.fn(function (this: unknown, _input: URL | RequestInfo, _init?: RequestInit) {
        if (this instanceof DataManagementHttpClient) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
        return Promise.resolve(jsonResponse({ version: '0.2.1' }))
      }),
    )

    await expect(client.getVersion()).resolves.toBe('0.2.1')
    vi.unstubAllGlobals()
  })
})
