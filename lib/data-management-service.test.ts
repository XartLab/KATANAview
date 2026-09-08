import { describe, expect, it, vi } from 'vitest'
import { dataClearConfirmation, parseDataAction, type DataAction } from './data-management'
import { DataManagementService, DataManagementServiceError } from './data-management-service'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('DataManagementService', () => {
  it('uses the observed fixed read paths and returns sanitized typed data', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input))
      if (url.pathname === '/api/data/status') {
        return jsonResponse({ daily: { rows: 12 }, storage: { total_size_mb: 3.5 }, password: 'secret' })
      }
      if (url.pathname === '/api/intraday/status') return jsonResponse({ enabled: true, interval_s: 3, token: 'secret' })
      if (url.pathname === '/api/pipeline/jobs') {
        return jsonResponse({ active_id: null, jobs: [{ id: 'job_1', status: 'succeeded', result: { instruments_rows: 12 }, error: 'secret' }] })
      }
      if (url.pathname === '/api/pipeline/jobs/job_1') {
        return jsonResponse({ id: 'job_1', status: 'succeeded', log: 'secret path', result: { instruments_rows: 12 } })
      }
      if (url.pathname === '/api/data/schema/enriched') {
        return jsonResponse([{ name: 'close', type: 'float', desc: '收盘价', internal: 'secret' }])
      }
      if (url.pathname === '/api/settings/preferences/quote-interval') {
        return jsonResponse({ interval: 3, min_interval: 0.5, max_interval: 60, token: 'secret' })
      }
      throw new Error(`unexpected URL ${url}`)
    })
    const service = new DataManagementService({ fetcher })

    expect(await service.getDataStatus()).toEqual({ daily: { rows: 12 }, storage: { total_size_mb: 3.5 } })
    expect(await service.getIntradayStatus()).toEqual({ enabled: true, interval_s: 3 })
    expect(await service.listPipelineJobs(20)).toEqual({
      active_id: null,
      jobs: [{ id: 'job_1', status: 'succeeded', result: { instruments_rows: 12 } }],
    })
    expect(await service.getPipelineJob('job_1')).toEqual({ id: 'job_1', status: 'succeeded', result: { instruments_rows: 12 } })
    expect(await service.getSchema('enriched')).toEqual([{ name: 'close', type: 'float', desc: '收盘价' }])
    expect(await service.getQuoteInterval()).toEqual({ interval: 3, min_interval: 0.5, max_interval: 60 })
    expect(fetcher.mock.calls.map(([input]: [URL | RequestInfo]) => String(input))).toContain('http://127.0.0.1:3018/api/pipeline/jobs?limit=20')
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain('secret')
  })
  it('读取并清洗多数据集能力路由矩阵', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo) => {
      expect(new URL(String(input)).pathname).toBe('/api/settings/capability-matrix')
      return jsonResponse({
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
            candidates: [
              { name: 'custom', display: 'Custom', kind: 'custom', available: true, status: 'ready', note: null },
              { name: '../secret', display: 'bad', kind: 'custom', available: true, status: 'ready', note: null },
            ],
            pending: [
              { name: 'akshare', display: 'AkShare', kind: 'plugin', available: false, status: 'pending', note: '插件未安装' },
            ],
          },
        ],
        secret: 'removed',
      })
    })

    await expect(new DataManagementService({ fetcher }).getCapabilityMatrix()).resolves.toEqual({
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
          pending: [
            { name: 'akshare', display: 'AkShare', kind: 'plugin', available: false, status: 'pending', note: '插件未安装' },
          ],
        },
      ],
    })
  })


  it('aggregates partial overview failures and returns 503 when every source fails', async () => {
    const partialFetcher = vi.fn(async (input: URL | RequestInfo) => {
      const path = new URL(String(input)).pathname
      if (path === '/api/data/status') return jsonResponse('upstream-secret', 500)
      if (path === '/api/intraday/status') return jsonResponse({ enabled: true })
      if (path === '/api/pipeline/jobs') return jsonResponse({ active_id: null, jobs: [] })
      if (path === '/api/settings/preferences') return jsonResponse({ realtime_quotes_enabled: true, api_key: 'secret' })
      if (path === '/api/capabilities') return jsonResponse({ label: 'TickFlow', capabilities: {} })
      if (path === '/api/regime/coverage') return jsonResponse({ rows: 80 })
      if (path === '/api/ext-data') return jsonResponse({ items: [] })
      if (path === '/api/data/version') return jsonResponse({ version: 'v1' })
      throw new Error(`unexpected path ${path}`)
    })
    const partial = await new DataManagementService({ fetcher: partialFetcher }).getOverview()
    expect(partial.dataStatus).toBeNull()
    expect(partial.warnings).toEqual(['/api/data/status 返回 HTTP 500'])
    expect(JSON.stringify(partial)).not.toContain('secret')

    const unavailable = new DataManagementService({ fetcher: vi.fn().mockRejectedValue(new Error('bearer=secret')) })
    await expect(unavailable.getOverview()).rejects.toMatchObject({
      code: 'unavailable',
      status: 503,
      message: '数据服务不可用',
    })
  })

  it('requires explicit HTTPS and bearer authorization for remote upstreams', async () => {
    expect(
      () => new DataManagementService({ baseUrl: 'https://data.example', allowRemote: true }),
    ).toThrow(DataManagementServiceError)
    expect(
      () => new DataManagementService({ baseUrl: 'http://data.example', allowRemote: true, bearerToken: 'credential' }),
    ).toThrow(DataManagementServiceError)

    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ version: 'v1' }))
    const service = new DataManagementService({
      baseUrl: 'https://data.example',
      allowRemote: true,
      bearerToken: 'credential',
      fetcher,
    })
    await expect(service.getVersion()).resolves.toBe('v1')
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer credential' })
  })

  it('tests and switches only endpoints returned by the registered endpoint list', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname
      if (path === '/api/settings/endpoints') {
        return jsonResponse({ testRounds: 4, endpoints: [{ id: 'sg', url: 'https://sg.example/' }] })
      }
      if (path === '/api/settings/test_endpoint') {
        expect(init?.method).toBe('POST')
        expect(JSON.parse(String(init?.body))).toEqual({ url: 'https://sg.example', rounds: 4 })
        return jsonResponse({ ok: true, median_ms: 21 })
      }
      if (path === '/api/settings/switch_endpoint') {
        expect(JSON.parse(String(init?.body))).toEqual({ url: 'https://sg.example' })
        return jsonResponse({ ok: true })
      }
      throw new Error(`unexpected path ${path}`)
    })
    const service = new DataManagementService({ fetcher })

    await expect(service.execute({ type: 'testEndpoint', url: 'https://other.example' })).rejects.toMatchObject({ status: 400 })
    await expect(service.execute({ type: 'testEndpoint', url: 'https://sg.example' })).resolves.toEqual({ ok: true, median_ms: 21 })
    await expect(service.execute({ type: 'switchEndpoint', url: 'https://sg.example' })).resolves.toEqual({ ok: true })
  })
  it('将数据集路由更新发送到固定 preferences 端点', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    const service = new DataManagementService({ fetcher })

    await expect(
      service.execute({ type: 'setDataProviders', providers: { daily_data_provider: 'custom' } }),
    ).resolves.toEqual({ ok: true })
    const [input, init] = fetcher.mock.calls[0]!
    expect(new URL(String(input)).pathname).toBe('/api/settings/preferences/data-providers')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({ daily_data_provider: 'custom' })
  })


  it('uses fixed extension routes and requires registry membership', async () => {
    const calls: Array<{ path: string; method?: string; body?: unknown }> = []
    const fetcher = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname
      if (path === '/api/ext-data' && (init?.method === undefined || init.method === 'GET')) {
        return jsonResponse({
          items: [{
            id: 'concept',
            label: '概念',
            mode: 'snapshot',
            fields: [
              { name: 'symbol', dtype: 'string', label: '标的代码' },
              { name: 'code', dtype: 'string', label: '代码' },
            ],
            pull: { enabled: true, headers: { Authorization: 'secret' }, last_rows: 12 },
          }],
        })
      }
      calls.push({ path, method: init?.method, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) })
      return jsonResponse(path.endsWith('/fix-symbol') ? { fixed_files: 2 } : { ok: true, rows: 12 })
    })
    const service = new DataManagementService({ fetcher })

    await expect(service.execute({ type: 'runExtension', id: 'missing' })).rejects.toMatchObject({ status: 404 })
    await service.execute({ type: 'testExtensionPull', id: 'concept' })
    await service.execute({ type: 'runExtension', id: 'concept' })
    await service.execute({ type: 'fixExtensionSymbol', id: 'concept' })
    await service.execute({
      type: 'updateExtension',
      id: 'concept',
      update: {
        label: '概念数据',
        fields: [
          { name: 'symbol', dtype: 'string', label: '标的代码' },
          { name: 'code', dtype: 'string', label: '代码' },
        ],
      },
    })
    await service.execute({
      type: 'createExtension',
      definition: {
        id: 'new_feed',
        label: '新数据',
        mode: 'timeseries',
        fields: [
          { name: 'symbol', dtype: 'string', label: '标的代码' },
          { name: 'code', dtype: 'string', label: '代码' },
        ],
      },
    })
    await expect(service.execute({ type: 'deleteExtension', id: 'concept', confirmation: 'wrong' })).rejects.toMatchObject({
      status: 400,
    })
    await service.execute({ type: 'deleteExtension', id: 'concept', confirmation: 'concept' })
    expect(calls.map(({ path }) => path)).toEqual([
      '/api/ext-data/concept/pull/test',
      '/api/ext-data/concept/pull/run',
      '/api/ext-data/concept/fix-symbol',
      '/api/ext-data/concept',
      '/api/ext-data',
      '/api/ext-data/concept',
    ])
    expect(JSON.stringify(await service.listExtensions())).not.toContain('secret')
  })

  it('keeps unsafe arbitrary pull configuration and file ingest outside the action surface', () => {
    for (const type of ['configureExtensionPull', 'uploadExtensionFile', 'ingestExtensionRows', 'detectExtensionUrl']) {
      expect(() => parseDataAction({ type, url: 'https://attacker.example', headers: { Authorization: 'secret' } })).toThrow(
        '不支持的数据管理操作',
      )
    }
  })
  it.each<[DataAction, string, string]>([
    [{ type: 'cancelPipelineJob', id: 'job_123' }, '/api/pipeline/jobs/job_123/cancel', 'POST'],
    [
      { type: 'refreshIntraday' },
      '/api/intraday/refresh',
      'POST',
    ],
    [
      { type: 'setRealtimeScope', stock: true, etf: false, index: true, indexMode: 'core', indexSymbols: ['000001.SH'] },
      '/api/settings/preferences/realtime-quote-scope',
      'PUT',
    ],
    [{ type: 'setMinuteSync', enabled: true, days: 5, segmentDays: 20 }, '/api/settings/preferences/minute-sync', 'PUT'],
    [{ type: 'syncMinute', days: 40, extend: true }, '/api/kline/sync_minute', 'POST'],
    [{ type: 'clearMinute', confirmation: dataClearConfirmation }, '/api/kline/clear_minute', 'POST'],
    [{ type: 'syncIndexDaily', days: 365 }, '/api/index/sync_daily?days=365', 'POST'],
    [{ type: 'setEnrichedBatchSize', size: 1000 }, '/api/settings/preferences/enriched-batch-size', 'PUT'],
    [{ type: 'setIndexDailyBatchSize', size: 100 }, '/api/settings/preferences/index-daily-batch-size', 'PUT'],
    [{ type: 'setPipelineRegime', enabled: true }, '/api/settings/preferences/pipeline-regime-enabled', 'PUT'],
    [{ type: 'setRegimeBatch', batchDays: 60, warmupDays: 40 }, '/api/settings/preferences/regime-batch-params', 'PUT'],
    [{ type: 'syncIndexInstruments' }, '/api/index/sync_instruments', 'POST'],
    [{ type: 'syncSymbol', symbol: '000001.SZ', days: 250 }, '/api/kline/sync?symbol=000001.SZ&days=250', 'POST'],
  ])('executes the observed route for $type', async (action: DataAction, expectedPath: string, expectedMethod: string) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    const service = new DataManagementService({ fetcher })
    await expect(service.execute(action)).resolves.toEqual({ ok: true })
    const [input, init] = fetcher.mock.calls[0]!
    expect(`${new URL(String(input)).pathname}${new URL(String(input)).search}`).toBe(expectedPath)
    expect(init?.method).toBe(expectedMethod)
  })

  // P2：R2-E / R2-F 的 22 个新写路径在服务端层的路由固定性。沿用既有 it.each 表驱动，
  // 不逐方法写 it。TRIGGER_LADDER_CONFIRMATION / CLEAR_CONFIRMATION 用上游契约常量。
  it.each<[DataAction, string, string]>([
    [
      { type: 'clearAlerts', confirmation: 'CLEAR LOCAL MARKET DATA' },
      '/api/alerts',
      'DELETE',
    ],
    [{ type: "deleteAlert", ts: 1_787_598_585_775 }, '/api/alerts/1787598585775', 'DELETE'],
    [
      {
        type: 'saveMonitorRule',
        rule: {
          id: 'ladder_600000',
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
      '/api/monitor-rules',
      'POST',
    ],
    [{ type: 'deleteMonitorRule', id: 'ladder_600000' }, '/api/monitor-rules/ladder_600000', 'DELETE'],
    [{ type: 'testLadderRules' }, '/api/monitor-rules/test-ladder', 'POST'],
    [
      { type: 'triggerLadderAlerts', confirmation: 'TRIGGER LADDER ALERTS' },
      '/api/monitor-rules/trigger-ladder',
      'POST',
    ],
    [
      {
        type: 'saveRecapReport',
        report: { as_of: '2026-09-05', content: '# 复盘', summary: '情绪冰点', emotion_score: 17, emotion_label: '冰点' },
      },
      '/api/market-recap/reports',
      'POST',
    ],
    [{ type: 'deleteRecapReport', id: 'mkr_1787598585775' }, '/api/market-recap/reports/mkr_1787598585775', 'DELETE'],
    [
      {
        type: 'saveStockReport',
        report: { symbol: '600519.SS', name: '贵州茅台', content: '# 个股', close: 1_309.79 },
      },
      '/api/stock-analysis/reports',
      'POST',
    ],
    [{ type: 'deleteStockReport', id: 'sar_1' }, '/api/stock-analysis/reports/sar_1', 'DELETE'],
    [
      {
        type: 'saveFinancialReport',
        report: { symbol: '600519.SS', content: '# 财务', periods: 8 },
      },
      '/api/financials/reports',
      'POST',
    ],
    [{ type: 'deleteFinancialReport', id: 'afr_1' }, '/api/financials/reports/afr_1', 'DELETE'],
    [{ type: 'addWatchlistSymbol', symbol: '300405.SZ', note: '打板池', groupId: null }, '/api/watchlist', 'POST'],
    [
      { type: 'addWatchlistSymbols', symbols: ['300405.SZ', '600519.SS'], note: '', groupId: 'g1' },
      '/api/watchlist/batch',
      'POST',
    ],
    [{ type: 'removeWatchlistSymbol', symbol: '300405.SZ' }, '/api/watchlist/300405.SZ', 'DELETE'],
    [
      { type: 'moveWatchlistSymbolToTop', symbol: '300405.SZ' },
      '/api/watchlist/300405.SZ/top',
      'POST',
    ],
    [
      { type: 'setWatchlistSymbolGroup', symbol: '300405.SZ', groupId: null },
      '/api/watchlist/300405.SZ/group',
      'PUT',
    ],
    [{ type: 'createWatchlistGroup', name: '打板池', color: 'blue' }, '/api/watchlist/groups', 'POST'],
    [
      { type: 'renameWatchlistGroup', id: 'g1', name: '新名字', color: null },
      '/api/watchlist/groups/g1',
      'PUT',
    ],
    [
      { type: 'reorderWatchlistGroups', orderedIds: ['g2', 'g1'] },
      '/api/watchlist/groups/reorder',
      'PUT',
    ],
    [{ type: 'deleteWatchlistGroup', id: 'g1' }, '/api/watchlist/groups/g1', 'DELETE'],
    [
      { type: 'clearWatchlistGroup', id: 'g1' },
      '/api/watchlist/groups/g1/clear',
      'POST',
    ],
  ])('executes the R2-E/F write route for $type', async (action: DataAction, expectedPath: string, expectedMethod: string) => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    const service = new DataManagementService({ fetcher })
    await expect(service.execute(action)).resolves.toEqual({ ok: true })
    const [input, init] = fetcher.mock.calls[0]!
    expect(`${new URL(String(input)).pathname}${new URL(String(input)).search}`).toBe(expectedPath)
    expect(init?.method).toBe(expectedMethod)
  })
})
