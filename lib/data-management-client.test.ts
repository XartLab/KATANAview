import { describe, expect, it, vi } from 'vitest'
import { DataManagementHttpClient, DataManagementHttpError } from './data-management-client'
import type { DataAction } from './data-management'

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

  it('市场级读各有浏览器入口，落到对应的代理视图并原样交付四态信封', async () => {
    const envelope = {
      records: [],
      fetchedAt: 1_000,
      source: 'TSP 市场环境 · A 股研究数据',
      status: 'empty' as const,
      dropped: 0,
      warning: '上游当日没有可用数据',
    }
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(envelope),
    )
    const client = new DataManagementHttpClient({ fetcher })

    const reads: Array<[Promise<unknown>, string]> = [
      [client.getAbnormalIntraday({ limit: 300 }), '/api/data-management?view=tsp-abnormal-intraday&limit=300'],
      [
        client.getAbnormalOverview({ minCloseness: 0.7, limit: 50 }),
        '/api/data-management?view=tsp-abnormal-overview&minCloseness=0.7&limit=50',
      ],
      [client.getRegimeLatest(), '/api/data-management?view=tsp-regime-latest'],
      [client.getRegimeHistory({ limit: 30 }), '/api/data-management?view=tsp-regime-history&limit=30'],
      [client.getRegimeStates({ days: 90 }), '/api/data-management?view=tsp-regime-states&days=90'],
      [client.getRegimePhases({ start: '2025-08-01' }), '/api/data-management?view=tsp-regime-phases&start=2025-08-01'],
      [
        client.getRegimeMainline({ kind: 'industry', top: 5 }),
        '/api/data-management?view=tsp-regime-mainline&kind=industry&top=5',
      ],
      [client.getDragonTiger({ date: '2026-09-05' }), '/api/data-management?view=tsp-dragon-tiger&date=2026-09-05'],
      [client.getAuctionBenchmark(), '/api/data-management?view=tsp-auction-benchmark'],
      [client.getMarketOverview({ asOf: '2026-09-07' }), '/api/data-management?view=tsp-market-overview&asOf=2026-09-07'],
      [
        client.getIntradayIndices({ symbols: ['000001.SS', '399001.SZ'] }),
        '/api/data-management?view=tsp-intraday-indices&symbols=000001.SS&symbols=399001.SZ',
      ],
      [
        client.getIndexDailyBars({ symbol: '000001.SS', limit: 60 }),
        '/api/data-management?view=tsp-index-daily&symbol=000001.SS&limit=60',
      ],
      [
        client.getIndexMinuteBars({ symbol: '000001.SS', date: '2026-09-04' }),
        '/api/data-management?view=tsp-index-minute&symbol=000001.SS&date=2026-09-04',
      ],
    ]

    for (const [read] of reads) {
      // 上游注记必须穿过代理原样到达面板，不能在客户端边界被吃掉。
      await expect(read).resolves.toEqual(envelope)
    }
    expect(fetcher.mock.calls.map(([input]: [URL | RequestInfo, RequestInit?]) => String(input))).toEqual(
      reads.map(([, query]) => query),
    )
  })

  it('个股维度读各有浏览器入口，落到对应的代理视图并原样交付四态信封', async () => {
    const envelope = {
      records: [],
      fetchedAt: 1_000,
      source: 'TSP 关键价位 · A 股研究数据',
      status: 'empty' as const,
      dropped: 0,
      warning: '上游尚未同步：metrics',
    }
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(envelope),
    )
    const client = new DataManagementHttpClient({ fetcher })

    const reads: Array<[Promise<unknown>, string]> = [
      [
        client.getStockLevels({ symbol: '600519.SS', days: 250 }),
        '/api/data-management?view=tsp-stock-levels&symbol=600519.SS&days=250',
      ],
      [client.getFinancialStatus(), '/api/data-management?view=tsp-financial-status'],
      [
        client.getDimensionMembers({ field: '所属概念', value: '白酒', limit: 100 }),
        `/api/data-management?view=tsp-dimension-members&field=${encodeURIComponent('所属概念')}&value=${encodeURIComponent('白酒')}&limit=100`,
      ],
      [
        client.getDimensionIntraday({ configId: 'ext_gn_ths', field: 'concept', value: 'liquor', date: '2026-09-04' }),
        '/api/data-management?view=tsp-dimension-intraday&configId=ext_gn_ths&field=concept&value=liquor&date=2026-09-04',
      ],
      [
        client.searchInstruments({ keyword: 'payh', assetTypes: ['stock', 'etf'] }),
        '/api/data-management?view=tsp-instrument-search&keyword=payh&assetTypes=stock&assetTypes=etf',
      ],
    ]

    for (const [read] of reads) {
      await expect(read).resolves.toEqual(envelope)
    }
    expect(fetcher.mock.calls.map(([input]: [URL | RequestInfo, RequestInit?]) => String(input))).toEqual(
      reads.map(([, query]) => query),
    )
  })

  it('批量查名称在浏览器边界走只读 POST，代理收 {symbols}', async () => {
    const envelope = {
      records: [{ symbol: '600519.SS', name: '贵州茅台' }],
      fetchedAt: 1_000,
      source: 'TSP 标的检索 · A 股研究数据',
      status: 'ok' as const,
      dropped: 0,
    }
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(envelope),
    )
    const client = new DataManagementHttpClient({ fetcher })

    await expect(client.getInstrumentNames({ symbols: ['600519.SS'] })).resolves.toEqual(envelope)

    const [input, init] = fetcher.mock.calls[0]!
    expect(String(input)).toBe('/api/data-management?view=tsp-instrument-names')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ symbols: ['600519.SS'] })
  })

  it('写侧配套只读各有浏览器入口，落到对应的代理视图并原样交付四态信封', async () => {
    const envelope = {
      records: [],
      fetchedAt: 1_000,
      source: 'TSP 告警历史 · A 股研究数据',
      status: 'empty' as const,
      dropped: 0,
    }
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(envelope),
    )
    const client = new DataManagementHttpClient({ fetcher })

    const reads: Array<[Promise<unknown>, string]> = [
      [client.getAlerts({ days: 3, limit: 50 }), '/api/data-management?view=tsp-alerts&days=3&limit=50'],
      [client.listCustomSignals(), '/api/data-management?view=tsp-custom-signals'],
      [client.getCustomSignalOptions(), '/api/data-management?view=tsp-signal-options'],
      [client.listStrategies({ assetType: 'etf' }), '/api/data-management?view=tsp-strategies&assetType=etf'],
      [client.getStrategyDetail({ strategyId: 'boll_breakout' }), '/api/data-management?view=tsp-strategy&strategyId=boll_breakout'],
      [
        client.getStrategySource({ strategyId: 'boll_breakout' }),
        '/api/data-management?view=tsp-strategy-source&strategyId=boll_breakout',
      ],
      [client.getWatchlist(), '/api/data-management?view=tsp-watchlist'],
      [client.getWatchlistEnriched(), '/api/data-management?view=tsp-watchlist-enriched'],
      [client.getWatchlistGroups(), '/api/data-management?view=tsp-watchlist-groups'],
      [client.getOcrStatus(), '/api/data-management?view=tsp-ocr-status'],
      [client.listRecapReports(), '/api/data-management?view=tsp-recap-reports'],
      [client.listStockReports(), '/api/data-management?view=tsp-stock-reports'],
      [client.listFinancialReports(), '/api/data-management?view=tsp-financial-reports'],
    ]

    for (const [read] of reads) {
      await expect(read).resolves.toEqual(envelope)
    }
    expect(fetcher.mock.calls.map(([input]: [URL | RequestInfo, RequestInit?]) => String(input))).toEqual(
      reads.map(([, query]) => query),
    )
  })

  it('截图导入以图片自身的内容类型直传字节，multipart 由代理组装', async () => {
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse({ provider: 'tesseract', codes: [], candidates: [], matchedCount: 0, unmatchedCount: 0 }),
    )
    const client = new DataManagementHttpClient({ fetcher })
    const data = new Uint8Array([137, 80, 78, 71])

    await expect(client.importWatchlistImage({ data, contentType: 'image/png' })).resolves.toEqual({
      provider: 'tesseract',
      codes: [],
      candidates: [],
      matchedCount: 0,
      unmatchedCount: 0,
    })

    const [input, init] = fetcher.mock.calls[0]!
    expect(String(input)).toBe('/api/data-management?view=tsp-watchlist-ocr')
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('image/png')
    expect(init?.body).toBe(data)
  })

  it('写操作失败时抛出带上游诊断的错误，不静默成功', async () => {
    const client = new DataManagementHttpClient({
      fetcher: vi.fn().mockResolvedValue(jsonResponse({ error: '数据服务请求失败：规则 id 非法' }, 502)),
    })

    await expect(client.execute({ type: 'deleteMonitorRule', id: 'bad' })).rejects.toThrow('数据服务请求失败：规则 id 非法')
  })

  // P1：写侧 13 类方法都走 client.execute(DataAction) → POST /api/data-management 的统一入口。
  // 表驱动覆盖 R2-E / R2-F：监控规则 CRUD、封单模拟/触发、自选分组 CRUD、报告库 CRUD、OCR 导入。
  // 每一类断言：路径唯一、Content-Type 是 JSON、方法 POST、请求体就是 action 原样。
  it.each<[string, DataAction]>([
    ['告警历史清空', { type: 'clearAlerts', confirmation: 'CLEAR LOCAL MARKET DATA' }],
    ['删除单条告警', { type: 'deleteAlert', ts: 1_757_598_585_775 }],
    [
      '保存监控规则',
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
    ],
    ['删除监控规则', { type: 'deleteMonitorRule', id: 'ladder_600000' }],
    ['封单规则模拟', { type: 'testLadderRules' }],
    ['封单真实触发', { type: 'triggerLadderAlerts', confirmation: 'TRIGGER LADDER ALERTS' }],
    [
      '保存复盘报告',
      {
        type: 'saveRecapReport',
        report: { as_of: '2026-09-05', content: '# 复盘', summary: '情绪冰点', emotion_score: 17, emotion_label: '冰点' },
      },
    ],
    ['删除复盘报告', { type: 'deleteRecapReport', id: 'mkr_1787598585775' }],
    [
      '保存个股报告',
      {
        type: 'saveStockReport',
        report: { symbol: '600519.SS', name: '贵州茅台', content: '# 个股', close: 1_309.79 },
      },
    ],
    ['删除个股报告', { type: 'deleteStockReport', id: 'sar_1' }],
    [
      '保存财务报告',
      {
        type: 'saveFinancialReport',
        report: { symbol: '600519.SS', content: '# 财务', periods: 8 },
      },
    ],
    ['删除财务报告', { type: 'deleteFinancialReport', id: 'afr_1' }],
    ['新建自选分组', { type: 'createWatchlistGroup', name: '打板池', color: 'blue' }],
    ['重命名自选分组', { type: 'renameWatchlistGroup', id: 'g1', name: '新名字', color: null }],
    ['重排自选分组', { type: 'reorderWatchlistGroups', orderedIds: ['g2', 'g1'] }],
    ['删除自选分组', { type: 'deleteWatchlistGroup', id: 'g1' }],
    ['清空自选分组', { type: 'clearWatchlistGroup', id: 'g1' }],
    ['加入分组成员', { type: 'addWatchlistGroupMember', id: 'g1', symbol: '300405.SZ' }],
    ['移出分组成员', { type: 'removeWatchlistGroupMember', id: 'g1', symbol: '300405.SZ' }],
  ])('execute(%s) 落到 POST /api/data-management 并原样转发 action', async (_label, action) => {
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>().mockResolvedValue(
      jsonResponse({ ok: true, job_id: 'job_1' }),
    )
    const client = new DataManagementHttpClient({ fetcher })

    await expect(client.execute(action)).resolves.toEqual({ ok: true, job_id: 'job_1' })

    expect(fetcher).toHaveBeenCalledTimes(1)
    const [input, init] = fetcher.mock.calls[0]!
    // 唯一入口：所有写都打到这一个路径，不直连上游。
    expect(String(input)).toBe('/api/data-management')
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual(action)
  })
})
